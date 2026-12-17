/**
 * Recurring patterns (find_patterns, PLAN Stage 3). Every pattern needs at
 * least MIN_PATTERN_N observations; below that it reports
 * "insufficient_data" instead of a guess. Thresholds are documented in
 * ADR-0021. Descriptive associations, never causes or advice.
 */

import { localClock } from "./agp";
import { perDayMetrics } from "./daily";
import { findEvents } from "./events";
import { inWindow, round, windowMetrics, type Reading, type TargetRange } from "./glucose";
import { mealResponse, type MealMarker } from "./meals";
import type { InsulinEvent } from "./pump";
import { DAY_MS, HOUR_MS, MINUTE_MS, addDays, dayWindow, localDate } from "./time";

export const MIN_PATTERN_N = 5;
/** Share of observations needed to call something a pattern. */
const NIGHT_HYPO_SHARE = 0.25;
const NIGHT_HYPO_MIN_COUNT = 2;
const BREAKFAST_HIGH_SHARE = 0.5;
/** Difference in TIR (percentage points) worth mentioning. */
const TIR_DIFF_POINTS = 10;
/** Difference in time below range (points) worth mentioning. */
const TBR_DIFF_POINTS = 2;
const MIN_COVERAGE = 70;
/** Sensor change: remaining life jumps up by more than this. ⚠️ inferred. */
const SENSOR_JUMP_MIN = 12 * 60;
/** Reservoir (and usually set) change: reservoir jumps up by this many units. ⚠️ inferred. */
const RESERVOIR_JUMP_UNITS = 20;
/** Tag effect window: tag time (or 1 h if open) plus the following 12 h. */
const TAG_DEFAULT_MS = HOUR_MS;
const TAG_AFTER_MS = 12 * HOUR_MS;

export type PatternStatus = "pattern" | "no_pattern" | "insufficient_data";

export interface Pattern {
  key: string;
  status: PatternStatus;
  n: number;
  min_n: number;
  details: Record<string, number | string | null>;
}

export interface ContextTagSpan {
  kind: string;
  start: number;
  end: number | null;
}

export interface StatusSample {
  capturedAt: number;
  sensorRemainingMin: number | null;
  reservoirUnits: number | null;
}

export interface PatternInput {
  readings: readonly Reading[];
  start: number;
  end: number;
  tz: string;
  range: TargetRange;
  meals: readonly MealMarker[];
  insulin: readonly InsulinEvent[];
  tags: readonly ContextTagSpan[];
  status: readonly StatusSample[];
}

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; // eslint-disable-line @typescript-eslint/no-non-null-assertion
}

function hhmm(minute: number): string {
  const m = Math.round(minute) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function status(n: number, found: boolean): PatternStatus {
  if (n < MIN_PATTERN_N) return "insufficient_data";
  return found ? "pattern" : "no_pattern";
}

/** Pooled metrics of several windows (readings deduplicated by window order). */
function pooled(
  readings: readonly Reading[],
  windows: readonly [number, number][],
  range: TargetRange,
) {
  const rs: Reading[] = [];
  let expected = 0;
  for (const [s, e] of windows) {
    const m = windowMetrics(readings, s, e, range);
    expected += m.expected_readings;
    rs.push(...inWindow(readings, s, e));
  }
  if (rs.length === 0) return { tir: null, tbr: null, mean: null, coverage: 0 };
  const low = rs.filter((r) => r.mgDl < range.low).length;
  const high = rs.filter((r) => r.mgDl > range.high).length;
  return {
    tir: round(((rs.length - low - high) / rs.length) * 100),
    tbr: round((low / rs.length) * 100),
    mean: Math.round(rs.reduce((a, r) => a + r.mgDl, 0) / rs.length),
    coverage: expected ? round((rs.length / expected) * 100) : 0,
  };
}

function covered(readings: readonly Reading[], s: number, e: number, range: TargetRange) {
  return windowMetrics(readings, s, e, range).coverage_pct >= MIN_COVERAGE;
}

export function nocturnalHypos(p: PatternInput): Pattern {
  const clock = localClock(p.tz);
  let nights = 0;
  let withHypo = 0;
  const minutes: number[] = [];
  for (let d = localDate(p.start, p.tz); ; d = addDays(d, 1)) {
    const ds = dayWindow(d, p.tz).start;
    if (ds >= p.end) break;
    const s = Math.max(ds, p.start);
    const e = Math.min(ds + 6 * HOUR_MS, p.end);
    if (e - s < 5 * HOUR_MS || !covered(p.readings, s, e, p.range)) continue;
    nights++;
    const evs = findEvents(p.readings, s, e, { type: "hypo", threshold: p.range.low });
    if (evs.length) {
      withHypo++;
      minutes.push(...evs.map((x) => clock(x.start).minute));
    }
  }
  const found =
    withHypo >= NIGHT_HYPO_MIN_COUNT && withHypo / Math.max(1, nights) >= NIGHT_HYPO_SHARE;
  const med = median(minutes);
  return {
    key: "nocturnal_hypos",
    status: status(nights, found),
    n: nights,
    min_n: MIN_PATTERN_N,
    details: {
      nights_observed: nights,
      nights_with_hypo: withHypo,
      pct_nights: nights ? round((withHypo / nights) * 100) : null,
      median_time: med === null ? null : hhmm(med),
    },
  };
}

export function breakfastPeaks(p: PatternInput): Pattern {
  const clock = localClock(p.tz);
  const peaks: number[] = [];
  const peakMin: number[] = [];
  let aboveCount = 0;
  for (const m of p.meals) {
    if (m.ts < p.start || m.ts >= p.end) continue;
    const minute = clock(m.ts).minute;
    if (minute < 5 * 60 || minute >= 11 * 60) continue;
    const r = mealResponse(p.readings, p.insulin, m.ts, {
      windowMin: 180,
      range: p.range,
      now: p.end,
    });
    if (!r.window_complete || r.coverage_pct < MIN_COVERAGE || r.peak_mg_dl === null) continue;
    peaks.push(r.peak_mg_dl);
    peakMin.push(r.peak_minutes_after ?? 0);
    if (r.peak_mg_dl > p.range.high) aboveCount++;
  }
  const n = peaks.length;
  const med = median(peaks);
  const medMin = median(peakMin);
  return {
    key: "breakfast_peaks",
    status: status(n, aboveCount / Math.max(1, n) >= BREAKFAST_HIGH_SHARE),
    n,
    min_n: MIN_PATTERN_N,
    details: {
      breakfasts_observed: n,
      peaks_above_range: aboveCount,
      median_peak_mg_dl: med === null ? null : Math.round(med),
      median_minutes_to_peak: medMin === null ? null : Math.round(medMin),
    },
  };
}

export function weekdayVsWeekend(p: PatternInput): Pattern {
  const days = perDayMetrics(
    p.readings,
    localDate(p.start, p.tz),
    localDate(p.end - 1, p.tz),
    p.tz,
    p.range,
    p.end,
  ).filter(
    (d) =>
      d.start >= p.start - MINUTE_MS &&
      d.end - d.start >= 20 * HOUR_MS &&
      d.metrics.sufficient_data,
  );
  const wd = days.filter((d) => d.weekday >= 1 && d.weekday <= 5);
  const we = days.filter((d) => d.weekday === 0 || d.weekday === 6);
  const avg = (xs: typeof days) =>
    xs.length ? round(xs.reduce((a, d) => a + (d.metrics.tir_pct ?? 0), 0) / xs.length) : null;
  const a = avg(wd);
  const b = avg(we);
  const diff = a !== null && b !== null ? round(b - a) : null;
  const n = Math.min(wd.length, we.length);
  return {
    key: "weekday_vs_weekend",
    status: status(n, diff !== null && Math.abs(diff) >= TIR_DIFF_POINTS),
    n,
    min_n: MIN_PATTERN_N,
    details: {
      weekday_days: wd.length,
      weekend_days: we.length,
      weekday_tir_pct: a,
      weekend_tir_pct: b,
      diff_tir_points: diff,
    },
  };
}

/** Instants where a counter jumps up (new sensor, refilled reservoir). ⚠️ inferred. */
export function jumps(
  samples: readonly StatusSample[],
  pick: (s: StatusSample) => number | null,
  minJump: number,
): number[] {
  const out: number[] = [];
  let prev: number | null = null;
  for (const s of [...samples].sort((a, b) => a.capturedAt - b.capturedAt)) {
    const v = pick(s);
    if (v === null) continue;
    if (prev !== null && v - prev >= minJump) out.push(s.capturedAt);
    prev = v;
  }
  return out;
}

/** First 24 h after each change vs. the rest of each change's life. */
function firstDayEffect(p: PatternInput, key: string, changes: readonly number[]): Pattern {
  const firstDay: [number, number][] = [];
  const rest: [number, number][] = [];
  changes.forEach((c, i) => {
    const next = Math.min(changes[i + 1] ?? p.end, c + 7 * DAY_MS, p.end);
    const d1 = Math.min(c + DAY_MS, next);
    if (c < p.start || !covered(p.readings, c, d1, p.range)) return;
    firstDay.push([c, d1]);
    if (next > d1) rest.push([d1, next]);
  });
  const a = pooled(p.readings, firstDay, p.range);
  const b = pooled(p.readings, rest, p.range);
  const diff = a.tir !== null && b.tir !== null ? round(a.tir - b.tir) : null;
  const n = firstDay.length;
  return {
    key,
    status: status(n, diff !== null && Math.abs(diff) >= TIR_DIFF_POINTS),
    n,
    min_n: MIN_PATTERN_N,
    details: {
      changes_detected: changes.filter((c) => c >= p.start).length,
      first_day_tir_pct: a.tir,
      later_days_tir_pct: b.tir,
      first_day_mean_mg_dl: a.mean,
      later_days_mean_mg_dl: b.mean,
      diff_tir_points: diff,
    },
  };
}

export function sensorDay(p: PatternInput): Pattern {
  return firstDayEffect(
    p,
    "sensor_day",
    jumps(p.status, (s) => s.sensorRemainingMin, SENSOR_JUMP_MIN),
  );
}

export function setChange(p: PatternInput): Pattern {
  return firstDayEffect(
    p,
    "set_change",
    jumps(p.status, (s) => s.reservoirUnits, RESERVOIR_JUMP_UNITS),
  );
}

export function tagEffects(p: PatternInput): Pattern[] {
  const kinds = [...new Set(p.tags.map((t) => t.kind))].sort();
  const all: [number, number][] = p.tags.map((t) => [
    t.start,
    Math.max(t.end ?? t.start + TAG_DEFAULT_MS, t.start) + TAG_AFTER_MS,
  ]);
  // Baseline: the period minus every tag window.
  const baseline: [number, number][] = [];
  let cursor = p.start;
  for (const [s, e] of [...all].sort((a, b) => a[0] - b[0])) {
    if (s > cursor) baseline.push([cursor, Math.min(s, p.end)]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < p.end) baseline.push([cursor, p.end]);
  const base = pooled(p.readings, baseline, p.range);

  return kinds.map((kind) => {
    const wins = p.tags
      .filter((t) => t.kind === kind && t.start >= p.start && t.start < p.end)
      .map((t): [number, number] => [
        t.start,
        Math.min(Math.max(t.end ?? t.start + TAG_DEFAULT_MS, t.start) + TAG_AFTER_MS, p.end),
      ])
      .filter(([s, e]) => covered(p.readings, s, e, p.range));
    const m = pooled(p.readings, wins, p.range);
    const dTir = m.tir !== null && base.tir !== null ? round(m.tir - base.tir) : null;
    const dTbr = m.tbr !== null && base.tbr !== null ? round(m.tbr - base.tbr) : null;
    const found =
      (dTir !== null && Math.abs(dTir) >= TIR_DIFF_POINTS) ||
      (dTbr !== null && Math.abs(dTbr) >= TBR_DIFF_POINTS);
    return {
      key: `tag_effect:${kind}`,
      status: status(wins.length, found),
      n: wins.length,
      min_n: MIN_PATTERN_N,
      details: {
        tag: kind,
        tagged_tir_pct: m.tir,
        baseline_tir_pct: base.tir,
        diff_tir_points: dTir,
        tagged_tbr_pct: m.tbr,
        baseline_tbr_pct: base.tbr,
        diff_tbr_points: dTbr,
      },
    };
  });
}

export function findPatterns(p: PatternInput): Pattern[] {
  return [
    nocturnalHypos(p),
    breakfastPeaks(p),
    weekdayVsWeekend(p),
    sensorDay(p),
    setChange(p),
    ...tagEffects(p),
  ];
}
