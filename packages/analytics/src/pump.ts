/**
 * MiniMed 780G stats, limited to the fields confirmed by spike 0000.
 * Descriptive only: never a dose or settings recommendation (CLAUDE.md #9).
 */

import { inWindow, round } from "./glucose";
import { DAY_MS, MINUTE_MS } from "./time";

export type InsulinKind = "auto_basal" | "auto_correction" | "manual_bolus";

export interface InsulinEvent {
  ts: number;
  kind: InsulinKind;
  units: number;
}

export interface InsulinKindStats {
  units: number;
  count: number;
  /** Share of total delivered insulin in the window. */
  pct_of_total: number | null;
  units_per_day: number;
}

export interface InsulinBreakdown {
  total_units: number;
  total_units_per_day: number;
  days: number;
  by_kind: Record<InsulinKind, InsulinKindStats>;
}

const KINDS: readonly InsulinKind[] = ["auto_basal", "auto_correction", "manual_bolus"];

export function insulinBreakdown(
  all: readonly InsulinEvent[],
  start: number,
  end: number,
): InsulinBreakdown {
  const es = inWindow(all, start, end);
  const days = Math.max((end - start) / DAY_MS, 1 / 24);
  const total = es.reduce((a, e) => a + e.units, 0);
  const byKind = {} as Record<InsulinKind, InsulinKindStats>;
  for (const k of KINDS) {
    const list = es.filter((e) => e.kind === k);
    const units = list.reduce((a, e) => a + e.units, 0);
    byKind[k] = {
      units: round(units, 2),
      count: list.length,
      pct_of_total: total > 0 ? round((units / total) * 100) : null,
      units_per_day: round(units / days, 2),
    };
  }
  return {
    total_units: round(total, 2),
    total_units_per_day: round(total / days, 2),
    days: round(days, 2),
    by_kind: byKind,
  };
}

export interface PumpSnapshot {
  capturedAt: number;
  shieldState: string | null;
}

export interface DeviceEvent {
  ts: number;
  kind: "low_glucose_suspend" | "auto_mode_status" | "calibration";
  suspended: boolean | null;
}

/**
 * Shield states counted as "in SmartGuard". AUTO_BASAL is confirmed by the
 * spike; SAFE_BASAL is SmartGuard's own fallback mode but has not been seen in
 * real data yet (not verified).
 */
export const SMARTGUARD_STATES: readonly string[] = ["AUTO_BASAL", "SAFE_BASAL"];

/** A snapshot stands for at most this long (syncs run every 5-30 min, ADR-0004). */
export const SNAPSHOT_MAX_SPAN_MS = 35 * MINUTE_MS;

export interface SmartGuardStats {
  /** Share of the window covered by state samples. */
  observed_pct: number;
  /** Share of the observed time in SmartGuard; null without samples. */
  smartguard_pct: number | null;
  states: { state: string; pct_of_observed: number }[];
  low_glucose_suspend_count: number;
  auto_mode_status_events: number;
  calibrations: number;
  auto_corrections: number;
}

export function smartGuardStats(
  snapshots: readonly PumpSnapshot[],
  deviceEvents: readonly DeviceEvent[],
  insulin: readonly InsulinEvent[],
  start: number,
  end: number,
): SmartGuardStats {
  const snaps = [...snapshots]
    .filter((s) => s.capturedAt < end)
    .sort((a, b) => a.capturedAt - b.capturedAt);
  const spans = new Map<string, number>();
  let observed = 0;
  snaps.forEach((s, i) => {
    const next = snaps[i + 1]?.capturedAt ?? Infinity;
    const from = Math.max(s.capturedAt, start);
    const to = Math.min(next, s.capturedAt + SNAPSHOT_MAX_SPAN_MS, end);
    if (to <= from) return;
    const state = s.shieldState ?? "UNKNOWN";
    spans.set(state, (spans.get(state) ?? 0) + (to - from));
    observed += to - from;
  });
  const inSmartGuard = [...spans.entries()]
    .filter(([state]) => SMARTGUARD_STATES.includes(state))
    .reduce((a, [, ms]) => a + ms, 0);
  const evs = inWindow(deviceEvents, start, end);
  return {
    observed_pct: round((observed / Math.max(1, end - start)) * 100),
    smartguard_pct: observed > 0 ? round((inSmartGuard / observed) * 100) : null,
    states: [...spans.entries()]
      .map(([state, ms]) => ({ state, pct_of_observed: round((ms / observed) * 100) }))
      .sort((a, b) => b.pct_of_observed - a.pct_of_observed),
    low_glucose_suspend_count: evs.filter(
      (e) => e.kind === "low_glucose_suspend" && e.suspended !== false,
    ).length,
    auto_mode_status_events: evs.filter((e) => e.kind === "auto_mode_status").length,
    calibrations: evs.filter((e) => e.kind === "calibration").length,
    auto_corrections: inWindow(insulin, start, end).filter((e) => e.kind === "auto_correction")
      .length,
  };
}
