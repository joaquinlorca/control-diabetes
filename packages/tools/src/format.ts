/** Shared output builders: metrics with their source, coverage, freshness, notes. */

import {
  MINUTE_MS,
  formatLocal,
  type GlucoseEvent,
  type Reading,
  type WindowMetrics,
} from "@cd/analytics";
import type { MetricSource } from "@cd/schemas";
import type { SyncInfo } from "./data";
import { NOTES } from "./text";

const METRIC_KEYS = [
  "tir_pct",
  "tbr_pct",
  "tbr_severe_pct",
  "tar_pct",
  "tar_severe_pct",
  "mean_mg_dl",
  "sd_mg_dl",
  "cv_pct",
  "gmi_pct",
] as const;

export type MetricKey = (typeof METRIC_KEYS)[number];
export type Metrics = Record<MetricKey, { value: number | null; source: MetricSource }>;

export function calculatedMetrics(w: WindowMetrics): Metrics {
  const out = {} as Metrics;
  for (const k of METRIC_KEYS) out[k] = { value: w[k], source: "calculated" };
  return out;
}

export function coverageOut(w: WindowMetrics) {
  return {
    readings: w.readings,
    expected_readings: w.expected_readings,
    coverage_pct: w.coverage_pct,
    sufficient_data: w.sufficient_data,
  };
}

export function freshnessOut(latest: Reading | null, sync: SyncInfo, now: number, tz: string) {
  return {
    last_reading_at: latest ? formatLocal(latest.ts, tz) : null,
    minutes_since_last_reading: latest
      ? Math.max(0, Math.floor((now - latest.ts) / MINUTE_MS))
      : null,
    last_sync_at: sync.lastSyncedAt === null ? null : formatLocal(sync.lastSyncedAt, tz),
    sync_status: sync.status,
  };
}

export function eventOut(e: GlucoseEvent, tz: string) {
  return {
    type: e.type,
    start: formatLocal(e.start, tz),
    end: formatLocal(e.end, tz),
    duration_min: e.duration_min,
    extreme_mg_dl: e.extreme_mg_dl,
    reached_severe_level: e.reached_severe_level,
    open_ended: e.open_ended,
  };
}

/** Notes every data tool shares: coverage, staleness and sync problems. */
export function baseNotes(opts: {
  metrics?: WindowMetrics;
  latest: Reading | null;
  sync: SyncInfo;
  now: number;
}): string[] {
  const notes: string[] = [];
  // Never synced and nothing stored: the person has not linked CareLink yet.
  const notLinked = opts.sync.status === "pending" && opts.latest === null;
  if (notLinked) notes.push(NOTES.notLinked);
  if (opts.metrics && !notLinked) {
    if (opts.metrics.readings === 0) notes.push(NOTES.noData, NOTES.limitedHistory);
    else if (!opts.metrics.sufficient_data)
      notes.push(NOTES.lowCoverage(opts.metrics.coverage_pct));
  }
  if (opts.latest) {
    const minutes = Math.floor((opts.now - opts.latest.ts) / MINUTE_MS);
    if (minutes > 30) notes.push(NOTES.staleData(minutes));
  }
  if (opts.sync.status === "revoked") notes.push(NOTES.carelinkDisconnected);
  if (opts.sync.status === "needs_relogin") notes.push(NOTES.needsRelogin);
  if (opts.sync.status === "error") notes.push(NOTES.syncError);
  return notes;
}
