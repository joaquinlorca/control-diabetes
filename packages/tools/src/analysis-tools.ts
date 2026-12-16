/**
 * Deeper analysis tools (ADR-0021): AGP, weekly report, patterns (n >= 5)
 * and rises without a meal marker. Descriptive only, prudent language, never
 * dose or settings advice (principles 9 and 10).
 */

import {
  DAY_MS,
  SEVERE_HIGH,
  addDays,
  agp,
  comparePeriods,
  dayWindow,
  findPatterns,
  findRises,
  formatLocal,
  insulinBreakdown,
  localDate,
  parseDate,
  perDayMetrics,
  round,
  smartGuardStats,
  summarizeEvents,
  unannouncedRises,
  windowMetrics,
  type Pattern,
  type Reading,
  type Rise,
  type TargetRange,
  type WindowMetrics,
} from "@cd/analytics";
import {
  AgpInput,
  AgpOutput,
  FindPatternsOutput,
  PeriodInput,
  UnannouncedRisesOutput,
  WeeklyReportInput,
  WeeklyReportOutput,
} from "@cd/schemas";
import { baseNotes, calculatedMetrics, coverageOut } from "./format";
import { bothEvents, common, defineTool, historyNotes, rangeOf, type ToolContext } from "./kit";
import { ToolInputError, periodOut, resolvePeriod, type Window } from "./period";
import { DISCLAIMER, NOTES } from "./text";

const MAX_RISES_LISTED = 50;
const AGP_MIN_DAYS = 14;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

// ---------------------------------------------------------------------------

export const getAgp = defineTool({
  name: "get_agp",
  title: "Perfil ambulatorio de glucosa (AGP)",
  description:
    "Perfil ambulatorio de glucosa (AGP): la forma típica del día, con los percentiles 5, 25, 50 (mediana), 75 y 95 de la glucosa por hora local, más las métricas del periodo. " +
    'Por defecto, últimos 14 días (el consenso recomienda al menos 14). Úsala para "¿a qué hora del día suelo estar más alto o más bajo?" o para graficar el AGP.',
  inputSchema: AgpInput,
  outputSchema: AgpOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const { bin_minutes, ...periodInput } = input;
    const w = clip(resolvePeriod(periodInput, "14d", now, tz));
    const readings = await ctx.data.readings(w.start, w.end);
    const a = agp(readings, w.start, w.end, tz, bin_minutes ?? 30);
    const m = windowMetrics(readings, w.start, w.end, range);
    const notes = baseNotes({ metrics: m, latest, sync, now });
    notes.push(...historyNotes(tz, w), NOTES.agpUnverified);
    if (a.days_with_data < AGP_MIN_DAYS) notes.push(NOTES.agpFewDays(a.days_with_data));
    return {
      timezone: tz,
      period: periodOut(w, tz),
      target_range: range,
      bin_minutes: a.bin_minutes,
      days_with_data: a.days_with_data,
      bins: a.bins,
      metrics: calculatedMetrics(m),
      coverage: coverageOut(m),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

// ---------------------------------------------------------------------------

/** Rises in [start, end) not explained by a pump meal marker or a meal annotation. */
async function risesIn(
  ctx: ToolContext,
  readings: readonly Reading[],
  w: Window,
  range: TargetRange,
) {
  const [insulin, markers, anns] = await Promise.all([
    ctx.data.insulin(w.start, w.end),
    ctx.data.meals(w.start - DAY_MS / 24, w.end),
    ctx.data.mealAnnotations(w.start - DAY_MS / 24, w.end),
  ]);
  const rises = findRises(readings, w.start, w.end, range, insulin);
  return unannouncedRises(rises, [...markers.map((m) => m.ts), ...anns.map((a) => a.ts)]);
}

function riseOut(r: Rise, tz: string) {
  return {
    start: formatLocal(r.start, tz),
    nadir_mg_dl: r.nadir_mg_dl,
    peak_at: formatLocal(r.peak_at, tz),
    peak_mg_dl: r.peak_mg_dl,
    rise_mg_dl: r.rise_mg_dl,
    minutes_to_peak: r.minutes_to_peak,
    after_low: r.after_low,
    auto_corrections: r.auto_corrections,
  };
}

export const findUnannouncedRises = defineTool({
  name: "find_unannounced_rises",
  title: "Subidas sin marcador de comida",
  description:
    "Lista las subidas de glucosa de al menos 60 mg/dL en 2 h que terminan sobre el rango y no tienen un marcador de comida de la bomba ni una comida anotada cerca de su inicio (1 h antes a 30 min después). " +
    "Pueden ser comidas no registradas, tratamiento de una hipo (after_low), estrés, enfermedad, problemas con el set o ruido del sensor: pregúntale a la persona, sin culpa. Por defecto, últimos 7 días.",
  inputSchema: PeriodInput,
  outputSchema: UnannouncedRisesOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const w = clip(resolvePeriod(input, "7d", now, tz));
    const readings = await ctx.data.readings(w.start, w.end);
    const rises = await risesIn(ctx, readings, w, range);
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, w), NOTES.risesCauses);
    if (rises.length > MAX_RISES_LISTED) notes.push(NOTES.risesTruncated(MAX_RISES_LISTED));
    notes.push(NOTES.descriptive);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      target_range: range,
      total_rises: rises.length,
      rises: rises.slice(0, MAX_RISES_LISTED).map((r) => riseOut(r, tz)),
      truncated: rises.length > MAX_RISES_LISTED,
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

// ---------------------------------------------------------------------------

const TAG_NAMES: Record<string, string> = {
  exercise: "ejercicio",
  illness: "enfermedad",
  stress: "estrés",
  alcohol: "alcohol",
  sleep: "sueño",
  travel: "viaje",
  other: "otro",
};

const PATTERN_LABEL: Record<string, string> = {
  nocturnal_hypos: "hipoglucemias nocturnas (00:00-06:00)",
  breakfast_peaks: "picos después del desayuno",
  weekday_vs_weekend: "días de semana vs fin de semana",
  sensor_day: "primer día de cada sensor",
  set_change: "primer día después de cambiar el reservorio/set",
};

function label(key: string): string {
  if (key.startsWith("tag_effect:")) {
    const kind = key.slice("tag_effect:".length);
    return `horas con la etiqueta ${TAG_NAMES[kind] ?? kind}`;
  }
  return PATTERN_LABEL[key] ?? key;
}

const signed = (x: unknown) => (typeof x === "number" ? `${x > 0 ? "+" : ""}${x}` : "s/d");

/** Prudent Spanish one-liner per pattern (associations, not causes). */
export function patternSummary(p: Pattern): string {
  const what = label(p.key);
  if (p.status === "insufficient_data")
    return `${what}: no hay datos suficientes (n = ${p.n}; se necesitan al menos ${p.min_n}).`;
  const d = p.details;
  const seen =
    p.status === "pattern" ? "Se observa una asociación" : "No se observa un patrón claro";
  switch (p.key) {
    case "nocturnal_hypos":
      return `${what}: ${seen}. Hubo hipoglucemia en ${d.nights_with_hypo} de ${d.nights_observed} noches${d.median_time ? ` (hora mediana ${d.median_time})` : ""}.`;
    case "breakfast_peaks":
      return `${what}: ${seen}. El pico superó el rango en ${d.peaks_above_range} de ${d.breakfasts_observed} desayunos (pico mediano ${d.median_peak_mg_dl ?? "s/d"} mg/dL).`;
    case "weekday_vs_weekend":
      return `${what}: ${seen}. TIR promedio ${d.weekday_tir_pct ?? "s/d"} % en semana y ${d.weekend_tir_pct ?? "s/d"} % en fin de semana (${signed(d.diff_tir_points)} puntos).`;
    case "sensor_day":
    case "set_change":
      return `${what}: ${seen}. TIR ${d.first_day_tir_pct ?? "s/d"} % el primer día vs ${d.later_days_tir_pct ?? "s/d"} % los días siguientes (${signed(d.diff_tir_points)} puntos, n = ${p.n}).`;
    default:
      return `${what}: ${seen}. TIR ${d.tagged_tir_pct ?? "s/d"} % vs ${d.baseline_tir_pct ?? "s/d"} % el resto del tiempo (${signed(d.diff_tir_points)} puntos); bajo el rango ${signed(d.diff_tbr_points)} puntos (n = ${p.n}).`;
  }
}

export const findPatternsTool = defineTool({
  name: "find_patterns",
  title: "Buscar patrones",
  description:
    "Busca patrones en los datos de un periodo: hipoglucemias nocturnas, picos después del desayuno, días de semana vs fin de semana, primer día de cada sensor, primer día tras cambiar el reservorio/set y el efecto de las etiquetas de contexto (ejercicio, estrés...). " +
    "Cada patrón exige al menos 5 observaciones (status insufficient_data si no) y se describe como asociación, no como causa. Por defecto, últimos 30 días. " +
    "Úsalo para tendencias y para preparar la consulta médica, no para ajustar tratamiento.",
  inputSchema: PeriodInput,
  outputSchema: FindPatternsOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const w = clip(resolvePeriod(input, "30d", now, tz));
    const [readings, meals, insulin, tags, status] = await Promise.all([
      ctx.data.readings(w.start, w.end),
      ctx.data.meals(w.start, w.end),
      ctx.data.insulin(w.start, w.end),
      ctx.data.contextTags(w.start, w.end),
      ctx.data.statusHistory(w.start - DAY_MS, w.end),
    ]);
    const patterns = findPatterns({
      readings,
      start: w.start,
      end: w.end,
      tz,
      range,
      meals,
      insulin,
      tags: tags.map((t) => ({ kind: t.kind, start: t.startAt, end: t.endAt })),
      status,
    });
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, w), NOTES.patternsPrudent, NOTES.inferredChanges);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      target_range: range,
      patterns: patterns.map((p) => ({ ...p, summary: patternSummary(p) })),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

// ---------------------------------------------------------------------------

function weekHighlights(
  week: WindowMetrics,
  prev: WindowMetrics,
  days: { date: string; weekday: string; tir_pct: number | null; coverage_pct: number }[],
  hypoCount: number,
  rises: number,
): string[] {
  const out: string[] = [];
  if (week.sufficient_data && week.tir_pct !== null) {
    let s = `Tiempo en rango de la semana: ${week.tir_pct} %`;
    if (prev.sufficient_data && prev.tir_pct !== null) {
      const d = round(week.tir_pct - prev.tir_pct);
      s +=
        d === 0
          ? ", igual que la semana anterior"
          : ` (${signed(d)} puntos respecto a la semana anterior)`;
    }
    out.push(`${s}.`);
  } else {
    out.push("La semana tiene poca cobertura de datos: las métricas son orientativas.");
  }
  out.push(
    hypoCount === 0
      ? "No hubo episodios bajo el rango."
      : `Hubo ${hypoCount} episodio${hypoCount === 1 ? "" : "s"} bajo el rango; find_events muestra a qué hora.`,
  );
  const covered = days.filter((d) => d.tir_pct !== null && d.coverage_pct >= 70);
  if (covered.length >= 2) {
    const best = covered.reduce((a, b) => ((b.tir_pct ?? 0) > (a.tir_pct ?? 0) ? b : a));
    const worst = covered.reduce((a, b) => ((b.tir_pct ?? 0) < (a.tir_pct ?? 0) ? b : a));
    if (best.date !== worst.date)
      out.push(
        `Mejor día: ${best.weekday} ${best.date} (${best.tir_pct} % en rango); día con menos tiempo en rango: ${worst.weekday} ${worst.date} (${worst.tir_pct} %).`,
      );
  }
  if (rises > 0)
    out.push(
      `${rises} subida${rises === 1 ? "" : "s"} sin marcador de comida: puede valer la pena revisarlas con find_unannounced_rises.`,
    );
  return out;
}

export const getWeeklyReport = defineTool({
  name: "get_weekly_report",
  title: "Reporte semanal",
  description:
    "Reporte de 7 días locales (por defecto, los últimos 7 incluyendo hoy): métricas de glucosa con la comparación con la semana anterior, una fila por día, episodios, SmartGuard, insulina, carbohidratos, anotaciones, subidas sin marcador y highlights descriptivos. " +
    'Úsalo para "¿cómo me fue esta semana?" o como base de un resumen semanal.',
  inputSchema: WeeklyReportInput,
  outputSchema: WeeklyReportOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const endDate = input.end_date ?? localDate(now, tz);
    try {
      parseDate(endDate);
    } catch {
      throw new ToolInputError("Fecha inválida: usa el formato YYYY-MM-DD.");
    }
    const startDate = addDays(endDate, -6);
    const weekStart = dayWindow(startDate, tz).start;
    if (weekStart >= now) throw new ToolInputError("Esa semana todavía no empieza.");
    const ww = clip({
      label: `${startDate}..${endDate}`,
      start: weekStart,
      end: Math.min(dayWindow(endDate, tz).end, now),
    });
    const prevStartDate = addDays(startDate, -7);
    const pw: Window = {
      label: `${prevStartDate}..${addDays(startDate, -1)}`,
      start: dayWindow(prevStartDate, tz).start,
      end: weekStart,
    };

    const [readings, prevReadings, insulin, device, meals, snaps, anns, tags] = await Promise.all([
      ctx.data.readings(ww.start, ww.end),
      ctx.data.readings(pw.start, pw.end),
      ctx.data.insulin(ww.start, ww.end),
      ctx.data.deviceEvents(ww.start, ww.end),
      ctx.data.meals(ww.start, ww.end),
      ctx.data.snapshots(ww.start, ww.end),
      ctx.data.mealAnnotations(ww.start, ww.end),
      ctx.data.contextTags(ww.start, ww.end),
    ]);
    const m = windowMetrics(readings, ww.start, ww.end, range);
    const mp = windowMetrics(prevReadings, pw.start, pw.end, range);
    const evs = bothEvents(readings, ww, range.low, SEVERE_HIGH);
    const days = perDayMetrics(readings, startDate, endDate, tz, range, now, SEVERE_HIGH)
      .filter((d) => d.end > ww.start)
      .map((d) => ({
        date: d.date,
        weekday: WEEKDAYS[d.weekday] ?? String(d.weekday),
        tir_pct: d.metrics.tir_pct,
        mean_mg_dl: d.metrics.mean_mg_dl,
        coverage_pct: d.metrics.coverage_pct,
        hypo_events: d.hypo_events,
        hyper_events: d.hyper_events,
      }));
    const rises = await risesIn(ctx, readings, ww, range);
    const totalG = meals.reduce((a, x) => a + x.carbsG, 0);
    const spanDays = Math.max(1, (ww.end - ww.start) / DAY_MS);

    const notes = baseNotes({ metrics: m, latest, sync, now });
    notes.push(...historyNotes(tz, ww), NOTES.smartguardEstimate, NOTES.descriptive);
    if (mp.readings === 0) notes.push(`Semana anterior: ${NOTES.noData}`);
    return {
      timezone: tz,
      target_range: range,
      week: { period: periodOut(ww, tz), metrics: calculatedMetrics(m), coverage: coverageOut(m) },
      previous_week: {
        period: periodOut(pw, tz),
        metrics: calculatedMetrics(mp),
        coverage: coverageOut(mp),
      },
      changes: comparePeriods(mp, m),
      days,
      events: { hypo: summarizeEvents(evs.hypo), hyper: summarizeEvents(evs.hyper) },
      smartguard: smartGuardStats(snaps, device, insulin, ww.start, ww.end),
      insulin: insulinBreakdown(insulin, ww.start, ww.end),
      carbs: { entries: meals.length, total_g: totalG, g_per_day: round(totalG / spanDays) },
      annotations: { meals: anns.length, context_tags: tags.length },
      unannounced_rises: rises.length,
      highlights: weekHighlights(m, mp, days, evs.hypo.length, rises.length),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});
