/**
 * Annotation tools (ADR-0013): the only writes, always on the caller's own
 * rows (RLS). Nothing is ever written to the pump or CareLink.
 */

import {
  DAY_MS,
  FATTY_MEAL_WINDOW_MIN,
  MEAL_WINDOW_MIN,
  MINUTE_MS,
  classifyHighFat,
  formatLocal,
  linkMeal,
  parseLocalDateTime,
  type MealAnnotation,
  type MealMarker,
  type InsulinEvent,
} from "@cd/analytics";
import {
  AddContextTagInput,
  AnnotateMealInput,
  AnnotationOutput,
  DeleteAnnotationInput,
  DeleteAnnotationOutput,
  ListAnnotationsInput,
  ListAnnotationsOutput,
} from "@cd/schemas";
import {
  ANNOTATION_DELETE_ANNOTATIONS,
  ANNOTATION_WRITE_ANNOTATIONS,
  common,
  defineTool,
  historyNotes,
} from "./kit";
import { ToolInputError, periodOut, resolvePeriod } from "./period";
import { DISCLAIMER, NOTES } from "./text";

/** Annotations may be up to 15 min in the future (clock skew, "I'm eating now"). */
const MAX_FUTURE_MS = 15 * MINUTE_MS;
const MAX_PAST_MS = 365 * DAY_MS;

export function parseWhen(
  value: string | undefined,
  now: number,
  tz: string,
  opts: { allowFuture?: boolean } = {},
): number {
  if (value === undefined) return now;
  let t: number;
  try {
    t = parseLocalDateTime(value, tz);
  } catch {
    throw new ToolInputError("Fecha y hora inválidas: usa YYYY-MM-DDTHH:MM (hora local).");
  }
  if (!opts.allowFuture && t > now + MAX_FUTURE_MS)
    throw new ToolInputError("La hora indicada está en el futuro.");
  if (t < now - MAX_PAST_MS) throw new ToolInputError("La hora indicada tiene más de un año.");
  return t;
}

/** Meal info shared by annotate_meal, get_meal_response and find_similar_meals. */
export function mealInfo(
  annotation: MealAnnotation | null,
  link: ReturnType<typeof linkMeal>,
  tz: string,
) {
  const fat = annotation
    ? classifyHighFat(annotation.description, annotation.highFatProtein)
    : { high_fat_protein: false, basis: "no_annotation" as const };
  return {
    annotation_ref: annotation?.ref ?? null,
    eaten_at: formatLocal(annotation?.ts ?? link.meal_ts, tz),
    description: annotation?.description ?? null,
    carbs_estimate_g: annotation?.carbsEstimateG ?? null,
    high_fat_protein: fat.high_fat_protein,
    fat_classification: fat.basis,
    pump: {
      marker_at: link.marker ? formatLocal(link.marker.ts, tz) : null,
      carbs_entered_g: link.marker?.carbsG ?? null,
      bolus_at: link.bolus ? formatLocal(link.bolus.ts, tz) : null,
      bolus_delivered_units: link.bolus?.units ?? null,
      bolus_minutes_from_meal: link.bolus_offset_min,
    },
  };
}

/** Pump data around a meal time (markers ±60 min, boluses -90/+120 min). */
export async function pumpAround(
  data: {
    meals(s: number, e: number): Promise<MealMarker[]>;
    insulin(s: number, e: number): Promise<InsulinEvent[]>;
  },
  ts: number,
): Promise<{ markers: MealMarker[]; insulin: InsulinEvent[] }> {
  const [markers, insulin] = await Promise.all([
    data.meals(ts - 60 * MINUTE_MS, ts + 60 * MINUTE_MS + 1),
    data.insulin(ts - 90 * MINUTE_MS, ts + 120 * MINUTE_MS),
  ]);
  return { markers, insulin };
}

export const annotateMeal = defineTool({
  name: "annotate_meal",
  title: "Anotar una comida",
  description:
    'Guarda una anotación propia de comida: qué comió ("5 pedazos de pizza"), la hora, tu estimación de carbohidratos (por ejemplo, desde una foto) y si es alta en grasa/proteína. ' +
    "La asocia al marcador de comida y al bolo manual de la bomba más cercanos (gramos ingresados, bolo entregado y minutos entre la comida y el bolo). " +
    "Escribe solo en las anotaciones de este servicio, nunca en la bomba ni en CareLink. Confirma con la persona la descripción y la hora antes de guardar. " +
    "Devuelve annotation_ref para consultarla (get_meal_response) o borrarla (delete_annotation).",
  inputSchema: AnnotateMealInput,
  outputSchema: AnnotationOutput,
  annotations: ANNOTATION_WRITE_ANNOTATIONS,
  async run(input, ctx) {
    const { profile, now } = await common(ctx);
    const tz = profile.timezone;
    const ts = parseWhen(input.at, now, tz);
    const ref = await ctx.data.insertMealAnnotation({
      ts,
      description: input.description,
      carbsEstimateG: input.carbs_estimate_g ?? null,
      highFatProtein: input.high_fat_protein ?? null,
      source: input.source ?? "user",
    });
    const annotation: MealAnnotation = {
      ref,
      ts,
      description: input.description,
      carbsEstimateG: input.carbs_estimate_g ?? null,
      highFatProtein: input.high_fat_protein ?? null,
      source: input.source ?? "user",
    };
    const { markers, insulin } = await pumpAround(ctx.data, ts);
    const link = linkMeal(ts, markers, insulin);
    const meal = mealInfo(annotation, link, tz);
    const notes: string[] = [NOTES.annotationOnly];
    if (!link.marker) notes.push(NOTES.markerPending);
    else notes.push(NOTES.approximateTime);
    if (meal.high_fat_protein) notes.push(NOTES.fattyWindow);
    if (input.carbs_estimate_g !== undefined) notes.push(NOTES.carbGrams);
    return {
      timezone: tz,
      annotation_ref: ref,
      meal,
      window_hours: (meal.high_fat_protein ? FATTY_MEAL_WINDOW_MIN : MEAL_WINDOW_MIN) / 60,
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const addContextTag = defineTool({
  name: "add_context_tag",
  title: "Agregar una etiqueta de contexto",
  description:
    "Guarda una etiqueta de contexto propia: ejercicio, enfermedad, estrés, alcohol, sueño, viaje u otro, con inicio, fin opcional y una nota breve. " +
    "Sirve para entender la glucosa de esas horas y para find_patterns (efecto de las etiquetas). Escribe solo en las anotaciones de este servicio, nunca en la bomba ni en CareLink. " +
    "Confirma con la persona el tipo y la hora antes de guardar.",
  inputSchema: AddContextTagInput,
  outputSchema: AnnotationOutput,
  annotations: ANNOTATION_WRITE_ANNOTATIONS,
  async run(input, ctx) {
    const { profile, now } = await common(ctx);
    const tz = profile.timezone;
    const start = parseWhen(input.start, now, tz);
    const end =
      input.end === undefined ? null : parseWhen(input.end, now, tz, { allowFuture: true });
    if (end !== null && end < start)
      throw new ToolInputError("El fin debe ser posterior al inicio.");
    const note = input.note ? input.note : null;
    const ref = await ctx.data.insertContextTag({
      kind: input.kind,
      startAt: start,
      endAt: end,
      note,
    });
    return {
      timezone: tz,
      annotation_ref: ref,
      context_tag: {
        kind: input.kind,
        start: formatLocal(start, tz),
        end: end === null ? null : formatLocal(end, tz),
        note,
      },
      notes: [NOTES.annotationOnly],
      disclaimer: DISCLAIMER,
    };
  },
});

export const deleteAnnotation = defineTool({
  name: "delete_annotation",
  title: "Borrar una anotación",
  description:
    "Borra una anotación propia (comida o etiqueta de contexto) por su annotation_ref (m-... o t-...). Si no tienes la referencia, búscala con list_annotations. " +
    "Confirma con la persona antes de borrar. No afecta los datos de la bomba ni de CareLink.",
  inputSchema: DeleteAnnotationInput,
  outputSchema: DeleteAnnotationOutput,
  annotations: ANNOTATION_DELETE_ANNOTATIONS,
  async run(input, ctx) {
    const result = await ctx.data.deleteAnnotation(input.annotation_ref);
    if (result === "ambiguous")
      throw new ToolInputError(
        "La referencia coincide con más de una anotación; usa list_annotations y bórrala desde ahí.",
      );
    return {
      annotation_ref: input.annotation_ref,
      deleted: result === "deleted",
      notes: [
        result === "deleted"
          ? "Anotación borrada."
          : "No se encontró una anotación propia con esa referencia.",
      ],
      disclaimer: DISCLAIMER,
    };
  },
});

export const listAnnotations = defineTool({
  name: "list_annotations",
  title: "Listar anotaciones",
  description:
    "Lista las anotaciones propias de un periodo (comidas y etiquetas de contexto) con su annotation_ref. Por defecto, últimos 7 días. " +
    'Úsala para "¿qué anoté ayer?" o para encontrar la referencia antes de borrar o analizar una comida.',
  inputSchema: ListAnnotationsInput,
  outputSchema: ListAnnotationsOutput,
  async run(input, ctx) {
    const { profile, now } = await common(ctx);
    const tz = profile.timezone;
    const { type, ...periodInput } = input;
    const w = resolvePeriod(periodInput, "7d", now, tz);
    const wanted = type ?? "both";
    // Annotations may sit up to 15 min ahead of "now".
    const end = w.end >= now ? now + MAX_FUTURE_MS + 1 : w.end;
    const [meals, tags] = await Promise.all([
      wanted === "context_tag" ? [] : ctx.data.mealAnnotations(w.start, end),
      wanted === "meal" ? [] : ctx.data.contextTags(w.start, end),
    ]);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      meals: meals.map((m) => ({
        annotation_ref: m.ref,
        at: formatLocal(m.ts, tz),
        description: m.description,
        carbs_estimate_g: m.carbsEstimateG,
        high_fat_protein: m.highFatProtein,
        source: m.source,
      })),
      context_tags: tags.map((t) => ({
        annotation_ref: t.ref,
        kind: t.kind,
        start: formatLocal(t.startAt, tz),
        end: t.endAt === null ? null : formatLocal(t.endAt, tz),
        note: t.note,
      })),
      notes: [...historyNotes(tz, w), NOTES.annotationOnly],
      disclaimer: DISCLAIMER,
    };
  },
});
