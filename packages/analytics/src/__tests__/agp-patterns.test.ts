import { describe, expect, it } from "vitest";
import { agp, percentile } from "../agp";
import type { Reading } from "../glucose";
import {
  breakfastPeaks,
  findPatterns,
  jumps,
  nocturnalHypos,
  tagEffects,
  weekdayVsWeekend,
  type PatternInput,
} from "../patterns";
import { DAY_MS, HOUR_MS } from "../time";
import { findRises, unannouncedRises } from "../unannounced";
import { T0, curve, flat } from "./synthetic";

const MIN = 60_000;
const TZ = "America/Santiago";
const RANGE = { low: 70, high: 180 };

describe("percentile and AGP", () => {
  it("interpolates linearly between ranks", () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([10, 20], 25)).toBe(12.5);
    expect(percentile([], 50)).toBeNull();
  });

  it("bins by local time of day across days", () => {
    // 3 days: 100 mg/dL all day except 200 between 08:00 and 08:30 local.
    const rs: Reading[] = [];
    for (let t = T0; t < T0 + 3 * DAY_MS; t += 5 * MIN) {
      const localHour = ((t - T0) % DAY_MS) / HOUR_MS;
      rs.push({ ts: t, mgDl: localHour >= 8 && localHour < 8.5 ? 200 : 100 });
    }
    const a = agp(rs, T0, T0 + 3 * DAY_MS, TZ, 30);
    expect(a.bins).toHaveLength(48);
    expect(a.days_with_data).toBe(3);
    expect(a.bins[16]).toMatchObject({ time: "08:00", n: 18, p50: 200 });
    expect(a.bins[0]).toMatchObject({ time: "00:00", p5: 100, p95: 100 });
  });
});

describe("rises without a meal marker", () => {
  const start = T0 + 14 * HOUR_MS;
  const rise = curve(start, [
    [0, 110],
    [60, 115],
    [120, 210],
    [150, 220],
    [240, 150],
  ]);

  it("finds a >= 60 mg/dL rise that ends above range", () => {
    const rs = findRises(rise, T0, T0 + DAY_MS, RANGE, [
      { ts: start + 130 * MIN, kind: "auto_correction", units: 1 },
    ]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ nadir_mg_dl: 110, peak_mg_dl: 220, after_low: false });
    expect(rs[0]!.auto_corrections).toBe(1); // eslint-disable-line @typescript-eslint/no-non-null-assertion
  });

  it("a meal marker or annotation near the start explains it", () => {
    const rs = findRises(rise, T0, T0 + DAY_MS, RANGE);
    expect(unannouncedRises(rs, [])).toHaveLength(1);
    expect(unannouncedRises(rs, [rs[0]!.start + 20 * MIN])).toHaveLength(0); // eslint-disable-line @typescript-eslint/no-non-null-assertion
    expect(unannouncedRises(rs, [rs[0]!.start + 3 * HOUR_MS])).toHaveLength(1); // eslint-disable-line @typescript-eslint/no-non-null-assertion
  });

  it("ignores small rises and flags rebounds from a low", () => {
    expect(findRises(flat(start, 50, 150), T0, T0 + DAY_MS, RANGE)).toHaveLength(0);
    const rebound = curve(start, [
      [0, 60],
      [20, 58],
      [80, 190],
      [120, 200],
    ]);
    expect(findRises(rebound, T0, T0 + DAY_MS, RANGE)[0]?.after_low).toBe(true);
  });
});

function base(readings: Reading[], days: number, extra: Partial<PatternInput> = {}): PatternInput {
  return {
    readings,
    start: T0,
    end: T0 + days * DAY_MS,
    tz: TZ,
    range: RANGE,
    meals: [],
    insulin: [],
    tags: [],
    status: [],
    ...extra,
  };
}

/** `days` days at 130 mg/dL, with an optional hook per reading. */
function days(n: number, f?: (t: number, dayIndex: number) => number | null): Reading[] {
  const rs: Reading[] = [];
  for (let t = T0; t < T0 + n * DAY_MS; t += 5 * MIN) {
    const v = f ? f(t, Math.floor((t - T0) / DAY_MS)) : null;
    rs.push({ ts: t, mgDl: v ?? 130 });
  }
  return rs;
}

describe("patterns need n >= 5 (ADR-0021)", () => {
  it("nocturnal hypos: insufficient with 4 nights, pattern with 3 of 6", () => {
    const hypoAt3 = (t: number, d: number) => {
      const h = ((t - T0) % DAY_MS) / HOUR_MS;
      return d % 2 === 0 && h >= 3 && h < 3.5 ? 60 : null;
    };
    expect(nocturnalHypos(base(days(4, hypoAt3), 4)).status).toBe("insufficient_data");
    const p = nocturnalHypos(base(days(6, hypoAt3), 6));
    expect(p).toMatchObject({ status: "pattern", n: 6 });
    expect(p.details).toMatchObject({ nights_with_hypo: 3, median_time: "03:00" });
    expect(nocturnalHypos(base(days(6), 6)).status).toBe("no_pattern");
  });

  it("breakfast peaks from pump meal markers", () => {
    const peak = (t: number) => {
      const m = (((t - T0) % DAY_MS) / MIN) | 0;
      return m >= 8 * 60 && m < 9 * 60 ? 220 : null;
    };
    const meals = Array.from({ length: 6 }, (_, d) => ({
      ts: T0 + d * DAY_MS + 7.5 * HOUR_MS,
      carbsG: 40,
    }));
    const p = breakfastPeaks(base(days(6, peak), 6, { meals }));
    expect(p).toMatchObject({ status: "pattern", n: 6 });
    expect(p.details.median_peak_mg_dl).toBe(220);
  });

  it("weekday vs weekend needs 5 days of each", () => {
    expect(weekdayVsWeekend(base(days(7), 7)).status).toBe("insufficient_data");
    const p = weekdayVsWeekend(base(days(21), 21));
    expect(p.status).toBe("no_pattern");
    expect(p.details.weekend_days).toBe(6);
  });

  it("detects sensor and reservoir changes from counter jumps", () => {
    const samples = [
      { capturedAt: 1, sensorRemainingMin: 100, reservoirUnits: 30 },
      { capturedAt: 2, sensorRemainingMin: 10000, reservoirUnits: 29 },
      { capturedAt: 3, sensorRemainingMin: 9990, reservoirUnits: 180 },
    ];
    expect(jumps(samples, (s) => s.sensorRemainingMin, 720)).toEqual([2]);
    expect(jumps(samples, (s) => s.reservoirUnits, 20)).toEqual([3]);
  });

  it("tag effects compare tagged windows with the rest", () => {
    const tags = Array.from({ length: 5 }, (_, d) => ({
      kind: "exercise",
      start: T0 + d * 2 * DAY_MS + 18 * HOUR_MS,
      end: T0 + d * 2 * DAY_MS + 19 * HOUR_MS,
    }));
    const low = (t: number) =>
      tags.some((g) => t >= g.start && t < g.end + 2 * HOUR_MS) ? 65 : null;
    const [p] = tagEffects(base(days(10, low), 10, { tags }));
    expect(p).toMatchObject({ key: "tag_effect:exercise", status: "pattern", n: 5 });
    expect(Number(p!.details.diff_tbr_points)).toBeGreaterThan(2); // eslint-disable-line @typescript-eslint/no-non-null-assertion
  });

  it("findPatterns always returns the core patterns", () => {
    expect(findPatterns(base(days(2), 2)).map((p) => p.key)).toEqual([
      "nocturnal_hypos",
      "breakfast_peaks",
      "weekday_vs_weekend",
      "sensor_day",
      "set_change",
    ]);
  });
});
