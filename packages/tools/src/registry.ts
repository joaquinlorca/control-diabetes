/**
 * The single tool registry (ADR-0007). apps/mcp mounts it on the MCP server;
 * a future web could reuse it as is. Analysis lives in packages/analytics;
 * this file only loads data, calls analytics and shapes the outputs.
 */

import {
  MINUTE_MS,
  SEVERE_HIGH,
  SMARTGUARD_STATES,
  comparePeriods,
  dayWindow,
  formatLocal,
  infusionSetSchedule,
  insulinBreakdown,
  localDate,
  parseDate,
  reduceSeries,
  round,
  smartGuardStats,
  summarizeEvents,
  windowMetrics,
} from "@cd/analytics";
import {
  ComparePeriodsInput,
  ComparePeriodsOutput,
  CurrentStatusOutput,
  DayInput,
  DayOverviewOutput,
  FindEventsInput,
  FindEventsOutput,
  GlucoseSeriesOutput,
  GlucoseSummaryOutput,
  InsulinBreakdownOutput,
  NoInput,
  PeriodInput,
  SeriesInput,
  SmartGuardStatsOutput,
} from "@cd/schemas";
import {
  READ_ONLY_ANNOTATIONS,
  bothEvents,
  byStart,
  common,
  defineTool,
  historyNotes,
  rangeOf,
  touchAndSyncIfStale,
  type ToolAnnotations,
  type ToolContext,
  type ToolDefinition,
} from "./kit";
import { baseNotes, calculatedMetrics, coverageOut, eventOut, freshnessOut } from "./format";
import { addContextTag, annotateMeal, deleteAnnotation, listAnnotations } from "./annotation-tools";
import { findPatternsTool, findUnannouncedRises, getAgp, getWeeklyReport } from "./analysis-tools";
import { getHighlights } from "./highlight-tools";
import { findSimilarMealsTool, getMealResponse } from "./meal-tools";
import { setReminderPreferences } from "./preference-tools";
import { ToolInputError, periodOut, resolvePeriod } from "./period";
import { DISCLAIMER, NOTES } from "./text";

const MAX_EVENTS_LISTED = 100;
/** "Old data" threshold that triggers an on-demand sync (ADR-0004). */
const STALE_MS = 5 * MINUTE_MS;
/** CareLink's own 24 h metrics are used only if captured this recently. */
const CARELINK_METRICS_MAX_AGE_MS = 60 * MINUTE_MS;
/** Look back this far for the last reservoir refill (longest set interval + 1 day). */
const SET_LOOKBACK_MS = 8 * 24 * 60 * MINUTE_MS;

// ---------------------------------------------------------------------------

export const getCurrentStatus = defineTool({
  name: "get_current_status",
  title: "Estado actual",
  description:
    "Estado de ahora: última glucosa del sensor y su tendencia, insulina activa, estado de SmartGuard, sensor, reservorio, baterías, último y próximo cambio de set (cánula, inferido del reservorio) y frescura del dato. " +
    "Si el dato tiene más de 5 minutos, pide una sincronización con CareLink y espera unos segundos. " +
    'Úsala para preguntas sobre el momento actual ("¿cómo voy?", "¿cuánta insulina activa tengo?").',
  inputSchema: NoInput,
  outputSchema: CurrentStatusOutput,
  touchesItself: true,
  async run(_input, ctx) {
    const profile = await ctx.data.profile();
    const tz = profile.timezone;
    let [snap, latest, sync] = await Promise.all([
      ctx.data.latestSnapshot(),
      ctx.data.latestReading(),
      ctx.data.syncInfo(),
    ]);
    const lastAt = Math.max(snap?.lastSgAt ?? -Infinity, latest?.ts ?? -Infinity);
    const synced = await touchAndSyncIfStale(ctx, lastAt, sync, STALE_MS);
    const { requested, refreshed } = synced;
    sync = synced.sync;
    if (refreshed)
      [snap, latest] = await Promise.all([ctx.data.latestSnapshot(), ctx.data.latestReading()]);

    const now = ctx.now();
    const snapSg =
      snap &&
      snap.lastSgAt !== null &&
      snap.lastSgMgDl !== null &&
      snap.lastSgAt >= (latest?.ts ?? -Infinity)
        ? { at: snap.lastSgAt, mgDl: snap.lastSgMgDl, trend: snap.lastSgTrend }
        : null;
    const glucose = snapSg ?? (latest ? { at: latest.ts, mgDl: latest.mgDl, trend: null } : null);
    const notes = baseNotes({ latest, sync, now });
    if (requested && !refreshed) notes.push(NOTES.syncRequested);
    if (snap?.sensorRemainingMin != null) notes.push(NOTES.sensorRemaining);

    const setDays = profile.infusionSetChangeDays ?? null;
    const schedule =
      setDays === null
        ? null
        : infusionSetSchedule(
            await ctx.data.statusHistory(now - SET_LOOKBACK_MS, now + 1),
            setDays,
          );
    if (setDays === null) notes.push(NOTES.setDaysUnknown);
    else if (schedule === null) notes.push(NOTES.setChangeNotFound);
    else notes.push(NOTES.setChangeInferred);
    notes.push(NOTES.descriptive);

    return {
      timezone: tz,
      now: formatLocal(now, tz),
      glucose: {
        mg_dl: glucose?.mgDl ?? null,
        at: glucose ? formatLocal(glucose.at, tz) : null,
        minutes_ago: glucose ? Math.max(0, Math.floor((now - glucose.at) / MINUTE_MS)) : null,
        trend: glucose?.trend ?? null,
      },
      active_insulin_units: snap?.activeInsulinUnits ?? null,
      smartguard: {
        shield_state: snap?.shieldState ?? null,
        in_smartguard: snap?.shieldState ? SMARTGUARD_STATES.includes(snap.shieldState) : null,
        readiness_state: snap?.readinessState ?? null,
      },
      sensor: {
        state: snap?.sensorState ?? null,
        remaining_hours:
          snap?.sensorRemainingMin == null ? null : round(snap.sensorRemainingMin / 60),
      },
      pump: {
        reservoir_units: snap?.reservoirUnits ?? null,
        reservoir_pct: snap?.reservoirPct ?? null,
        battery_pct: snap?.pumpBatteryPct ?? null,
        suspended: snap?.pumpSuspended ?? null,
        comm_ok: snap?.pumpCommOk ?? null,
      },
      uploader: {
        battery_pct: snap?.conduitBatteryPct ?? null,
        in_range: snap?.conduitInRange ?? null,
      },
      infusion_set: {
        interval_days: setDays,
        last_change_at: schedule ? formatLocal(schedule.lastChangeAt, tz) : null,
        next_change_at: schedule ? formatLocal(schedule.dueAt, tz) : null,
      },
      freshness: { ...freshnessOut(latest, sync, now, tz), sync_requested: requested, refreshed },
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const getGlucoseSummary = defineTool({
  name: "get_glucose_summary",
  title: "Resumen de glucosa",
  description:
    "Resumen de glucosa de un periodo: tiempo en rango (TIR), bajo (TBR, <54), alto (TAR, >250), promedio, desviación, CV, GMI, cobertura de datos y número de episodios de hipo e hiperglucemia. " +
    "Para las últimas 24 h, TIR, promedio, % bajo y % alto vienen de CareLink (source=carelink); el resto lo calcula este servicio (source=calculated). " +
    'Por defecto, últimos 14 días. Úsala para "¿cómo estuvo mi glucosa esta semana/este mes?".',
  inputSchema: PeriodInput,
  outputSchema: GlucoseSummaryOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const w = clip(resolvePeriod(input, "14d", now, tz));
    const readings = await ctx.data.readings(w.start, w.end);
    const m = windowMetrics(readings, w.start, w.end, range);
    const metrics = calculatedMetrics(m);
    const notes = baseNotes({ metrics: m, latest, sync, now });
    notes.push(...historyNotes(tz, w));

    if (w.label === "24h") {
      const cl = await ctx.data.latestCarelinkMetrics();
      if (cl && now - cl.capturedAt <= CARELINK_METRICS_MAX_AGE_MS) {
        const take = (v: number | null, decimals: number) =>
          v === null ? null : decimals === 0 ? Math.round(v) : round(v, decimals);
        if (cl.timeInRangePct !== null)
          metrics.tir_pct = { value: take(cl.timeInRangePct, 1), source: "carelink" };
        if (cl.averageSg !== null)
          metrics.mean_mg_dl = { value: take(cl.averageSg, 0), source: "carelink" };
        if (cl.belowPct !== null)
          metrics.tbr_pct = { value: take(cl.belowPct, 1), source: "carelink" };
        if (cl.abovePct !== null)
          metrics.tar_pct = { value: take(cl.abovePct, 1), source: "carelink" };
        notes.push(NOTES.carelinkMetrics);
        if (range.low !== 70 || range.high !== 180) notes.push(NOTES.carelinkRange);
      }
    }

    const evs = bothEvents(readings, w, range.low, SEVERE_HIGH);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      target_range: range,
      metrics,
      coverage: coverageOut(m),
      hypo_events: summarizeEvents(evs.hypo),
      hyper_events: summarizeEvents(evs.hyper),
      freshness: freshnessOut(latest, sync, now, tz),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const getDayOverview = defineTool({
  name: "get_day_overview",
  title: "Resumen de un día",
  description:
    "Resumen de un día local (por defecto, hoy hasta ahora): métricas de glucosa, episodios de hipo (bajo el rango) e hiper (>250) con hora y duración, " +
    'insulina por tipo, carbohidratos registrados en la bomba y estado de SmartGuard. Úsala para "¿cómo estuvo mi día?" o "¿qué pasó ayer en la noche?".',
  inputSchema: DayInput,
  outputSchema: DayOverviewOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const date = input.date ?? localDate(now, tz);
    try {
      parseDate(date);
    } catch {
      throw new ToolInputError("Fecha inválida: usa el formato YYYY-MM-DD.");
    }
    const day = dayWindow(date, tz);
    if (day.start >= now) throw new ToolInputError("Ese día todavía no empieza.");
    const w = clip({ label: date, start: day.start, end: Math.min(day.end, now) });

    const [readings, insulin, device, meals, snaps] = await Promise.all([
      ctx.data.readings(w.start, w.end),
      ctx.data.insulin(w.start, w.end),
      ctx.data.deviceEvents(w.start, w.end),
      ctx.data.meals(w.start, w.end),
      ctx.data.snapshots(w.start, w.end),
    ]);
    const m = windowMetrics(readings, w.start, w.end, range);
    const evs = bothEvents(readings, w, range.low, SEVERE_HIGH);
    const notes = baseNotes({ metrics: m, latest, sync, now });
    notes.push(...historyNotes(tz, w));
    notes.push(NOTES.smartguardEstimate, NOTES.descriptive);

    return {
      timezone: tz,
      date,
      period: periodOut(w, tz),
      target_range: range,
      metrics: calculatedMetrics(m),
      coverage: coverageOut(m),
      events: [...evs.hypo, ...evs.hyper].sort(byStart).map((e) => eventOut(e, tz)),
      insulin: insulinBreakdown(insulin, w.start, w.end),
      carbs: {
        entries: meals.length,
        total_g: meals.reduce((a, x) => a + x.carbsG, 0),
      },
      smartguard: smartGuardStats(snaps, device, insulin, w.start, w.end),
      freshness: freshnessOut(latest, sync, now, tz),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const getGlucoseSeries = defineTool({
  name: "get_glucose_series",
  title: "Serie de glucosa",
  description:
    "Serie temporal de glucosa reducida a como máximo 300 puntos (lecturas cada 5 min, o promedios con mínimo y máximo por intervalo si el periodo es largo). " +
    "Por defecto, últimas 24 h. Úsala para graficar o para mirar la forma de la curva en un tramo concreto.",
  inputSchema: SeriesInput,
  outputSchema: GlucoseSeriesOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const w = clip(resolvePeriod(input, "24h", now, tz));
    const readings = await ctx.data.readings(w.start, w.end);
    const s = reduceSeries(readings, w.start, w.end, input.max_points ?? 288);
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, w));
    if (s.source_readings === 0) notes.push(NOTES.noData);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      bucket_minutes: s.bucket_minutes,
      source_readings: s.source_readings,
      points: s.points.map((p) => ({
        t: formatLocal(p.ts, tz),
        mg_dl: p.mg_dl,
        ...(p.min_mg_dl === undefined ? {} : { min_mg_dl: p.min_mg_dl }),
        ...(p.max_mg_dl === undefined ? {} : { max_mg_dl: p.max_mg_dl }),
      })),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const findEventsTool = defineTool({
  name: "find_events",
  title: "Buscar episodios de hipo e hiper",
  description:
    "Lista los episodios de hipoglucemia (bajo el límite inferior del rango) y/o hiperglucemia (sobre 250, o 180 si se pide) de un periodo, con inicio, fin, duración y mínimo o máximo. " +
    'Un episodio dura al menos 15 min. Por defecto, últimos 14 días y ambos tipos. Úsala para "¿cuántas hipos tuve esta semana?" o "¿a qué hora suelen ser?".',
  inputSchema: FindEventsInput,
  outputSchema: FindEventsOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const { type, hyper_threshold, ...periodInput } = input;
    const w = clip(resolvePeriod(periodInput, "14d", now, tz));
    const hyperThreshold = hyper_threshold ?? SEVERE_HIGH;
    const readings = await ctx.data.readings(w.start, w.end);
    const evs = bothEvents(readings, w, range.low, hyperThreshold);
    const wanted = type ?? "both";
    const list = [
      ...(wanted === "hyper" ? [] : evs.hypo),
      ...(wanted === "hypo" ? [] : evs.hyper),
    ].sort(byStart);
    const m = windowMetrics(readings, w.start, w.end, range);
    const notes = baseNotes({ metrics: m, latest, sync, now });
    notes.push(...historyNotes(tz, w));
    notes.push(NOTES.eventDefinition);
    if (list.length > MAX_EVENTS_LISTED) notes.push(NOTES.eventsTruncated(MAX_EVENTS_LISTED));
    return {
      timezone: tz,
      period: periodOut(w, tz),
      thresholds: { hypo_mg_dl: range.low, hyper_mg_dl: hyperThreshold },
      events: list.slice(0, MAX_EVENTS_LISTED).map((e) => eventOut(e, tz)),
      summary: { hypo: summarizeEvents(evs.hypo), hyper: summarizeEvents(evs.hyper) },
      truncated: list.length > MAX_EVENTS_LISTED,
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const comparePeriodsTool = defineTool({
  name: "compare_periods",
  title: "Comparar periodos",
  description:
    "Compara las métricas clave de glucosa entre un periodo base (a) y otro (b): TIR, TBR, TAR, promedio, GMI, CV y cobertura, con la diferencia b - a. " +
    'Para "esta semana vs la anterior", usa start_date y end_date en ambos (por ejemplo, a = días 14 a 8 atrás, b = últimos 7 días incluyendo hoy).',
  inputSchema: ComparePeriodsInput,
  outputSchema: ComparePeriodsOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const range = rangeOf(profile);
    for (const p of [input.a, input.b]) {
      if (!p.period && !p.start_date)
        throw new ToolInputError("Indica period o start_date en a y en b.");
    }
    const wa = clip(resolvePeriod(input.a, "7d", now, tz));
    const wb = clip(resolvePeriod(input.b, "7d", now, tz));
    const [ra, rb] = await Promise.all([
      ctx.data.readings(wa.start, wa.end),
      ctx.data.readings(wb.start, wb.end),
    ]);
    const ma = windowMetrics(ra, wa.start, wa.end, range);
    const mb = windowMetrics(rb, wb.start, wb.end, range);
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, wa, wb));
    for (const [label, m] of [
      ["a", ma],
      ["b", mb],
    ] as const) {
      if (m.readings === 0) notes.push(`Periodo ${label}: ${NOTES.noData}`);
      else if (!m.sufficient_data)
        notes.push(`Periodo ${label}: ${NOTES.lowCoverage(m.coverage_pct)}`);
    }
    return {
      timezone: tz,
      target_range: range,
      a: { period: periodOut(wa, tz), metrics: calculatedMetrics(ma), coverage: coverageOut(ma) },
      b: { period: periodOut(wb, tz), metrics: calculatedMetrics(mb), coverage: coverageOut(mb) },
      changes: comparePeriods(ma, mb),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const getSmartGuardStats = defineTool({
  name: "get_smartguard_stats",
  title: "Estadísticas de SmartGuard",
  description:
    "Tiempo estimado en SmartGuard (modo automático de la 780G) y distribución de estados, suspensiones por glucosa baja, autocorrecciones, calibraciones y eventos de cambio de modo. " +
    "Por defecto, últimos 7 días. Las causas de las salidas de SmartGuard no están disponibles todavía.",
  inputSchema: PeriodInput,
  outputSchema: SmartGuardStatsOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const w = clip(resolvePeriod(input, "7d", now, tz));
    const [snaps, device, insulin] = await Promise.all([
      ctx.data.snapshots(w.start, w.end),
      ctx.data.deviceEvents(w.start, w.end),
      ctx.data.insulin(w.start, w.end),
    ]);
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, w));
    notes.push(
      NOTES.smartguardEstimate,
      NOTES.smartguardSafeBasal,
      NOTES.smartguardExits,
      NOTES.descriptive,
    );
    return {
      timezone: tz,
      period: periodOut(w, tz),
      stats: smartGuardStats(snaps, device, insulin, w.start, w.end),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const getInsulinBreakdown = defineTool({
  name: "get_insulin_breakdown",
  title: "Desglose de insulina",
  description:
    "Insulina entregada en un periodo, separada en basal automática y microbolos de SmartGuard, autocorrecciones y bolos manuales: unidades, número, % del total y promedio diario. " +
    "Por defecto, últimos 7 días. Es descriptivo: sirve para entender el comportamiento de SmartGuard, no para calcular dosis.",
  inputSchema: PeriodInput,
  outputSchema: InsulinBreakdownOutput,
  async run(input, ctx) {
    const { profile, sync, latest, now, clip } = await common(ctx);
    const tz = profile.timezone;
    const w = clip(resolvePeriod(input, "7d", now, tz));
    const insulin = await ctx.data.insulin(w.start, w.end);
    const notes = baseNotes({ latest, sync, now });
    notes.push(...historyNotes(tz, w));
    notes.push(NOTES.insulinScope, NOTES.descriptive);
    return {
      timezone: tz,
      period: periodOut(w, tz),
      insulin: insulinBreakdown(insulin, w.start, w.end),
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});

export const TOOLS: readonly ToolDefinition[] = [
  getCurrentStatus,
  getGlucoseSummary,
  getDayOverview,
  getGlucoseSeries,
  findEventsTool,
  comparePeriodsTool,
  getSmartGuardStats,
  getInsulinBreakdown,
  getAgp,
  getWeeklyReport,
  findPatternsTool,
  findUnannouncedRises,
  getMealResponse,
  findSimilarMealsTool,
  annotateMeal,
  addContextTag,
  listAnnotations,
  deleteAnnotation,
  getHighlights,
  setReminderPreferences,
] as unknown as readonly ToolDefinition[];

export { READ_ONLY_ANNOTATIONS };
export type { ToolContext, ToolDefinition };

/** MCP annotations of a tool (read-only unless the tool says otherwise). */
export function annotationsOf(tool: ToolDefinition): ToolAnnotations {
  return tool.annotations ?? READ_ONLY_ANNOTATIONS;
}

/**
 * Runs a tool: validates the input, records MCP activity, runs it and
 * validates the output against its contract (a contract violation is a bug
 * and never reaches the LLM).
 */
export async function executeTool(
  tool: ToolDefinition,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<unknown> {
  const parsed = tool.inputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) throw new ToolInputError("Parámetros inválidos para esta herramienta.");
  if (!tool.touchesItself) {
    // Activity only feeds the adaptive sync cadence: never fail the tool for it.
    await ctx.data.touch(false).catch(() => undefined);
  }
  const out = await tool.run(parsed.data, ctx);
  return tool.outputSchema.parse(out);
}
