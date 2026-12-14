import { describe, expect, it } from "vitest";
import { gmi, windowMetrics } from "../glucose";
import { DAY_MS } from "../time";
import { FIVE_MIN, T0, flat, series } from "./synthetic";

const RANGE = { low: 70, high: 180 };

describe("windowMetrics", () => {
  it("returns nulls without data instead of inventing numbers", () => {
    const m = windowMetrics([], T0, T0 + DAY_MS, RANGE);
    expect(m.readings).toBe(0);
    expect(m.expected_readings).toBe(288);
    expect(m.coverage_pct).toBe(0);
    expect(m.sufficient_data).toBe(false);
    expect(m.tir_pct).toBeNull();
    expect(m.mean_mg_dl).toBeNull();
    expect(m.gmi_pct).toBeNull();
  });

  it("splits readings into consensus bands with inclusive target bounds", () => {
    // 10 readings: 50, 60, 70, 100, 150, 180, 200, 260, 120, 110
    const rs = series(T0, [50, 60, 70, 100, 150, 180, 200, 260, 120, 110]);
    const m = windowMetrics(rs, T0, T0 + 10 * FIVE_MIN, RANGE);
    expect(m.readings).toBe(10);
    expect(m.coverage_pct).toBe(100);
    expect(m.tbr_pct).toBe(20); // 50, 60
    expect(m.tbr_severe_pct).toBe(10); // 50
    expect(m.tir_pct).toBe(60); // 70, 100, 150, 180, 120, 110
    expect(m.tar_pct).toBe(20); // 200, 260
    expect(m.tar_severe_pct).toBe(10); // 260
    expect(m.min_mg_dl).toBe(50);
    expect(m.max_mg_dl).toBe(260);
    expect(m.mean_mg_dl).toBe(130);
  });

  it("computes GMI and CV (population SD)", () => {
    const rs = series(T0, [100, 200]);
    const m = windowMetrics(rs, T0, T0 + 2 * FIVE_MIN, RANGE);
    expect(m.mean_mg_dl).toBe(150);
    expect(m.sd_mg_dl).toBe(50);
    expect(m.cv_pct).toBe(33.3);
    expect(m.gmi_pct).toBe(6.9); // 3.31 + 0.02392 * 150 = 6.898
    expect(gmi(154)).toBeCloseTo(6.99, 2);
  });

  it("respects the user's target range", () => {
    const rs = series(T0, [75, 85, 95, 145]);
    const m = windowMetrics(rs, T0, T0 + 4 * FIVE_MIN, { low: 80, high: 140 });
    expect(m.tbr_pct).toBe(25);
    expect(m.tar_pct).toBe(25);
    expect(m.tir_pct).toBe(50);
  });

  it("reports partial coverage and ignores readings outside the window", () => {
    const rs = [...flat(T0 - DAY_MS, 10, 300), ...flat(T0, 144, 120)];
    const m = windowMetrics(rs, T0, T0 + DAY_MS, RANGE);
    expect(m.readings).toBe(144);
    expect(m.coverage_pct).toBe(50);
    expect(m.sufficient_data).toBe(false);
    expect(m.tir_pct).toBe(100);
  });
});
