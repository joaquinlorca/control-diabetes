/**
 * Multi-day glucose metrics (ADR-0015: only what CareLink does not give us).
 * Percentages are share of sensor readings, as in the international consensus
 * on time in range (Battelino et al., 2019/2023). Deterministic and pure.
 */

import { MINUTE_MS } from "./time";

export interface Reading {
  /** epoch ms, UTC */
  ts: number;
  mgDl: number;
}

export interface TargetRange {
  low: number;
  high: number;
}

/** Fixed consensus thresholds for the "severe" bands. */
export const SEVERE_LOW = 54;
export const SEVERE_HIGH = 250;
/** 780G sensor cadence. */
export const READING_INTERVAL_MS = 5 * MINUTE_MS;
/** Consensus: at least 70 % of possible readings for a reliable summary. */
export const MIN_COVERAGE_PCT = 70;

export interface WindowMetrics {
  readings: number;
  expected_readings: number;
  coverage_pct: number;
  sufficient_data: boolean;
  mean_mg_dl: number | null;
  sd_mg_dl: number | null;
  cv_pct: number | null;
  gmi_pct: number | null;
  tir_pct: number | null;
  tbr_pct: number | null;
  tbr_severe_pct: number | null;
  tar_pct: number | null;
  tar_severe_pct: number | null;
  min_mg_dl: number | null;
  max_mg_dl: number | null;
}

export function round(value: number, decimals = 1): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/** Readings inside [start, end), sorted by time. */
export function inWindow<T extends { ts: number }>(
  items: readonly T[],
  start: number,
  end: number,
): T[] {
  return items.filter((r) => r.ts >= start && r.ts < end).sort((a, b) => a.ts - b.ts);
}

/** Glucose Management Indicator (Bergenstal 2018): 3.31 + 0.02392 x mean mg/dL. */
export function gmi(meanMgDl: number): number {
  return 3.31 + 0.02392 * meanMgDl;
}

export function windowMetrics(
  all: readonly Reading[],
  start: number,
  end: number,
  range: TargetRange,
): WindowMetrics {
  const rs = inWindow(all, start, end);
  const n = rs.length;
  const expected = Math.max(0, Math.floor((end - start) / READING_INTERVAL_MS));
  const coverage = expected === 0 ? 0 : Math.min(100, (n / expected) * 100);
  const base = {
    readings: n,
    expected_readings: expected,
    coverage_pct: round(coverage),
    sufficient_data: coverage >= MIN_COVERAGE_PCT,
  };
  if (n === 0) {
    return {
      ...base,
      mean_mg_dl: null,
      sd_mg_dl: null,
      cv_pct: null,
      gmi_pct: null,
      tir_pct: null,
      tbr_pct: null,
      tbr_severe_pct: null,
      tar_pct: null,
      tar_severe_pct: null,
      min_mg_dl: null,
      max_mg_dl: null,
    };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let low = 0;
  let severeLow = 0;
  let high = 0;
  let severeHigh = 0;
  for (const r of rs) {
    sum += r.mgDl;
    min = Math.min(min, r.mgDl);
    max = Math.max(max, r.mgDl);
    if (r.mgDl < range.low) low++;
    if (r.mgDl < SEVERE_LOW) severeLow++;
    if (r.mgDl > range.high) high++;
    if (r.mgDl > SEVERE_HIGH) severeHigh++;
  }
  const mean = sum / n;
  // Population SD: the readings are the whole window, not a sample of it.
  const variance = rs.reduce((acc, r) => acc + (r.mgDl - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  const pct = (k: number) => round((k / n) * 100);
  return {
    ...base,
    mean_mg_dl: Math.round(mean),
    sd_mg_dl: round(sd),
    cv_pct: round((sd / mean) * 100),
    gmi_pct: round(gmi(mean)),
    tir_pct: pct(n - low - high),
    tbr_pct: pct(low),
    tbr_severe_pct: pct(severeLow),
    tar_pct: pct(high),
    tar_severe_pct: pct(severeHigh),
    min_mg_dl: min,
    max_mg_dl: max,
  };
}
