/**
 * Proactive highlights for Claude Duet (ADR-0014, PLAN Stage 4). Pure and
 * deterministic: this module decides WHAT is worth telling (thresholds and
 * statistical minimums); the tool layer only renders Spanish text and the
 * LLM only writes it up. Never a dose or settings recommendation, never an
 * "urgent" priority (CLAUDE.md principles 9 and 10).
 *
 * Every candidate has a stable `key`. The tool records delivered keys in
 * `insight_log`, so the same insight is not told twice; a few keys may come
 * back after `repeatAfterDays` (a pattern still present a month later).
 */

import { findEvents } from "./events";
import { perDayMetrics } from "./daily";
import { inWindow, round, windowMetrics, type Reading, type TargetRange } from "./glucose";
import { findPatterns, jumps, type PatternInput, type StatusSample } from "./patterns";
import { smartGuardStats, type DeviceEvent, type PumpSnapshot } from "./pump";
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  addDays,
  dayWindow,
  localDate,
  localWeekday,
  parseDate,
  zonedTimeToUtc,
} from "./time";

export const HIGHLIGHT_CATEGORIES = [
  "night_summary",
  "new_pattern",
  "progress",
  "logistics",
] as const;
export type HighlightCategory = (typeof HIGHLIGHT_CATEGORIES)[number];

/** At most this many highlights per call (ADR-0014). */
export const MAX_HIGHLIGHTS = 5;
/** Local hour when the night window ends (00:00 to 07:00). */
export const NIGHT_END_HOUR = 7;
/** No new reading for this long is a logistics highlight. */
export const DATA_GAP_MIN = 60;
/** A hole of at least this long inside the night is mentioned. */
export const NIGHT_GAP_MIN = 60;
/** Sensor life remaining (CareLink, ⚠️ meaning not verified) worth mentioning. */
export const SENSOR_ENDING_MIN = 24 * 60;
/** Reservoir units worth mentioning (amount left in the pump, never a dose). */
export const RESERVOIR_LOW_UNITS = 30;
export const PUMP_BATTERY_LOW_PCT = 25;
/** Device fields older than this are not used for logistics. */
export const DEVICE_MAX_AGE_MS = 3 * HOUR_MS;
/** A pattern still present is told again only after this many days. */
export const PATTERN_REPEAT_DAYS = 28;
/** Patterns are searched over this many days (same default as find_patterns). */
export const PATTERN_DAYS = 30;
/** Weekly TIR improvement (percentage points) worth celebrating. */
export const WEEK_TIR_GAIN_POINTS = 5;
/** International consensus goal for time in range. */
export const TIR_GOAL_PCT = 70;
export const TIR_STREAK_MILESTONES = [3, 7, 14, 30] as const;
export const HYPO_FREE_NIGHT_MILESTONES = [7, 14, 30] as const;
/** The set-change reminder starts this long before the change is due (ADR-0024). */
export const SET_CHANGE_LEAD_MS = 12 * HOUR_MS;
/** ...and stops this long after: the inference probably missed a change. */
export const SET_CHANGE_GRACE_MS = 2 * DAY_MS;
/** Reservoir jump (units) taken as a new reservoir, and usually a new set. ⚠️ inferred. */
export const RESERVOIR_REFILL_UNITS = 20;
/** Readings needed: the longest milestone plus a margin. */
export const HIGHLIGHT_LOOKBACK_DAYS = 35;

/** Display order (lower first). Never "urgent": it is only an order. */
const RANK = {
  sync_problem: 5,
  data_gap: 10,
  night_with_hypo: 15,
  night: 20,
  sensor_ending: 30,
  set_change_due: 31,
  reservoir_low: 32,
  pump_battery_low: 33,
  pattern: 40,
  progress: 50,
} as const;

export type Fact = number | string | boolean | null;

export interface HighlightCandidate {
  /** Stable deduplication key (stored in insight_log). */
  key: string;
  category: HighlightCategory;
  /** What the tool layer renders, e.g. "night", "data_gap", "pattern". */
  kind: string;
  rank: number;
  /** Instant the insight refers to (end of the night, now for current state...). */
  at: number;
  /** null: never repeated. Otherwise, eligible again this many days after delivery. */
  repeatAfterDays: number | null;
  facts: Record<string, Fact>;
}

export interface DeviceState {
  capturedAt: number;
  sensorRemainingMin: number | null;
  reservoirUnits: number | null;
  pumpBatteryPct: number | null;
}

export interface HighlightInput {
  now: number;
  tz: string;
  range: TargetRange;
  /** Readings of the last HIGHLIGHT_LOOKBACK_DAYS days. */
  readings: readonly Reading[];
  meals: PatternInput["meals"];
  insulin: PatternInput["insulin"];
  tags: PatternInput["tags"];
  /** Sensor life and reservoir samples of the last PATTERN_DAYS + 1 days. */
  status: readonly StatusSample[];
  /** Shield-state samples and device events covering the last night. */
  snapshots: readonly PumpSnapshot[];
  deviceEvents: readonly DeviceEvent[];
  device: DeviceState | null;
  syncStatus: string;
  /** Days between infusion set changes, as told by the person (ADR-0024); null if unknown. */
  setChangeDays?: number | null;
}

// ---------------------------------------------------------------------------
// Night
// ---------------------------------------------------------------------------

/** The last complete night [00:00, 07:00) local: today's if it already ended, else yesterday's. */
export function lastNight(now: number, tz: string): { date: string; start: number; end: number } {
  const today = localDate(now, tz);
  for (const date of [today, addDays(today, -1)]) {
    const { year, month, day } = parseDate(date);
    const start = dayWindow(date, tz).start;
    const end = zonedTimeToUtc(year, month, day, NIGHT_END_HOUR, 0, tz);
    if (end <= now) return { date, start, end };
  }
  // Unreachable: yesterday's night always ended before now.
  throw new Error("no_night");
}

/** Longest hole between consecutive readings in [start, end), edges included. */
function longestGap(readings: readonly Reading[], start: number, end: number) {
  let best = { start, end: start, minutes: 0 };
  let prev = start;
  for (const r of [...inWindow(readings, start, end), { ts: end, mgDl: 0 }]) {
    const minutes = Math.round((r.ts - prev) / MINUTE_MS);
    if (minutes > best.minutes) best = { start: prev, end: r.ts, minutes };
    prev = r.ts;
  }
  return best;
}

export function nightCandidate(p: HighlightInput): HighlightCandidate {
  const n = lastNight(p.now, p.tz);
  const m = windowMetrics(p.readings, n.start, n.end, p.range);
  const hypos = findEvents(p.readings, n.start, n.end, { type: "hypo", threshold: p.range.low });
  const highs = findEvents(p.readings, n.start, n.end, { type: "hyper", threshold: p.range.high });
  const longestHigh = [...highs].sort((a, b) => b.duration_min - a.duration_min)[0] ?? null;
  const lowest = hypos.reduce<number | null>(
    (a, e) => (a === null || e.extreme_mg_dl < a ? e.extreme_mg_dl : a),
    null,
  );
  const lowestAt = hypos.find((e) => e.extreme_mg_dl === lowest)?.start ?? null;
  const gap = m.readings > 0 ? longestGap(p.readings, n.start, n.end) : null;
  const sg = smartGuardStats(p.snapshots, p.deviceEvents, [], n.start, n.end);
  const maxReading = inWindow(p.readings, n.start, n.end).reduce<Reading | null>(
    (a, r) => (a === null || r.mgDl > a.mgDl ? r : a),
    null,
  );
  return {
    key: `night:${n.date}`,
    category: "night_summary",
    kind: "night",
    rank: hypos.length > 0 ? RANK.night_with_hypo : RANK.night,
    at: n.end,
    repeatAfterDays: null,
    facts: {
      date: n.date,
      start: n.start,
      end: n.end,
      readings: m.readings,
      coverage_pct: m.coverage_pct,
      sufficient_data: m.sufficient_data,
      mean_mg_dl: m.mean_mg_dl,
      tir_pct: m.tir_pct,
      tbr_pct: m.tbr_pct,
      tar_pct: m.tar_pct,
      max_mg_dl: maxReading?.mgDl ?? null,
      max_at: maxReading?.ts ?? null,
      hypo_events: hypos.length,
      lowest_mg_dl: lowest,
      lowest_event_start: lowestAt,
      high_start: longestHigh?.start ?? null,
      high_end: longestHigh?.end ?? null,
      high_max_mg_dl: longestHigh?.extreme_mg_dl ?? null,
      gap_start: gap && gap.minutes >= NIGHT_GAP_MIN ? gap.start : null,
      gap_end: gap && gap.minutes >= NIGHT_GAP_MIN ? gap.end : null,
      gap_minutes: gap && gap.minutes >= NIGHT_GAP_MIN ? gap.minutes : null,
      smartguard_pct: sg.smartguard_pct,
      smartguard_observed_pct: sg.observed_pct,
    },
  };
}

// ---------------------------------------------------------------------------
// Logistics
// ---------------------------------------------------------------------------

const PROBLEM_SYNC = ["needs_relogin", "error", "revoked", "paused"];

export function logisticsCandidates(p: HighlightInput): HighlightCandidate[] {
  const out: HighlightCandidate[] = [];
  if (PROBLEM_SYNC.includes(p.syncStatus)) {
    out.push({
      key: `sync:${p.syncStatus}`,
      category: "logistics",
      kind: "sync_problem",
      rank: RANK.sync_problem,
      at: p.now,
      repeatAfterDays: 1,
      facts: { status: p.syncStatus },
    });
  }

  const last = p.readings.reduce<number | null>(
    (a, r) => (a === null || r.ts > a ? r.ts : a),
    null,
  );
  const minutes = last === null ? null : Math.floor((p.now - last) / MINUTE_MS);
  if (last === null || (minutes !== null && minutes >= DATA_GAP_MIN)) {
    out.push({
      key: `data_gap:${last ?? "none"}`,
      category: "logistics",
      kind: "data_gap",
      rank: RANK.data_gap,
      at: p.now,
      repeatAfterDays: null,
      facts: { last_reading_at: last, minutes_since_last_reading: minutes },
    });
  }

  const d = p.device;
  if (d && p.now - d.capturedAt <= DEVICE_MAX_AGE_MS) {
    if (d.sensorRemainingMin !== null && d.sensorRemainingMin <= SENSOR_ENDING_MIN) {
      const lastSensor = jumps(p.status, (s) => s.sensorRemainingMin, 12 * 60).at(-1);
      const endsAt = d.capturedAt + d.sensorRemainingMin * MINUTE_MS;
      out.push({
        key: `sensor_ending:${lastSensor ?? localDate(endsAt, p.tz)}`,
        category: "logistics",
        kind: "sensor_ending",
        rank: RANK.sensor_ending,
        at: p.now,
        repeatAfterDays: null,
        facts: {
          remaining_hours: round(d.sensorRemainingMin / 60),
          ends_at: endsAt,
        },
      });
    }
    if (d.reservoirUnits !== null && d.reservoirUnits <= RESERVOIR_LOW_UNITS) {
      const lastFill = jumps(p.status, (s) => s.reservoirUnits, RESERVOIR_REFILL_UNITS).at(-1);
      out.push({
        key: `reservoir_low:${lastFill ?? localDate(p.now, p.tz)}`,
        category: "logistics",
        kind: "reservoir_low",
        rank: RANK.reservoir_low,
        at: p.now,
        repeatAfterDays: null,
        facts: { reservoir_units: round(d.reservoirUnits) },
      });
    }
    if (d.pumpBatteryPct !== null && d.pumpBatteryPct <= PUMP_BATTERY_LOW_PCT) {
      out.push({
        key: `pump_battery_low:${localDate(p.now, p.tz)}`,
        category: "logistics",
        kind: "pump_battery_low",
        rank: RANK.pump_battery_low,
        at: p.now,
        repeatAfterDays: null,
        facts: { battery_pct: d.pumpBatteryPct },
      });
    }
  }
  return out;
}

/**
 * Last reservoir refill (⚠️ inferred as the last set change, ADR-0024) and
 * when the next change is due. Null when no refill is in the samples.
 */
export function infusionSetSchedule(
  status: readonly StatusSample[],
  intervalDays: number,
): { lastChangeAt: number; dueAt: number } | null {
  const last = jumps(status, (s) => s.reservoirUnits, RESERVOIR_REFILL_UNITS).at(-1);
  if (last === undefined) return null;
  return { lastChangeAt: last, dueAt: last + intervalDays * DAY_MS };
}

/**
 * Next infusion set change (ADR-0024): last reservoir refill (⚠️ inferred as
 * the last set change) plus the person's interval. Told once per change, from
 * 12 h before it is due until 2 days after.
 */
export function setChangeCandidate(p: HighlightInput): HighlightCandidate | null {
  const days = p.setChangeDays ?? null;
  if (days === null) return null;
  const schedule = infusionSetSchedule(p.status, days);
  if (schedule === null) return null;
  const { lastChangeAt: last, dueAt } = schedule;
  if (p.now < dueAt - SET_CHANGE_LEAD_MS || p.now > dueAt + SET_CHANGE_GRACE_MS) return null;
  return {
    key: `set_change_due:${last}`,
    category: "logistics",
    kind: "set_change_due",
    rank: RANK.set_change_due,
    at: p.now,
    repeatAfterDays: null,
    facts: { last_change_at: last, due_at: dueAt, interval_days: days, overdue: p.now > dueAt },
  };
}

// ---------------------------------------------------------------------------
// Patterns (n >= 5, reused from find_patterns)
// ---------------------------------------------------------------------------

export function patternCandidates(p: HighlightInput): HighlightCandidate[] {
  const start = p.now - PATTERN_DAYS * DAY_MS;
  return findPatterns({
    readings: p.readings,
    start,
    end: p.now,
    tz: p.tz,
    range: p.range,
    meals: p.meals,
    insulin: p.insulin,
    tags: p.tags,
    status: p.status,
  })
    .filter((x) => x.status === "pattern")
    .map((x) => ({
      key: `pattern:${x.key}`,
      category: "new_pattern" as const,
      kind: "pattern",
      rank: RANK.pattern,
      at: p.now,
      repeatAfterDays: PATTERN_REPEAT_DAYS,
      facts: { pattern_key: x.key, n: x.n, min_n: x.min_n, ...x.details },
    }));
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

function milestone(length: number, steps: readonly number[]): number | null {
  return [...steps].reverse().find((s) => length >= s) ?? null;
}

/** Last completed Monday-to-Sunday week vs the one before, if TIR rose enough. */
function weekProgress(p: HighlightInput): HighlightCandidate | null {
  const today = localDate(p.now, p.tz);
  const weekday = localWeekday(dayWindow(today, p.tz).start, p.tz);
  const thisMonday = addDays(today, -((weekday + 6) % 7));
  const weekStart = addDays(thisMonday, -7);
  const prevStart = addDays(thisMonday, -14);
  const w = { start: dayWindow(weekStart, p.tz).start, end: dayWindow(thisMonday, p.tz).start };
  const pw = { start: dayWindow(prevStart, p.tz).start, end: w.start };
  const m = windowMetrics(p.readings, w.start, w.end, p.range);
  const mp = windowMetrics(p.readings, pw.start, pw.end, p.range);
  if (!m.sufficient_data || !mp.sufficient_data || m.tir_pct === null || mp.tir_pct === null)
    return null;
  const gain = round(m.tir_pct - mp.tir_pct);
  if (gain < WEEK_TIR_GAIN_POINTS) return null;
  return {
    key: `progress:week:${weekStart}`,
    category: "progress",
    kind: "week_improved",
    rank: RANK.progress,
    at: w.end,
    repeatAfterDays: null,
    facts: {
      week_start: weekStart,
      week_end: addDays(thisMonday, -1),
      tir_pct: m.tir_pct,
      previous_tir_pct: mp.tir_pct,
      gain_points: gain,
    },
  };
}

/** Consecutive complete days (ending yesterday) with TIR >= 70 % and enough data. */
function tirStreak(p: HighlightInput): HighlightCandidate | null {
  const yesterday = addDays(localDate(p.now, p.tz), -1);
  const first = addDays(yesterday, -(HIGHLIGHT_LOOKBACK_DAYS - 2));
  const days = perDayMetrics(p.readings, first, yesterday, p.tz, p.range, p.now).reverse();
  let length = 0;
  for (const d of days) {
    if (!d.metrics.sufficient_data || (d.metrics.tir_pct ?? 0) < TIR_GOAL_PCT) break;
    length++;
  }
  const m = milestone(length, TIR_STREAK_MILESTONES);
  if (m === null) return null;
  const since = addDays(yesterday, -(length - 1));
  return {
    key: `progress:tir_streak:${since}:${m}`,
    category: "progress",
    kind: "tir_streak",
    rank: RANK.progress,
    at: dayWindow(yesterday, p.tz).end,
    repeatAfterDays: null,
    facts: {
      days: length,
      /** The streak reaches the start of the loaded history: it may be longer. */
      at_least: length === days.length,
      milestone: m,
      since,
      goal_pct: TIR_GOAL_PCT,
    },
  };
}

/** Consecutive covered nights (00:00-06:00, ending last night) without a hypo. */
function hypoFreeNights(p: HighlightInput): HighlightCandidate | null {
  const last = lastNight(p.now, p.tz).date;
  let length = 0;
  let since = last;
  const maxNights = HIGHLIGHT_LOOKBACK_DAYS - 1;
  for (let i = 0; i < maxNights; i++) {
    const date = addDays(last, -i);
    const s = dayWindow(date, p.tz).start;
    const e = s + 6 * HOUR_MS;
    const m = windowMetrics(p.readings, s, e, p.range);
    if (!m.sufficient_data) break;
    if (findEvents(p.readings, s, e, { type: "hypo", threshold: p.range.low }).length) break;
    length++;
    since = date;
  }
  const m = milestone(length, HYPO_FREE_NIGHT_MILESTONES);
  if (m === null) return null;
  return {
    key: `progress:hypo_free_nights:${since}:${m}`,
    category: "progress",
    kind: "hypo_free_nights",
    rank: RANK.progress,
    at: lastNight(p.now, p.tz).end,
    repeatAfterDays: null,
    facts: { nights: length, at_least: length === maxNights, milestone: m, since },
  };
}

export function progressCandidates(p: HighlightInput): HighlightCandidate[] {
  return [weekProgress(p), tirStreak(p), hypoFreeNights(p)].filter(
    (x): x is HighlightCandidate => x !== null,
  );
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export function highlightCandidates(p: HighlightInput): HighlightCandidate[] {
  return [
    ...logisticsCandidates(p),
    setChangeCandidate(p),
    nightCandidate(p),
    ...patternCandidates(p),
    ...progressCandidates(p),
  ].filter((c): c is HighlightCandidate => c !== null);
}

export interface SelectOptions {
  now: number;
  /** Only insights that refer to this instant or later. */
  since: number;
  /** Ignore insight_log (re-telling what was already said). */
  includeDelivered?: boolean;
  max?: number;
}

export interface Selection {
  selected: HighlightCandidate[];
  /** Eligible insights left out by the cap. */
  more: number;
  /** Candidates skipped because they were already delivered. */
  alreadyDelivered: number;
}

/** Deterministic pick: not yet delivered (or due again), newest first within each rank. */
export function selectHighlights(
  candidates: readonly HighlightCandidate[],
  delivered: ReadonlyMap<string, number>,
  opts: SelectOptions,
): Selection {
  const max = opts.max ?? MAX_HIGHLIGHTS;
  const recent = candidates.filter((c) => c.at >= opts.since);
  const isDue = (c: HighlightCandidate) => {
    const at = delivered.get(c.key);
    if (at === undefined || opts.includeDelivered) return true;
    return c.repeatAfterDays !== null && opts.now - at >= c.repeatAfterDays * DAY_MS;
  };
  const eligible = recent
    .filter(isDue)
    .sort((a, b) => a.rank - b.rank || b.at - a.at || a.key.localeCompare(b.key));
  return {
    selected: eligible.slice(0, max),
    more: Math.max(0, eligible.length - max),
    alreadyDelivered: recent.length - eligible.length,
  };
}
