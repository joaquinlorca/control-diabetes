import { describe, expect, it } from "vitest";
import { resolvePeriod, ToolInputError } from "../period";
import {
  TOOLS,
  comparePeriodsTool,
  executeTool,
  findEventsTool,
  getCurrentStatus,
  getDayOverview,
  getGlucoseSeries,
  getGlucoseSummary,
  getInsulinBreakdown,
  getSmartGuardStats,
} from "../registry";
import { DISCLAIMER } from "../text";
import { FakeData, MIN, NOW, ctxFor, syntheticDays } from "./fake";

type Out = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TZ = "America/Santiago";

function dataWithHistory(): FakeData {
  const d = new FakeData();
  d.readingsList = syntheticDays(14);
  d.insulinList = [
    { ts: NOW - 60 * MIN, kind: "auto_basal", units: 0.4 },
    { ts: NOW - 50 * MIN, kind: "auto_correction", units: 0.6 },
    { ts: NOW - 40 * MIN, kind: "manual_bolus", units: 3 },
  ];
  d.mealList = [{ ts: NOW - 45 * MIN, carbsG: 45 }];
  d.snapList = [
    { capturedAt: NOW - 120 * MIN, shieldState: "AUTO_BASAL" },
    { capturedAt: NOW - 90 * MIN, shieldState: "AUTO_BASAL" },
  ];
  return d;
}

describe("resolvePeriod", () => {
  it("resolves presets and local dates in the profile time zone", () => {
    expect(resolvePeriod({}, "14d", NOW, TZ)).toMatchObject({ label: "14d", end: NOW });
    const y = resolvePeriod({ period: "yesterday" }, "14d", NOW, TZ);
    expect(y.start).toBe(Date.UTC(2026, 11, 12, 3));
    expect(y.end).toBe(Date.UTC(2026, 11, 13, 3));
    const today = resolvePeriod({ period: "today" }, "14d", NOW, TZ);
    expect(today.start).toBe(Date.UTC(2026, 11, 13, 3));
    const range = resolvePeriod(
      { start_date: "2026-12-01", end_date: "2026-12-07" },
      "14d",
      NOW,
      TZ,
    );
    expect(range).toMatchObject({
      label: "2026-12-01..2026-12-07",
      start: Date.UTC(2026, 11, 1, 3),
    });
  });

  it("clamps to now and rejects bad ranges with Spanish messages", () => {
    expect(resolvePeriod({ start_date: "2026-12-13" }, "14d", NOW, TZ).end).toBe(NOW);
    expect(() => resolvePeriod({ start_date: "2026-12-20" }, "14d", NOW, TZ)).toThrow(
      ToolInputError,
    );
    expect(() =>
      resolvePeriod({ start_date: "2026-12-07", end_date: "2026-12-01" }, "14d", NOW, TZ),
    ).toThrow(/posterior/);
    expect(() =>
      resolvePeriod({ start_date: "2026-01-01", end_date: "2026-12-01" }, "14d", NOW, TZ),
    ).toThrow(/90 días/);
    expect(() => resolvePeriod({ end_date: "2026-12-01" }, "14d", NOW, TZ)).toThrow(ToolInputError);
  });
});

describe("tools over synthetic data", () => {
  it("long periods are clipped to the stored history instead of counting it as missing", async () => {
    const d = new FakeData();
    d.readingsList = syntheticDays(2);
    for (const tool of [getGlucoseSummary, findEventsTool, getInsulinBreakdown]) {
      const out = (await executeTool(tool, { period: "14d" }, ctxFor(d))) as Out;
      expect(out.period.requested_start, tool.name).toBe("2026-11-29T12:00:00-03:00");
      expect(out.period.days, tool.name).toBe(2);
      expect(out.notes.join(" "), tool.name).toMatch(/Hay datos desde/);
    }
    const summary = (await executeTool(getGlucoseSummary, { period: "14d" }, ctxFor(d))) as Out;
    expect(summary.coverage.coverage_pct).toBe(100);
    expect(summary.coverage.sufficient_data).toBe(true);
    const cmp = (await executeTool(
      comparePeriodsTool,
      { a: { period: "14d" }, b: { period: "24h" } },
      ctxFor(d),
    )) as Out;
    expect(cmp.a.coverage.coverage_pct).toBe(100);
    expect(cmp.b.period.requested_start).toBeUndefined();
    const full = (await executeTool(getGlucoseSummary, {}, ctxFor(dataWithHistory()))) as Out;
    expect(full.period.requested_start).toBeUndefined();
  });

  it("get_glucose_summary computes 14-day metrics marked as calculated", async () => {
    const d = dataWithHistory();
    const out = (await executeTool(getGlucoseSummary, {}, ctxFor(d))) as Out;
    expect(out.period.label).toBe("14d");
    expect(out.coverage.coverage_pct).toBe(100);
    expect(out.metrics.tir_pct.source).toBe("calculated");
    expect(out.metrics.tir_pct.value).toBeGreaterThan(70);
    expect(out.hypo_events.count).toBe(14); // one synthetic dip per day
    expect(out.disclaimer).toBe(DISCLAIMER);
    expect(d.touches).toEqual([false]); // activity recorded, no forced sync
  });

  it("uses CareLink's own 24 h metrics when fresh (ADR-0015)", async () => {
    const d = dataWithHistory();
    d.carelink = {
      capturedAt: NOW - 10 * MIN,
      timeInRangePct: 81.4,
      averageSg: 141.6,
      belowPct: 2,
      abovePct: 16.6,
    };
    const out = (await executeTool(getGlucoseSummary, { period: "24h" }, ctxFor(d))) as Out;
    expect(out.metrics.tir_pct).toEqual({ value: 81.4, source: "carelink" });
    expect(out.metrics.mean_mg_dl).toEqual({ value: 142, source: "carelink" });
    expect(out.metrics.gmi_pct.source).toBe("calculated");
    expect(out.notes.join(" ")).toMatch(/vienen de CareLink/);

    d.carelink.capturedAt = NOW - 3 * 60 * MIN; // stale -> calculated
    const old = (await executeTool(getGlucoseSummary, { period: "24h" }, ctxFor(d))) as Out;
    expect(old.metrics.tir_pct.source).toBe("calculated");
    // Multi-day windows never use CareLink's 24 h figure.
    const week = (await executeTool(getGlucoseSummary, { period: "7d" }, ctxFor(d))) as Out;
    expect(week.metrics.tir_pct.source).toBe("calculated");
  });

  it("reports missing data instead of numbers", async () => {
    const d = new FakeData();
    const out = (await executeTool(getGlucoseSummary, {}, ctxFor(d))) as Out;
    expect(out.metrics.tir_pct.value).toBeNull();
    expect(out.coverage.sufficient_data).toBe(false);
    expect(out.notes.join(" ")).toMatch(/No hay lecturas/);
  });

  it("get_day_overview lists the day's episodes, insulin, carbs and SmartGuard", async () => {
    const d = dataWithHistory();
    const out = (await executeTool(getDayOverview, {}, ctxFor(d))) as Out;
    expect(out.date).toBe("2026-12-13");
    expect(out.events).toHaveLength(1);
    expect(out.events[0]).toMatchObject({
      type: "hypo",
      start: "2026-12-13T03:00:00-03:00",
      extreme_mg_dl: 62,
    });
    expect(out.insulin.by_kind.manual_bolus.units).toBe(3);
    expect(out.carbs).toEqual({ entries: 1, total_g: 45 });
    expect(out.smartguard.smartguard_pct).toBe(100);
    await expect(executeTool(getDayOverview, { date: "2026-12-14" }, ctxFor(d))).rejects.toThrow(
      ToolInputError,
    );
  });

  it("get_glucose_series never returns more than 300 points", async () => {
    const d = dataWithHistory();
    const out = (await executeTool(
      getGlucoseSeries,
      { period: "14d", max_points: 300 },
      ctxFor(d),
    )) as Out;
    expect(out.points.length).toBeLessThanOrEqual(300);
    expect(out.bucket_minutes).toBeGreaterThan(5);
    const day = (await executeTool(getGlucoseSeries, {}, ctxFor(d))) as Out;
    expect(day.points.length).toBe(288);
    expect(day.points[0].t).toMatch(/-03:00$/);
  });

  it("find_events filters by type and threshold", async () => {
    const d = dataWithHistory();
    const hypo = (await executeTool(
      findEventsTool,
      { type: "hypo", period: "7d" },
      ctxFor(d),
    )) as Out;
    expect(hypo.events.every((e: Out) => e.type === "hypo")).toBe(true);
    expect(hypo.thresholds).toEqual({ hypo_mg_dl: 70, hyper_mg_dl: 250 });
    const hyper180 = (await executeTool(
      findEventsTool,
      { type: "hyper", hyper_threshold: 180 },
      ctxFor(d),
    )) as Out;
    expect(hyper180.summary.hyper.count).toBeGreaterThan(0);
    expect(hyper180.events.every((e: Out) => e.type === "hyper")).toBe(true);
  });

  it("compare_periods needs both periods and reports b - a", async () => {
    const d = dataWithHistory();
    const out = (await executeTool(
      comparePeriodsTool,
      {
        a: { start_date: "2026-12-01", end_date: "2026-12-06" },
        b: { start_date: "2026-12-07", end_date: "2026-12-12" },
      },
      ctxFor(d),
    )) as Out;
    expect(out.changes.tir_pct.delta).not.toBeNull();
    expect(out.a.metrics.tir_pct.source).toBe("calculated");
    await expect(
      executeTool(comparePeriodsTool, { a: {}, b: { period: "7d" } }, ctxFor(d)),
    ).rejects.toThrow(ToolInputError);
  });

  it("get_smartguard_stats and get_insulin_breakdown flag unverified fields", async () => {
    const d = dataWithHistory();
    const sg = (await executeTool(getSmartGuardStats, {}, ctxFor(d))) as Out;
    expect(sg.notes.join(" ")).toMatch(/no está verificada/);
    expect(sg.stats.auto_corrections).toBe(1);
    const ins = (await executeTool(getInsulinBreakdown, {}, ctxFor(d))) as Out;
    expect(ins.insulin.total_units).toBe(4);
    expect(ins.notes.join(" ")).toMatch(/no sirven para calcular ni ajustar dosis/);
  });

  it("rejects unknown parameters", async () => {
    await expect(
      executeTool(getGlucoseSummary, { user_id: "x" }, ctxFor(new FakeData())),
    ).rejects.toThrow(ToolInputError);
  });
});

describe("get_current_status and on-demand sync (ADR-0004/0019)", () => {
  function withStatus(sgAgeMin: number): FakeData {
    const d = new FakeData();
    d.sync = { status: "ok", lastSyncedAt: NOW - sgAgeMin * MIN };
    d.readingsList = [{ ts: NOW - sgAgeMin * MIN, mgDl: 123 }];
    d.status = {
      capturedAt: NOW - sgAgeMin * MIN,
      lastSgMgDl: 123,
      lastSgAt: NOW - sgAgeMin * MIN,
      lastSgTrend: "UP",
      activeInsulinUnits: 1.25,
      shieldState: "AUTO_BASAL",
      readinessState: "NO_ACTION_REQUIRED",
      sensorState: "NO_ERROR_MESSAGE",
      sensorRemainingMin: 3000,
      reservoirUnits: 120,
      reservoirPct: 40,
      pumpBatteryPct: 80,
      pumpSuspended: false,
      pumpCommOk: true,
      conduitBatteryPct: 55,
      conduitInRange: true,
    };
    return d;
  }

  it("does not force a sync when the data is fresh", async () => {
    const d = withStatus(3);
    const out = (await executeTool(getCurrentStatus, {}, ctxFor(d))) as Out;
    expect(d.touches).toEqual([false]);
    expect(out.glucose).toMatchObject({ mg_dl: 123, trend: "UP", minutes_ago: 3 });
    expect(out.smartguard.in_smartguard).toBe(true);
    expect(out.freshness).toMatchObject({ sync_requested: false, refreshed: false });
  });

  it("forces a sync on stale data and returns the refreshed state", async () => {
    const d = withStatus(20);
    d.onSync = () => {
      d.sync = { status: "ok", lastSyncedAt: NOW + 3000 };
      d.readingsList.push({ ts: NOW - MIN, mgDl: 130 });
      if (d.status)
        d.status = { ...d.status, lastSgAt: NOW - MIN, lastSgMgDl: 130, lastSgTrend: "NONE" };
    };
    const ctx = ctxFor(d);
    const out = (await executeTool(getCurrentStatus, {}, ctx)) as Out;
    expect(d.touches).toEqual([true]);
    expect(out.freshness).toMatchObject({ sync_requested: true, refreshed: true });
    expect(out.glucose.mg_dl).toBe(130);
    expect(ctx.slept).toBeLessThanOrEqual(12_000);
  });

  it("gives up after ~12 s and says so, without alarm", async () => {
    const d = withStatus(40);
    const ctx = ctxFor(d);
    const out = (await executeTool(getCurrentStatus, {}, ctx)) as Out;
    expect(out.freshness.refreshed).toBe(false);
    expect(ctx.slept).toBe(12_000);
    expect(out.notes.join(" ")).toMatch(/Se pidió una sincronización/);
  });

  it("works with no data at all", async () => {
    const d = new FakeData();
    d.sync = { status: "pending", lastSyncedAt: null };
    const out = (await executeTool(getCurrentStatus, {}, ctxFor(d))) as Out;
    expect(out.glucose.mg_dl).toBeNull();
    expect(out.smartguard.in_smartguard).toBeNull();
  });
});

it("registers the v1 tools (ADR-0007), the stage 3 tools and the stage 4 tools", () => {
  expect(TOOLS.map((t) => t.name)).toEqual([
    "get_current_status",
    "get_glucose_summary",
    "get_day_overview",
    "get_glucose_series",
    "find_events",
    "compare_periods",
    "get_smartguard_stats",
    "get_insulin_breakdown",
    "get_agp",
    "get_weekly_report",
    "find_patterns",
    "find_unannounced_rises",
    "get_meal_response",
    "find_similar_meals",
    "annotate_meal",
    "add_context_tag",
    "list_annotations",
    "delete_annotation",
    "get_highlights",
    "set_reminder_preferences",
  ]);
});
