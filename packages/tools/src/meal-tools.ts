/**
 * Meal tools (ADR-0020): how the glucose responded to a meal and how similar
 * meals went before, with a deterministic carb-grams adjustment. Never insulin
 * units, ratios, sensitivity factors, targets or pump settings (principle 9).
 */

import {
  DAY_MS,
  FATTY_MEAL_WINDOW_MIN,
  MEAL_WINDOW_MIN,
  MINUTE_MS,
  carbAdjustment,
  classifyHighFat,
  findSimilarMeals,
  formatLocal,
  linkMeal,
  mealResponse,
  nearestMarker,
  type MealAnnotation,
  type MealResponse as AnalyticsMealResponse,
  type TargetRange,
} from "@cd/analytics";
import {
  FindSimilarMealsInput,
  FindSimilarMealsOutput,
  MealResponseInput,
  MealResponseOutput,
} from "@cd/schemas";
import { mealInfo, parseWhen, pumpAround } from "./annotation-tools";
import { common, defineTool, rangeOf, type ToolContext } from "./kit";
import { ToolInputError } from "./period";
import {
  ADJUSTMENT_REASON_TEXT,
  CARB_SOURCES,
  CLOSING_DISCLAIMER,
  DISCLAIMER,
  NOTES,
} from "./text";

/** How far back annotations are searched (similar meals, refs). */
const LOOKBACK_MS = 365 * DAY_MS;
/** An annotation within this distance of a pump marker is the same meal. */
const SAME_MEAL_MS = 60 * MINUTE_MS;
/** Readings before the meal used for the baseline. */
const BASELINE_MS = 30 * MINUTE_MS;
const DEFAULT_LIMIT = 5;

function responseOut(r: AnalyticsMealResponse, mealTs: number, tz: string) {
  const { window_min, ...rest } = r;
  return {
    ...rest,
    window_hours: window_min / 60,
    peak_at:
      r.peak_minutes_after === null
        ? null
        : formatLocal(mealTs + r.peak_minutes_after * MINUTE_MS, tz),
  };
}

/** Loads the data around one meal and computes its response. */
async function analyzeMeal(
  ctx: ToolContext,
  annotation: MealAnnotation | null,
  at: number,
  opts: {
    range: TargetRange;
    now: number;
    tz: string;
    windowMin?: number | undefined;
    markerTs?: number | undefined;
  },
) {
  const { markers, insulin: around } = await pumpAround(ctx.data, at);
  const link = linkMeal(annotation?.ts ?? null, markers, around, opts.markerTs);
  const meal = mealInfo(annotation, link, opts.tz);
  const windowMin =
    opts.windowMin ?? (meal.high_fat_protein ? FATTY_MEAL_WINDOW_MIN : MEAL_WINDOW_MIN);
  const mealTs = link.meal_ts;
  const end = mealTs + windowMin * MINUTE_MS;
  const [readings, insulin] = await Promise.all([
    ctx.data.readings(mealTs - BASELINE_MS, end),
    ctx.data.insulin(mealTs - BASELINE_MS, end),
  ]);
  const r = mealResponse(readings, insulin, mealTs, {
    windowMin,
    range: opts.range,
    now: opts.now,
    mealBolusTs: link.bolus?.ts ?? null,
    stepMin: 15,
  });
  return { meal, response: responseOut(r, mealTs, opts.tz), raw: r };
}

export const getMealResponse = defineTool({
  name: "get_meal_response",
  title: "Respuesta a una comida",
  description:
    "Cómo respondió la glucosa a una comida: valor antes de comer, pico y hora del pico, subida, tiempo en volver al rango, minutos sobre el rango (y desde las 3 h), hipos, autocorrecciones de SmartGuard y bolos extra, " +
    "con la curva cada 15 min. Incluye los gramos ingresados en la bomba, el bolo entregado y los minutos entre la comida y el bolo. " +
    "Las comidas altas en grasa o proteína se analizan en 6 h; el resto, en 3 h. Indica annotation_ref (de annotate_meal o list_annotations) o la hora aproximada (at); sin ninguno, usa la última comida de las últimas 24 h.",
  inputSchema: MealResponseInput,
  outputSchema: MealResponseOutput,
  async run(input, ctx) {
    const { profile, now } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const windowMin = input.window_hours === undefined ? undefined : input.window_hours * 60;
    let annotation: MealAnnotation | null;
    let at: number;
    let markerTs: number | undefined;

    if (input.annotation_ref) {
      const all = await ctx.data.mealAnnotations(now - LOOKBACK_MS, now + DAY_MS);
      annotation = all.find((a) => a.ref === input.annotation_ref) ?? null;
      if (!annotation)
        throw new ToolInputError("No se encontró una comida anotada con esa referencia.");
      at = annotation.ts;
    } else {
      const t = input.at === undefined ? null : parseWhen(input.at, now, tz);
      const from = t === null ? now - DAY_MS : t - SAME_MEAL_MS;
      const to = t === null ? now + 1 : t + SAME_MEAL_MS + 1;
      const [anns, markers] = await Promise.all([
        ctx.data.mealAnnotations(from, to),
        ctx.data.meals(from, to),
      ]);
      const ref = t ?? now;
      const closest = <T extends { ts: number }>(xs: readonly T[]) =>
        t === null
          ? (xs.at(-1) ?? null)
          : (xs.reduce<T | null>(
              (b, x) => (b === null || Math.abs(x.ts - ref) < Math.abs(b.ts - ref) ? x : b),
              null,
            ) ?? null);
      annotation = closest([...anns].sort((a, b) => a.ts - b.ts));
      const marker = annotation ? null : t === null ? closest(markers) : nearestMarker(markers, t);
      if (!annotation && !marker) throw new ToolInputError(NOTES.noMealFound);
      at = annotation?.ts ?? marker!.ts; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      if (marker) markerTs = marker.ts;
    }

    const { meal, response, raw } = await analyzeMeal(ctx, annotation, at, {
      range,
      now,
      tz,
      windowMin,
      markerTs,
    });
    const notes: string[] = [];
    if (!raw.window_complete) notes.push(NOTES.windowIncomplete);
    if (meal.high_fat_protein && raw.window_min >= FATTY_MEAL_WINDOW_MIN)
      notes.push(NOTES.fattyWindow);
    if (meal.annotation_ref && meal.pump.marker_at === null) notes.push(NOTES.markerPending);
    if (meal.pump.bolus_at !== null && meal.annotation_ref) notes.push(NOTES.approximateTime);
    if (raw.coverage_pct < 70) notes.push(NOTES.lowCoverage(raw.coverage_pct));
    notes.push(NOTES.descriptive);
    return {
      timezone: tz,
      target_range: range,
      meal,
      response,
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const findSimilarMealsTool = defineTool({
  name: "find_similar_meals",
  title: "Comidas parecidas y ajuste de gramos",
  description:
    'Busca entre las comidas anotadas las parecidas a una descripción ("pizza", "sushi") en el último año y devuelve, por cada vez: gramos ingresados, bolo y su momento, pico y hora del pico, tiempo en volver al rango, autocorrecciones e hipos, con la curva. ' +
    "Con eso calcula carb_adjustment: una regla determinista que dice si conviene ingresar los mismos gramos, algunos gramos más (solo comidas altas en grasa/proteína con hiper tardía, dentro del rango publicado) o no subir (si hubo hipoglucemia). " +
    "Úsala antes de sugerir un cambio de gramos respecto a lo habitual o a la vez anterior. Pasa planned_carbs_g si ya estimaste los gramos de hoy. Si closing_disclaimer no es null, termina tu respuesta con ese texto.",
  inputSchema: FindSimilarMealsInput,
  outputSchema: FindSimilarMealsOutput,
  async run(input, ctx) {
    const { profile, now } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const all = await ctx.data.mealAnnotations(now - LOOKBACK_MS, now + DAY_MS);
    const similar = findSimilarMeals(input.query, all).slice(0, input.limit ?? DEFAULT_LIMIT);

    const todayFat =
      input.high_fat_protein !== undefined
        ? input.high_fat_protein
        : classifyHighFat(input.query, null).high_fat_protein ||
          similar.some((m) => classifyHighFat(m.description, m.highFatProtein).high_fat_protein);
    const windowMin = todayFat ? FATTY_MEAL_WINDOW_MIN : MEAL_WINDOW_MIN;

    const matches = [];
    const history = [];
    for (const a of similar) {
      // Same window as today's meal so the comparison is like for like.
      const { meal, response, raw } = await analyzeMeal(ctx, a, a.ts, {
        range,
        now,
        tz,
        windowMin,
      });
      matches.push({ meal, response: { ...response, curve: thin(response.curve) } });
      history.push({ ts: a.ts, carbs_entered_g: meal.pump.carbs_entered_g, outcome: raw.outcome });
    }

    const adj = carbAdjustment({
      history,
      highFatProtein: todayFat,
      plannedCarbsG: input.planned_carbs_g ?? null,
    });
    const notes: string[] = [NOTES.carbGrams];
    if (todayFat) notes.push(NOTES.fattyWindow);
    if (similar.length === 0) notes.push(NOTES.noSimilarMeals);
    notes.push(NOTES.descriptive);
    return {
      timezone: tz,
      target_range: range,
      query: input.query,
      today: {
        high_fat_protein: todayFat,
        window_hours: windowMin / 60,
        planned_carbs_g: input.planned_carbs_g ?? null,
      },
      matches,
      carb_adjustment: {
        kind: adj.kind,
        n: adj.n,
        single_observation: adj.n === 1,
        outcomes: adj.outcomes,
        base_carbs_g: adj.base_carbs_g,
        base_source: adj.base_source,
        extra_pct: adj.extra_pct,
        suggested_carbs_g: adj.suggested_carbs_g,
        reasons: adj.reasons.map((code) => ({ code, text: ADJUSTMENT_REASON_TEXT[code] })),
        sources: adj.sensitive ? [...CARB_SOURCES] : [],
      },
      closing_disclaimer: adj.sensitive ? CLOSING_DISCLAIMER : null,
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

/** Several meals at once: a 30-min curve keeps the output compact. */
function thin<T extends { minutes_after: number }>(curve: T[]): T[] {
  return curve.filter((p) => p.minutes_after % 30 === 0);
}
