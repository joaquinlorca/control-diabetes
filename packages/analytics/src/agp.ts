/**
 * Ambulatory Glucose Profile: glucose percentiles (5, 25, 50, 75, 95) by local
 * time of day, as in the international consensus AGP report (Battelino et al.,
 * Diabetes Care 2019). Percentiles use linear interpolation between ranks.
 * ⚠️ Not yet validated against CareLink's own AGP (PLAN, Stage 3 acceptance).
 */

import { inWindow, type Reading } from "./glucose";
import { HOUR_MS, MINUTE_MS, tzOffsetMinutes } from "./time";

export const AGP_PERCENTILES = [5, 25, 50, 75, 95] as const;

/** Percentile with linear interpolation (Hyndman & Fan type 7) on sorted values. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const h = (sorted.length - 1) * (p / 100);
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  const a = sorted[lo]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
  const b = sorted[hi]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
  return a + (b - a) * (h - lo);
}

/**
 * Fast local clock for many instants: minute of the day and a local day index
 * (days since the epoch in local time), caching the zone offset per hour.
 */
export function localClock(tz: string): (ms: number) => { minute: number; day: number } {
  const cache = new Map<number, number>();
  return (ms) => {
    const hourKey = Math.floor(ms / HOUR_MS);
    let off = cache.get(hourKey);
    if (off === undefined) {
      off = tzOffsetMinutes(ms, tz);
      cache.set(hourKey, off);
    }
    const localMin = Math.floor((ms + off * MINUTE_MS) / MINUTE_MS);
    return { minute: ((localMin % 1440) + 1440) % 1440, day: Math.floor(localMin / 1440) };
  };
}

export interface AgpBin {
  /** Start of the bin, local "HH:MM". */
  time: string;
  n: number;
  p5: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p95: number | null;
}

export interface Agp {
  bin_minutes: number;
  bins: AgpBin[];
  /** Distinct local days with at least one reading. */
  days_with_data: number;
  readings: number;
}

export function agp(
  all: readonly Reading[],
  start: number,
  end: number,
  tz: string,
  binMinutes = 30,
): Agp {
  const rs = inWindow(all, start, end);
  const clock = localClock(tz);
  const nBins = Math.round(1440 / binMinutes);
  const values: number[][] = Array.from({ length: nBins }, () => []);
  const days = new Set<number>();
  for (const r of rs) {
    const { minute, day } = clock(r.ts);
    values[Math.min(nBins - 1, Math.floor(minute / binMinutes))]!.push(r.mgDl); // eslint-disable-line @typescript-eslint/no-non-null-assertion
    days.add(day);
  }
  const bins = values.map((vs, i): AgpBin => {
    const sorted = [...vs].sort((a, b) => a - b);
    const q = (p: number) => {
      const v = percentile(sorted, p);
      return v === null ? null : Math.round(v);
    };
    const minute = i * binMinutes;
    return {
      time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
      n: vs.length,
      p5: q(5),
      p25: q(25),
      p50: q(50),
      p75: q(75),
      p95: q(95),
    };
  });
  return { bin_minutes: binMinutes, bins, days_with_data: days.size, readings: rs.length };
}
