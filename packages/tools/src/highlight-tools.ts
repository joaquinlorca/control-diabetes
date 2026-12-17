/**
 * get_highlights (ADR-0014, Stage 4): what is worth telling the person now,
 * for Claude Duet's periodic reviews and routines. packages/analytics decides
 * what qualifies and in which order; this file loads the data, renders the
 * Spanish text, and records what was told in insight_log so it is not
 * repeated. Descriptive, no alarm tone, never dose or settings advice.
 */

import {
  DAY_MS,
  HIGHLIGHT_LOOKBACK_DAYS,
  MINUTE_MS,
  PATTERN_DAYS,
  formatLocal,
  highlightCandidates,
  lastNight,
  parseLocalDateTime,
  selectHighlights,
  type Fact,
  type HighlightCandidate,
  type Pattern,
} from "@cd/analytics";
import { HighlightsInput, HighlightsOutput } from "@cd/schemas";
import { patternSummary } from "./analysis-tools";
import { freshnessOut } from "./format";
import { defineTool, rangeOf, touchAndSyncIfStale } from "./kit";
import { ToolInputError } from "./period";
import { DISCLAIMER, NOTES } from "./text";

/** get_highlights asks for a sync when the newest data is older than this (ADR-0014). */
export const HIGHLIGHTS_STALE_MS = 30 * MINUTE_MS;

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const num = (f: Fact | undefined): number | null => (typeof f === "number" ? f : null);
const str = (f: Fact | undefined): string => (typeof f === "string" ? f : "");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function clock(ms: number, tz: string): string {
  return formatLocal(ms, tz).slice(11, 16);
}

/** "lunes 23-11" from a local YYYY-MM-DD date. */
function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return `${WEEKDAYS[weekday]} ${String(d).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
}

/** "a las 14:00" today, "mañana a las 09:00", or the date. */
function whenLabel(ms: number, now: number, tz: string): string {
  const day = formatLocal(ms, tz).slice(0, 10);
  const today = formatLocal(now, tz).slice(0, 10);
  const tomorrow = formatLocal(now + DAY_MS, tz).slice(0, 10);
  const yesterday = formatLocal(now - DAY_MS, tz).slice(0, 10);
  if (day === today) return `hoy cerca de las ${clock(ms, tz)}`;
  if (day === tomorrow) return `mañana cerca de las ${clock(ms, tz)}`;
  if (day === yesterday) return `ayer cerca de las ${clock(ms, tz)}`;
  return `el ${dayLabel(day)} cerca de las ${clock(ms, tz)}`;
}

const PATTERN_QUESTIONS: Record<string, string> = {
  nocturnal_hypos:
    "Se repiten bajas durante la madrugada: ¿qué podría explicarlas y qué conviene revisar?",
  breakfast_peaks:
    "Después del desayuno suelo quedar sobre el rango: ¿qué podría revisar del desayuno o del momento del bolo?",
  weekday_vs_weekend:
    "Mi tiempo en rango cambia entre semana y fin de semana: ¿qué podría explicar la diferencia?",
  sensor_day:
    "El primer día de cada sensor se ve distinto al resto: ¿es esperable y conviene hacer algo distinto ese día?",
  set_change:
    "El primer día después de cambiar el reservorio o el set se ve distinto: ¿qué podría explicarlo?",
};

interface Rendered {
  title: string;
  detail: string;
  question: string | null;
  ref: { tool: string; args: Record<string, string> };
}

function renderNight(c: HighlightCandidate, tz: string): Rendered {
  const f = c.facts;
  const date = str(f.date);
  const ref = { tool: "get_day_overview", args: { date } };
  const title = "Tu noche (00:00 a 07:00)";
  if (num(f.readings) === 0)
    return {
      title,
      detail:
        "No hay lecturas del sensor entre las 00:00 y las 07:00, así que no hay resumen de la noche. Puede que el teléfono no haya estado cerca de la bomba o sin internet, o que el sensor estuviera en cambio.",
      question: null,
      ref,
    };
  const parts: string[] = [
    `Promedio de ${num(f.mean_mg_dl)} mg/dL y ${num(f.tir_pct)} % del tiempo en rango.`,
  ];
  const hypos = num(f.hypo_events) ?? 0;
  if (hypos > 0) {
    const at = num(f.lowest_event_start);
    parts.push(
      `Hubo ${plural(hypos, "episodio", "episodios")} bajo el rango; el valor más bajo fue ${num(f.lowest_mg_dl)} mg/dL${at === null ? "" : ` (episodio desde las ${clock(at, tz)})`}.`,
    );
  } else parts.push("Sin episodios bajo el rango.");
  const hs = num(f.high_start);
  const he = num(f.high_end);
  if (hs !== null && he !== null)
    parts.push(
      `Estuviste sobre el rango de ${clock(hs, tz)} a ${clock(he, tz)}, con un máximo de ${num(f.high_max_mg_dl)} mg/dL.`,
    );
  else if ((num(f.tar_pct) ?? 0) === 0) parts.push("No hubo lecturas sobre el rango.");
  const gs = num(f.gap_start);
  const ge = num(f.gap_end);
  if (gs !== null && ge !== null)
    parts.push(`Hubo un tramo sin datos del sensor de ${clock(gs, tz)} a ${clock(ge, tz)}.`);
  if (f.sufficient_data === false)
    parts.push(`Cobertura de datos de ${num(f.coverage_pct)} %: tómalo como orientativo.`);
  const sg = num(f.smartguard_pct);
  if (sg !== null)
    parts.push(
      sg >= 99
        ? "SmartGuard estuvo activo toda la noche (estimado)."
        : `SmartGuard estuvo activo cerca del ${sg} % de la noche (estimado).`,
    );
  return {
    title,
    detail: parts.join(" "),
    question:
      hypos > 0
        ? "Tuve una baja durante la madrugada: ¿qué podría explicarla y vale la pena revisar algo?"
        : null,
    ref,
  };
}

function render(c: HighlightCandidate, now: number, tz: string): Rendered {
  const f = c.facts;
  switch (c.kind) {
    case "night":
      return renderNight(c, tz);
    case "data_gap": {
      const last = num(f.last_reading_at);
      const minutes = num(f.minutes_since_last_reading) ?? 0;
      const since =
        minutes >= 120 ? `hace unas ${Math.floor(minutes / 60)} h` : `hace ${minutes} min`;
      return {
        title:
          last === null ? "Todavía no hay datos del sensor" : "No llegan datos nuevos del sensor",
        detail:
          (last === null
            ? "El servicio todavía no recibe lecturas del sensor. "
            : `El último dato del sensor es de ${whenLabel(last, now, tz)} (${since}). `) +
          "Suele pasar cuando el teléfono con MiniMed Mobile está lejos de la bomba o sin internet, o cuando el sensor está en cambio o calentamiento. Vale la pena mirar la app cuando puedas.",
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    }
    case "sync_problem":
      return {
        title: "La conexión con CareLink necesita atención",
        detail:
          str(f.status) === "needs_relogin"
            ? NOTES.needsRelogin
            : "La sincronización con CareLink no está funcionando; los datos pueden estar desactualizados hasta que se revise.",
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    case "sensor_ending": {
      const endsAt = num(f.ends_at);
      return {
        title: "El sensor está por terminar",
        detail: `Según CareLink, al sensor le quedan unas ${num(f.remaining_hours)} h${endsAt === null ? "" : `: terminaría ${whenLabel(endsAt, now, tz)}`}. Puede ser buen momento para tener el siguiente a mano. ${NOTES.sensorRemaining}`,
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    }
    case "set_change_due": {
      const last = num(f.last_change_at);
      const due = num(f.due_at);
      const days = num(f.interval_days);
      const overdue = f.overdue === true;
      return {
        title: overdue ? "El cambio de set ya tocaba" : "Se acerca el cambio de set",
        detail:
          `El último cambio de reservorio fue ${last === null ? "hace unos días" : whenLabel(last, now, tz)}. ` +
          `Con cambios de set cada ${days} días, el próximo ${overdue ? "tocaba" : "toca"} ${due === null ? "pronto" : whenLabel(due, now, tz)}. ` +
          (overdue
            ? "Si ya lo cambiaste sin cambiar el reservorio, no hace falta hacer nada. "
            : "") +
          NOTES.setChangeInferred,
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    }
    case "reservoir_low":
      return {
        title: "Queda poco en el reservorio",
        detail: `El reservorio de la bomba marca unas ${num(f.reservoir_units)} unidades restantes. Puede ser buen momento para tener a mano el reemplazo.`,
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    case "pump_battery_low":
      return {
        title: "Batería de la bomba baja",
        detail: `La batería de la bomba está en ${num(f.battery_pct)} %. Puede ser buen momento para tener una pila de repuesto a mano.`,
        question: null,
        ref: { tool: "get_current_status", args: {} },
      };
    case "pattern": {
      const { pattern_key, n, min_n, ...details } = f;
      const p: Pattern = {
        key: str(pattern_key),
        status: "pattern",
        n: num(n) ?? 0,
        min_n: num(min_n) ?? 0,
        details: Object.fromEntries(
          Object.entries(details).map(([k, v]) => [k, typeof v === "boolean" ? null : v]),
        ),
      };
      return {
        title: "Un patrón en tus datos de los últimos 30 días",
        detail: `${capitalize(patternSummary(p))} ${NOTES.patternsPrudent}`,
        question:
          PATTERN_QUESTIONS[p.key] ??
          "Veo una asociación en mis datos: ¿cómo la interpreta mi equipo médico?",
        ref: { tool: "find_patterns", args: { period: `${PATTERN_DAYS}d` } },
      };
    }
    case "week_improved":
      return {
        title: "Tu semana mejoró",
        detail: `Entre el ${dayLabel(str(f.week_start))} y el ${dayLabel(str(f.week_end))} tuviste ${num(f.tir_pct)} % del tiempo en rango, ${num(f.gain_points)} puntos más que la semana anterior.`,
        question: null,
        ref: {
          tool: "get_weekly_report",
          args: { end_date: str(f.week_end) },
        },
      };
    case "tir_streak":
      return {
        title: `${f.at_least === true ? "Al menos " : ""}${num(f.days)} días seguidos con 70 % o más en rango`,
        detail: `Desde el ${dayLabel(str(f.since))}, cada día completo tuvo al menos 70 % del tiempo en rango, la meta del consenso internacional.`,
        question: null,
        ref: { tool: "get_glucose_summary", args: { start_date: str(f.since) } },
      };
    case "hypo_free_nights":
      return {
        title: `${f.at_least === true ? "Al menos " : ""}${num(f.nights)} noches seguidas sin bajas`,
        detail: `Desde la noche del ${dayLabel(str(f.since))}, ninguna madrugada (00:00 a 06:00) tuvo episodios bajo el rango.`,
        question: null,
        ref: { tool: "find_events", args: { type: "hypo", start_date: str(f.since) } },
      };
    default:
      throw new Error(`unknown_highlight_kind:${c.kind}`);
  }
}

function priorityOf(rank: number): "high" | "normal" | "low" {
  if (rank <= 20) return "high";
  if (rank <= 40) return "normal";
  return "low";
}

export const getHighlights = defineTool({
  name: "get_highlights",
  title: "Novedades para contarle a la persona",
  description:
    "Devuelve hasta 5 novedades priorizadas que vale la pena contarle a la persona sin que pregunte, pensadas para las revisiones periódicas y rutinas de Claude Duet (por ejemplo, el resumen de cada mañana). " +
    "Categorías: night_summary (la noche de 00:00 a 07:00), logistics (datos que no llegan, sensor por terminar, reservorio o batería bajos, conexión con CareLink), new_pattern (patrones de los últimos 30 días con n >= 5) y progress (rachas y mejoras). " +
    "Cada novedad se entrega una sola vez: lo que ya devolvió no vuelve a aparecer (un patrón puede volver tras 28 días si sigue presente). Si la lista viene vacía, no hay nada nuevo que contar: dilo en una línea o no digas nada. " +
    "Cuenta cada novedad con tus palabras, breve y sin tono de alarma; si trae suggested_question_for_doctor, ofrécela como pregunta para el equipo médico. Para el detalle, usa la herramienta de data_ref. " +
    "Si el dato tiene más de 30 minutos, pide una sincronización con CareLink antes de calcular.",
  inputSchema: HighlightsInput,
  outputSchema: HighlightsOutput,
  touchesItself: true,
  async run(input, ctx) {
    const profile = await ctx.data.profile();
    const tz = profile.timezone;
    const range = rangeOf(profile);
    const [latest0, snap0, sync0] = await Promise.all([
      ctx.data.latestReading(),
      ctx.data.latestSnapshot(),
      ctx.data.syncInfo(),
    ]);
    const lastAt = Math.max(latest0?.ts ?? -Infinity, snap0?.lastSgAt ?? -Infinity);
    const synced = await touchAndSyncIfStale(ctx, lastAt, sync0, HIGHLIGHTS_STALE_MS);
    const { requested, refreshed, sync } = synced;

    const now = ctx.now();
    let since = now - DAY_MS;
    if (input.since !== undefined) {
      try {
        since = parseLocalDateTime(input.since, tz);
      } catch {
        throw new ToolInputError("since inválido: usa YYYY-MM-DDTHH:MM (hora local).");
      }
      if (since > now) throw new ToolInputError("since está en el futuro.");
    }

    const start = now - HIGHLIGHT_LOOKBACK_DAYS * DAY_MS;
    const patternStart = now - PATTERN_DAYS * DAY_MS;
    const night = lastNight(now, tz);
    const [readings, meals, insulin, tags, status, snapshots, deviceEvents, snap, latest] =
      await Promise.all([
        ctx.data.readings(start, now + 1),
        ctx.data.meals(patternStart, now),
        ctx.data.insulin(patternStart, now),
        ctx.data.contextTags(patternStart, now),
        ctx.data.statusHistory(patternStart - DAY_MS, now + 1),
        ctx.data.snapshots(night.start, night.end),
        ctx.data.deviceEvents(night.start, night.end),
        refreshed ? ctx.data.latestSnapshot() : Promise.resolve(snap0),
        refreshed ? ctx.data.latestReading() : Promise.resolve(latest0),
      ]);

    const candidates = highlightCandidates({
      now,
      tz,
      range,
      readings,
      meals,
      insulin,
      tags: tags.map((t) => ({ kind: t.kind, start: t.startAt, end: t.endAt })),
      status,
      snapshots,
      deviceEvents,
      device: snap
        ? {
            capturedAt: snap.capturedAt,
            sensorRemainingMin: snap.sensorRemainingMin,
            reservoirUnits: snap.reservoirUnits,
            pumpBatteryPct: snap.pumpBatteryPct,
          }
        : null,
      syncStatus: sync.status,
      setChangeDays: profile.infusionSetChangeDays ?? null,
    });
    const delivered = await ctx.data.deliveredInsights(candidates.map((c) => c.key));
    const includeDelivered = input.include_delivered === true;
    const sel = selectHighlights(candidates, delivered, { now, since, includeDelivered });

    const notes: string[] = [];
    if (!includeDelivered && sel.selected.length > 0) {
      try {
        await ctx.data.markInsightsDelivered(
          sel.selected.map((c) => c.key),
          now,
        );
      } catch {
        notes.push(NOTES.highlightsNotRecorded);
      }
    }
    if (sel.selected.length === 0) notes.push(NOTES.highlightsNothingNew);
    if ((profile.infusionSetChangeDays ?? null) === null) notes.push(NOTES.setDaysUnknown);
    if (sel.more > 0) notes.push(NOTES.highlightsMore(sel.more));
    if (requested && !refreshed) notes.push(NOTES.syncRequested);

    return {
      timezone: tz,
      generated_at: formatLocal(now, tz),
      since: formatLocal(since, tz),
      highlights: sel.selected.map((c) => {
        const r = render(c, now, tz);
        return {
          insight_key: c.key,
          category: c.category,
          priority: priorityOf(c.rank),
          title: r.title,
          detail: r.detail,
          suggested_question_for_doctor: r.question,
          data_ref: r.ref,
          at: formatLocal(c.at, tz),
        };
      }),
      more_available: sel.more,
      already_delivered: sel.alreadyDelivered,
      freshness: { ...freshnessOut(latest, sync, now, tz), sync_requested: requested, refreshed },
      notes,
      disclaimer: DISCLAIMER,
    };
  },
});
