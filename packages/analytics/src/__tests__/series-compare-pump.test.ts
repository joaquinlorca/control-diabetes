import { describe, expect, it } from "vitest";
import { comparePeriods } from "../compare";
import { windowMetrics } from "../glucose";
import { insulinBreakdown, smartGuardStats, type InsulinEvent } from "../pump";
import { reduceSeries } from "../series";
import { DAY_MS, MINUTE_MS } from "../time";
import { T0, flat, series } from "./synthetic";

describe("reduceSeries", () => {
  it("returns raw points when they fit", () => {
    const r = reduceSeries(series(T0, [100, 110]), T0, T0 + DAY_MS, 300);
    expect(r.points).toEqual([
      { ts: T0, mg_dl: 100 },
      { ts: T0 + 5 * MINUTE_MS, mg_dl: 110 },
    ]);
    expect(r.bucket_minutes).toBeNull();
  });

  it("never returns more than 300 points and keeps min/max per bucket", () => {
    const rs = series(
      T0,
      Array.from({ length: 288 * 14 }, (_, i) => 100 + (i % 3) * 10),
    );
    const r = reduceSeries(rs, T0, T0 + 14 * DAY_MS, 1000);
    expect(r.points.length).toBeLessThanOrEqual(300);
    expect(r.source_readings).toBe(288 * 14);
    expect(r.points[0]).toMatchObject({ min_mg_dl: 100, max_mg_dl: 120 });
    expect(r.bucket_minutes).toBe(68);
  });
});

describe("comparePeriods", () => {
  it("reports b - a and null when a side has no data", () => {
    const a = windowMetrics(flat(T0, 288, 150), T0, T0 + DAY_MS, { low: 70, high: 180 });
    const b = windowMetrics(flat(T0 + DAY_MS, 288, 200), T0 + DAY_MS, T0 + 2 * DAY_MS, {
      low: 70,
      high: 180,
    });
    const c = comparePeriods(a, b);
    expect(c.tir_pct).toEqual({ a: 100, b: 0, delta: -100 });
    expect(c.mean_mg_dl.delta).toBe(50);
    const empty = windowMetrics([], T0, T0 + DAY_MS, { low: 70, high: 180 });
    expect(comparePeriods(empty, b).tir_pct.delta).toBeNull();
  });
});

describe("insulinBreakdown", () => {
  it("splits delivered insulin by kind (synthetic units)", () => {
    const es: InsulinEvent[] = [
      { ts: T0 + 1, kind: "auto_basal", units: 0.5 },
      { ts: T0 + 2, kind: "auto_basal", units: 0.5 },
      { ts: T0 + 3, kind: "auto_correction", units: 1 },
      { ts: T0 + 4, kind: "manual_bolus", units: 2 },
      { ts: T0 + DAY_MS + 1, kind: "manual_bolus", units: 99 }, // outside
    ];
    const b = insulinBreakdown(es, T0, T0 + DAY_MS);
    expect(b.total_units).toBe(4);
    expect(b.by_kind.auto_basal).toEqual({
      units: 1,
      count: 2,
      pct_of_total: 25,
      units_per_day: 1,
    });
    expect(b.by_kind.manual_bolus.pct_of_total).toBe(50);
    expect(insulinBreakdown([], T0, T0 + DAY_MS).by_kind.auto_basal.pct_of_total).toBeNull();
  });
});

describe("smartGuardStats", () => {
  it("time-weights shield-state samples and caps each sample at 35 min", () => {
    const w = [T0, T0 + 2 * 60 * MINUTE_MS] as const; // 2 h
    const snaps = [
      { capturedAt: T0 - 10 * MINUTE_MS, shieldState: "AUTO_BASAL" }, // carries 25 min into the window
      { capturedAt: T0 + 30 * MINUTE_MS, shieldState: "AUTO_BASAL" }, // 30 min
      { capturedAt: T0 + 60 * MINUTE_MS, shieldState: "FEATURE_OFF" }, // 35 min (cap)
    ];
    const s = smartGuardStats(snaps, [], [], ...w);
    expect(s.observed_pct).toBe(75); // 90 of 120 min
    expect(s.smartguard_pct).toBe(61.1); // 55 / 90
    expect(s.states[0]).toEqual({ state: "AUTO_BASAL", pct_of_observed: 61.1 });
  });

  it("returns null without samples and counts device events", () => {
    const s = smartGuardStats(
      [],
      [
        { ts: T0 + 1, kind: "low_glucose_suspend", suspended: true },
        { ts: T0 + 2, kind: "auto_mode_status", suspended: null },
        { ts: T0 + 3, kind: "calibration", suspended: null },
      ],
      [{ ts: T0 + 4, kind: "auto_correction", units: 0.3 }],
      T0,
      T0 + DAY_MS,
    );
    expect(s.smartguard_pct).toBeNull();
    expect(s.low_glucose_suspend_count).toBe(1);
    expect(s.auto_mode_status_events).toBe(1);
    expect(s.calibrations).toBe(1);
    expect(s.auto_corrections).toBe(1);
  });
});
