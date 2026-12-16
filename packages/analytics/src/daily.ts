/** Per-local-day metrics (weekly report, weekday vs weekend pattern). */

import { findEvents } from "./events";
import { windowMetrics, type Reading, type TargetRange, type WindowMetrics } from "./glucose";
import { addDays, dayWindow, localWeekday } from "./time";

export interface DayMetrics {
  date: string;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
  start: number;
  end: number;
  metrics: WindowMetrics;
  hypo_events: number;
  hyper_events: number;
}

/** Local days from startDate to endDate (inclusive), each clamped to `now`. */
export function perDayMetrics(
  readings: readonly Reading[],
  startDate: string,
  endDate: string,
  tz: string,
  range: TargetRange,
  now: number,
  hyperThreshold = 250,
): DayMetrics[] {
  const out: DayMetrics[] = [];
  for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
    const w = dayWindow(d, tz);
    if (w.start >= now) break;
    const end = Math.min(w.end, now);
    out.push({
      date: d,
      weekday: localWeekday(w.start, tz),
      start: w.start,
      end,
      metrics: windowMetrics(readings, w.start, end, range),
      hypo_events: findEvents(readings, w.start, end, { type: "hypo", threshold: range.low })
        .length,
      hyper_events: findEvents(readings, w.start, end, {
        type: "hyper",
        threshold: hyperThreshold,
      }).length,
    });
  }
  return out;
}
