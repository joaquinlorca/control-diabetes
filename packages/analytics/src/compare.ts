/** Period comparison: what changed between a baseline (a) and a period (b). */

import { round, type WindowMetrics } from "./glucose";

export const COMPARED_METRICS = [
  "tir_pct",
  "tbr_pct",
  "tbr_severe_pct",
  "tar_pct",
  "tar_severe_pct",
  "mean_mg_dl",
  "gmi_pct",
  "cv_pct",
  "coverage_pct",
] as const;

export type ComparedMetric = (typeof COMPARED_METRICS)[number];

export interface MetricChange {
  a: number | null;
  b: number | null;
  /** b - a; null when either side has no data. */
  delta: number | null;
}

export function comparePeriods(
  a: WindowMetrics,
  b: WindowMetrics,
): Record<ComparedMetric, MetricChange> {
  const out = {} as Record<ComparedMetric, MetricChange>;
  for (const k of COMPARED_METRICS) {
    const va = a[k];
    const vb = b[k];
    out[k] = { a: va, b: vb, delta: va === null || vb === null ? null : round(vb - va) };
  }
  return out;
}
