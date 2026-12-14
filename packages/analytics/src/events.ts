/**
 * Hypo- and hyperglycemia episodes, following the consensus criteria
 * (Battelino et al., Diabetes Care 2023): an episode needs >= 15 min beyond
 * the threshold and ends after >= 15 min back on the other side. Descriptive
 * only: this is not an alert system (ADR-0014).
 */

import { inWindow, READING_INTERVAL_MS, SEVERE_HIGH, SEVERE_LOW, type Reading } from "./glucose";
import { MINUTE_MS } from "./time";

export type EventType = "hypo" | "hyper";

export interface EventOptions {
  type: EventType;
  /** hypo: below this value; hyper: above it. */
  threshold: number;
  /** Minimum episode length, minutes. Default 15. */
  minDurationMin?: number;
}

export interface GlucoseEvent {
  type: EventType;
  start: number;
  end: number;
  duration_min: number;
  /** Nadir for hypo, peak for hyper. */
  extreme_mg_dl: number;
  /** Hypo: nadir < 54. Hyper: peak > 250. */
  reached_severe_level: boolean;
  /** Still ongoing at the end of the window (or of the data). */
  open_ended: boolean;
}

/** Two readings further apart than this break a run (one missed reading is tolerated). */
const MAX_GAP_MS = 2 * READING_INTERVAL_MS;
/** Recovery shorter than this merges two runs into one episode. */
const MIN_RECOVERY_MS = 15 * MINUTE_MS;

interface Run {
  first: number;
  last: number;
  extreme: number;
}

export function findEvents(
  all: readonly Reading[],
  start: number,
  end: number,
  opts: EventOptions,
): GlucoseEvent[] {
  const rs = inWindow(all, start, end);
  const beyond = (v: number) => (opts.type === "hypo" ? v < opts.threshold : v > opts.threshold);
  const more = (a: number, b: number) => (opts.type === "hypo" ? Math.min(a, b) : Math.max(a, b));

  const runs: Run[] = [];
  let current: Run | null = null;
  let prevTs: number | null = null;
  for (const r of rs) {
    const gap = prevTs === null ? 0 : r.ts - prevTs;
    if (current && (gap > MAX_GAP_MS || !beyond(r.mgDl))) {
      runs.push(current);
      current = null;
    }
    if (beyond(r.mgDl)) {
      if (current) {
        current.last = r.ts;
        current.extreme = more(current.extreme, r.mgDl);
      } else {
        current = { first: r.ts, last: r.ts, extreme: r.mgDl };
      }
    }
    prevTs = r.ts;
  }
  if (current) runs.push(current);

  // Merge runs separated by a short recovery (< 15 min back across the threshold).
  const merged: Run[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (prev && run.first - prev.last - READING_INTERVAL_MS < MIN_RECOVERY_MS) {
      merged[merged.length - 1] = {
        first: prev.first,
        last: run.last,
        extreme: more(prev.extreme, run.extreme),
      };
    } else {
      merged.push(run);
    }
  }

  const minMs = (opts.minDurationMin ?? 15) * MINUTE_MS;
  const lastTs = rs[rs.length - 1]?.ts;
  return merged
    .map((run): GlucoseEvent => {
      // Each reading stands for the 5 minutes that follow it.
      const durationMs = run.last - run.first + READING_INTERVAL_MS;
      return {
        type: opts.type,
        start: run.first,
        end: run.last + READING_INTERVAL_MS,
        duration_min: Math.round(durationMs / MINUTE_MS),
        extreme_mg_dl: run.extreme,
        reached_severe_level:
          opts.type === "hypo" ? run.extreme < SEVERE_LOW : run.extreme > SEVERE_HIGH,
        open_ended: run.last === lastTs,
      };
    })
    .filter((e) => e.duration_min * MINUTE_MS >= minMs);
}

export interface EventSummary {
  count: number;
  total_minutes: number;
  severe_count: number;
  longest_min: number | null;
}

export function summarizeEvents(events: readonly GlucoseEvent[]): EventSummary {
  return {
    count: events.length,
    total_minutes: events.reduce((a, e) => a + e.duration_min, 0),
    severe_count: events.filter((e) => e.reached_severe_level).length,
    longest_min: events.length ? Math.max(...events.map((e) => e.duration_min)) : null,
  };
}
