/** Reduced glucose series for the LLM: at most `maxPoints` points (ADR-0007). */

import { inWindow, type Reading } from "./glucose";

export interface SeriesPoint {
  ts: number;
  mg_dl: number;
  /** Present only when the point summarizes several readings. */
  min_mg_dl?: number;
  max_mg_dl?: number;
}

export interface ReducedSeries {
  points: SeriesPoint[];
  bucket_minutes: number | null;
  source_readings: number;
}

export const MAX_SERIES_POINTS = 300;

export function reduceSeries(
  all: readonly Reading[],
  start: number,
  end: number,
  maxPoints: number = MAX_SERIES_POINTS,
): ReducedSeries {
  const limit = Math.max(1, Math.min(MAX_SERIES_POINTS, Math.floor(maxPoints)));
  const rs = inWindow(all, start, end);
  if (rs.length <= limit) {
    return {
      points: rs.map((r) => ({ ts: r.ts, mg_dl: r.mgDl })),
      bucket_minutes: null,
      source_readings: rs.length,
    };
  }
  // Fixed time buckets, so gaps in the data stay visible as missing points.
  const bucketMs = Math.ceil((end - start) / limit / 60_000) * 60_000;
  const buckets = new Map<number, Reading[]>();
  for (const r of rs) {
    const k = Math.floor((r.ts - start) / bucketMs);
    const list = buckets.get(k);
    if (list) list.push(r);
    else buckets.set(k, [r]);
  }
  const points: SeriesPoint[] = [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([k, list]) => {
      const values = list.map((r) => r.mgDl);
      const mean = values.reduce((a, v) => a + v, 0) / values.length;
      const point: SeriesPoint = { ts: start + k * bucketMs, mg_dl: Math.round(mean) };
      if (values.length > 1) {
        point.min_mg_dl = Math.min(...values);
        point.max_mg_dl = Math.max(...values);
      }
      return point;
    });
  return { points, bucket_minutes: bucketMs / 60_000, source_readings: rs.length };
}
