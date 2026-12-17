import { describe, expect, it } from "vitest";
import type { Reading } from "../glucose";
import {
  MAX_HIGHLIGHTS,
  highlightCandidates,
  lastNight,
  logisticsCandidates,
  nightCandidate,
  patternCandidates,
  progressCandidates,
  selectHighlights,
  setChangeCandidate,
  type HighlightCandidate,
  type HighlightInput,
} from "../highlights";
import { DAY_MS, HOUR_MS } from "../time";
import { T0, flat } from "./synthetic";

const MIN = 60_000;
const TZ = "America/Santiago";
const RANGE = { low: 70, high: 180 };
/** 2026-12-01 08:00 in Santiago (-03), a Tuesday. */
const NOW = T0 + 8 * HOUR_MS;

/** Flat 120 mg/dL from `days` days ago until now (synthetic). */
function steady(days = 34, end = NOW): Reading[] {
  const start = end - days * DAY_MS;
  return flat(start, Math.floor((end - start) / (5 * MIN)), 120);
}

/** Replaces readings in [start, end) with a constant value. */
function setRange(rs: Reading[], start: number, end: number, mgDl: number): Reading[] {
  return rs.map((r) => (r.ts >= start && r.ts < end ? { ...r, mgDl } : r));
}

function input(over: Partial<HighlightInput> = {}): HighlightInput {
  return {
    now: NOW,
    tz: TZ,
    range: RANGE,
    readings: steady(),
    meals: [],
    insulin: [],
    tags: [],
    status: [],
    snapshots: [],
    deviceEvents: [],
    device: null,
    syncStatus: "ok",
    ...over,
  };
}

describe("lastNight", () => {
  it("is today's 00:00-07:00 once it ended, else yesterday's", () => {
    expect(lastNight(NOW, TZ)).toEqual({ date: "2026-12-01", start: T0, end: T0 + 7 * HOUR_MS });
    expect(lastNight(T0 + 5 * HOUR_MS, TZ).date).toBe("2026-11-30");
  });
});

describe("night summary", () => {
  it("describes the night with its hypo, the longest high and SmartGuard", () => {
    let rs = steady();
    rs = setRange(rs, T0 + HOUR_MS, T0 + 2 * HOUR_MS, 220);
    rs = setRange(rs, T0 + 3 * HOUR_MS, T0 + 3 * HOUR_MS + 20 * MIN, 60);
    const c = nightCandidate(
      input({
        readings: rs,
        snapshots: [{ capturedAt: T0 - 10 * MIN, shieldState: "AUTO_BASAL" }],
      }),
    );
    expect(c).toMatchObject({ key: "night:2026-12-01", category: "night_summary", rank: 15 });
    expect(c.facts).toMatchObject({
      hypo_events: 1,
      lowest_mg_dl: 60,
      high_start: T0 + HOUR_MS,
      high_max_mg_dl: 220,
      max_mg_dl: 220,
      sufficient_data: true,
      gap_minutes: null,
    });
    expect(c.facts.smartguard_pct).toBe(100);
  });

  it("reports a hole of at least an hour inside the night", () => {
    const rs = steady().filter((r) => !(r.ts >= T0 + 2 * HOUR_MS && r.ts < T0 + 3.5 * HOUR_MS));
    const c = nightCandidate(input({ readings: rs }));
    expect(c.rank).toBe(20);
    expect(c.facts.gap_minutes).toBe(95);
    expect(c.facts.gap_start).toBe(T0 + 2 * HOUR_MS - 5 * MIN);
  });

  it("a night without readings still yields a summary with zero readings", () => {
    const rs = steady().filter((r) => !(r.ts >= T0 && r.ts < T0 + 7 * HOUR_MS));
    const c = nightCandidate(input({ readings: rs }));
    expect(c.facts).toMatchObject({ readings: 0, mean_mg_dl: null, gap_minutes: null });
  });
});

describe("logistics", () => {
  it("no new data for an hour or more", () => {
    const rs = steady(34, NOW - 2 * HOUR_MS);
    const [gap] = logisticsCandidates(input({ readings: rs }));
    expect(gap).toMatchObject({ kind: "data_gap", category: "logistics", rank: 10 });
    expect(gap?.facts.minutes_since_last_reading).toBe(125);
    expect(logisticsCandidates(input())).toEqual([]);
  });

  it("sync problems, sensor ending, reservoir and battery from fresh device data", () => {
    const out = logisticsCandidates(
      input({
        syncStatus: "needs_relogin",
        device: {
          capturedAt: NOW - 10 * MIN,
          sensorRemainingMin: 600,
          reservoirUnits: 18,
          pumpBatteryPct: 20,
        },
      }),
    );
    expect(out.map((c) => c.kind)).toEqual([
      "sync_problem",
      "sensor_ending",
      "reservoir_low",
      "pump_battery_low",
    ]);
    expect(out[0]).toMatchObject({ key: "sync:needs_relogin", repeatAfterDays: 1 });
    expect(out[1]?.facts.remaining_hours).toBe(10);
  });

  it("ignores stale device data and healthy values", () => {
    const stale = {
      capturedAt: NOW - 5 * HOUR_MS,
      sensorRemainingMin: 60,
      reservoirUnits: 5,
      pumpBatteryPct: 5,
    };
    expect(logisticsCandidates(input({ device: stale }))).toEqual([]);
    const ok = {
      capturedAt: NOW,
      sensorRemainingMin: 4000,
      reservoirUnits: 150,
      pumpBatteryPct: 80,
    };
    expect(logisticsCandidates(input({ device: ok }))).toEqual([]);
  });

  it("the sensor key follows the inferred sensor change, so it is told once per sensor", () => {
    const status = [
      { capturedAt: NOW - 3 * DAY_MS, sensorRemainingMin: 100, reservoirUnits: null },
      { capturedAt: NOW - 3 * DAY_MS + HOUR_MS, sensorRemainingMin: 10000, reservoirUnits: null },
    ];
    const device = {
      capturedAt: NOW,
      sensorRemainingMin: 300,
      reservoirUnits: null,
      pumpBatteryPct: null,
    };
    const [c] = logisticsCandidates(input({ device, status }));
    expect(c?.key).toBe(`sensor_ending:${NOW - 3 * DAY_MS + HOUR_MS}`);
  });
});

describe("infusion set change (ADR-0024)", () => {
  /** Reservoir samples every hour; refilled (jump up) at `refillAt`. */
  function reservoir(refillAt: number) {
    const out = [];
    for (let t = NOW - 6 * DAY_MS; t <= NOW; t += HOUR_MS)
      out.push({
        capturedAt: t,
        sensorRemainingMin: null,
        reservoirUnits: t < refillAt ? 40 : 200,
      });
    return out;
  }
  const refill = NOW - 3 * DAY_MS + 6 * HOUR_MS; // due 6 h from now with a 3-day interval

  it("from 12 h before the change is due, keyed by the inferred change", () => {
    const c = setChangeCandidate(input({ status: reservoir(refill), setChangeDays: 3 }));
    expect(c).toMatchObject({ key: `set_change_due:${refill}`, category: "logistics" });
    expect(c?.facts).toMatchObject({
      last_change_at: refill,
      due_at: refill + 3 * DAY_MS,
      interval_days: 3,
      overdue: false,
    });
  });

  it("overdue is still told within 2 days, then it stops", () => {
    const late = setChangeCandidate(
      input({ status: reservoir(NOW - 4 * DAY_MS), setChangeDays: 3 }),
    );
    expect(late?.facts.overdue).toBe(true);
    const tooLate = setChangeCandidate(
      input({ status: reservoir(NOW - 5.5 * DAY_MS), setChangeDays: 3 }),
    );
    expect(tooLate).toBeNull();
  });

  it("nothing without the interval, without a detected change, or too early", () => {
    expect(setChangeCandidate(input({ status: reservoir(refill) }))).toBeNull();
    expect(setChangeCandidate(input({ setChangeDays: 3 }))).toBeNull();
    expect(
      setChangeCandidate(input({ status: reservoir(NOW - DAY_MS), setChangeDays: 3 })),
    ).toBeNull();
  });
});

describe("patterns", () => {
  it("only status=pattern, n >= 5, repeated at most monthly", () => {
    let rs = steady();
    for (let d = 0; d < 34; d++) {
      const s = T0 - d * DAY_MS + 3 * HOUR_MS;
      rs = setRange(rs, s, s + 20 * MIN, 60);
    }
    const out = patternCandidates(input({ readings: rs }));
    expect(out.map((c) => c.key)).toEqual(["pattern:nocturnal_hypos"]);
    expect(out[0]).toMatchObject({ category: "new_pattern", repeatAfterDays: 28 });
    expect(Number(out[0]?.facts.n)).toBeGreaterThanOrEqual(5);
    expect(patternCandidates(input())).toEqual([]);
  });
});

describe("progress", () => {
  it("TIR streak and hypo-free nights by milestone", () => {
    const out = progressCandidates(input());
    const byKind = Object.fromEntries(out.map((c) => [c.kind, c]));
    expect(byKind.tir_streak?.facts).toMatchObject({ milestone: 30 });
    expect(byKind.hypo_free_nights?.facts).toMatchObject({ milestone: 30 });
    expect(byKind.week_improved).toBeUndefined();
  });

  it("a better last completed week (Monday to Sunday)", () => {
    // Last completed week: 2026-11-23..2026-11-29. The week before, all high.
    const prevStart = T0 - 15 * DAY_MS; // 2026-11-16 00:00
    const rs = setRange(steady(), prevStart, prevStart + 7 * DAY_MS, 200);
    const week = progressCandidates(input({ readings: rs })).find(
      (c) => c.kind === "week_improved",
    );
    expect(week).toMatchObject({ key: "progress:week:2026-11-23" });
    expect(week?.facts).toMatchObject({ tir_pct: 100, previous_tir_pct: 0, gain_points: 100 });
  });

  it("a short streak is not a milestone", () => {
    const rs = setRange(steady(), T0 - 3 * DAY_MS, T0 - 2 * DAY_MS, 250);
    const kinds = progressCandidates(input({ readings: rs })).map((c) => c.kind);
    expect(kinds).not.toContain("tir_streak");
  });
});

describe("selectHighlights", () => {
  const c = (key: string, rank: number, at = NOW, repeatAfterDays: number | null = null) =>
    ({
      key,
      rank,
      at,
      repeatAfterDays,
      category: "logistics",
      kind: "x",
      facts: {},
    }) as HighlightCandidate;

  it("orders by rank, caps at 5 and counts the rest", () => {
    const cands = [7, 3, 1, 9, 5, 2, 8].map((r) => c(`k${r}`, r));
    const s = selectHighlights(cands, new Map(), { now: NOW, since: 0 });
    expect(s.selected.map((x) => x.key)).toEqual(["k1", "k2", "k3", "k5", "k7"]);
    expect(s.selected).toHaveLength(MAX_HIGHLIGHTS);
    expect(s.more).toBe(2);
  });

  it("never repeats a delivered insight unless it is due again", () => {
    const delivered = new Map([
      ["night", NOW - HOUR_MS],
      ["pattern", NOW - 10 * DAY_MS],
      ["old_pattern", NOW - 30 * DAY_MS],
    ]);
    const s = selectHighlights(
      [c("night", 20), c("pattern", 40, NOW, 28), c("old_pattern", 40, NOW, 28), c("new", 30)],
      delivered,
      { now: NOW, since: 0 },
    );
    expect(s.selected.map((x) => x.key)).toEqual(["new", "old_pattern"]);
    expect(s.alreadyDelivered).toBe(2);
    const again = selectHighlights([c("night", 20)], delivered, {
      now: NOW,
      since: 0,
      includeDelivered: true,
    });
    expect(again.selected).toHaveLength(1);
  });

  it("since filters by the instant each insight refers to", () => {
    const s = selectHighlights([c("old", 1, NOW - 2 * DAY_MS), c("new", 2)], new Map(), {
      now: NOW,
      since: NOW - DAY_MS,
    });
    expect(s.selected.map((x) => x.key)).toEqual(["new"]);
  });

  it("a steady synthetic month gives a night summary and progress, nothing else", () => {
    const kinds = highlightCandidates(input())
      .map((x) => x.kind)
      .sort();
    expect(kinds).toEqual(["hypo_free_nights", "night", "tir_streak"]);
  });
});
