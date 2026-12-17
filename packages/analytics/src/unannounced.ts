/**
 * Glucose rises with no meal marker in the pump and no meal annotation
 * ("subidas sin marcador", PLAN Stage 3). Definitions in ADR-0021.
 * Descriptive only: it can be an unannounced meal, a hypo treatment, stress,
 * illness, a site problem or sensor noise; the tool says so.
 */

import { inWindow, READING_INTERVAL_MS, type Reading, type TargetRange } from "./glucose";
import type { InsulinEvent } from "./pump";
import { HOUR_MS, MINUTE_MS } from "./time";

/** Minimum rise from the nadir. */
export const RISE_MIN_MG_DL = 60;
/** The rise must happen within this time from the nadir. */
export const RISE_MAX_DURATION_MS = 2 * HOUR_MS;
/** A meal marker or annotation in [start - 60 min, start + 30 min] explains the rise. */
export const EXPLAINED_BEFORE_MS = 60 * MINUTE_MS;
export const EXPLAINED_AFTER_MS = 30 * MINUTE_MS;
/** A drop of this much from the peak ends the rise. */
const PEAK_DROP_MG_DL = 20;
const MAX_GAP_MS = 3 * READING_INTERVAL_MS;

export interface Rise {
  start: number;
  nadir_mg_dl: number;
  peak_at: number;
  peak_mg_dl: number;
  rise_mg_dl: number;
  minutes_to_peak: number;
  /** Started below the range: likely treated low or rebound. */
  after_low: boolean;
  /** Auto-corrections from the start to 2 h after the peak. */
  auto_corrections: number;
}

/** Every rise >= 60 mg/dL within 2 h that ends above the range. */
export function findRises(
  all: readonly Reading[],
  start: number,
  end: number,
  range: TargetRange,
  insulin: readonly InsulinEvent[] = [],
): Rise[] {
  const rs = inWindow(all, start, end);
  const out: Rise[] = [];
  /** First index of the trailing 2 h (and of the current gap-free stretch). */
  let ws = 0;
  let i = 0;
  while (i < rs.length) {
    const r = rs[i]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    if (i > 0 && r.ts - rs[i - 1]!.ts > MAX_GAP_MS) ws = i; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    while (rs[ws]!.ts < r.ts - RISE_MAX_DURATION_MS) ws++; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    let nadir = rs[ws]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    for (let k = ws + 1; k <= i; k++) if (rs[k]!.mgDl <= nadir.mgDl) nadir = rs[k]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion

    if (r.mgDl - nadir.mgDl < RISE_MIN_MG_DL || r.mgDl <= range.high) {
      i++;
      continue;
    }
    // Follow the rise to its peak.
    let peak = r;
    let j = i + 1;
    for (; j < rs.length; j++) {
      const x = rs[j]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      if (x.ts - rs[j - 1]!.ts > MAX_GAP_MS) break; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      if (x.mgDl > peak.mgDl) peak = x;
      else if (peak.mgDl - x.mgDl >= PEAK_DROP_MG_DL) break;
    }
    const from = nadir.ts;
    out.push({
      start: from,
      nadir_mg_dl: nadir.mgDl,
      peak_at: peak.ts,
      peak_mg_dl: peak.mgDl,
      rise_mg_dl: peak.mgDl - nadir.mgDl,
      minutes_to_peak: Math.round((peak.ts - from) / MINUTE_MS),
      after_low: nadir.mgDl < range.low,
      auto_corrections: insulin.filter(
        (e) => e.kind === "auto_correction" && e.ts >= from && e.ts <= peak.ts + 2 * HOUR_MS,
      ).length,
    });
    i = j;
    ws = Math.min(j, rs.length - 1);
  }
  return out;
}

/** Rises with no meal marker or meal annotation around their start. */
export function unannouncedRises(rises: readonly Rise[], mealTimes: readonly number[]): Rise[] {
  return rises.filter(
    (r) =>
      !mealTimes.some(
        (t) => t >= r.start - EXPLAINED_BEFORE_MS && t <= r.start + EXPLAINED_AFTER_MS,
      ),
  );
}
