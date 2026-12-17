import { describe, expect, it } from "vitest";
import {
  findPatternsTool,
  findUnannouncedRises,
  getAgp,
  getWeeklyReport,
  patternSummary,
} from "../analysis-tools";
import { executeTool } from "../registry";
import { FakeData, MIN, NOW, ctxFor, syntheticDays } from "./fake";

type Out = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ALARM = /urgente|emergencia|peligro|cr[ií]tic|¡|!|grave/i;

function twoWeeks(): FakeData {
  const d = new FakeData();
  d.readingsList = syntheticDays(14);
  return d;
}

describe("get_agp", () => {
  it("48 half-hour bins over 14 days, with the dip at 03:00", async () => {
    const out = (await executeTool(getAgp, {}, ctxFor(twoWeeks()))) as Out;
    expect(out.bins).toHaveLength(48);
    expect(out.days_with_data).toBeGreaterThanOrEqual(14);
    expect(out.bins[6]).toMatchObject({ time: "03:00" });
    expect(out.bins[6].p5).toBe(62);
    expect(out.notes.join(" ")).toMatch(/percentiles/);
  });

  it("warns with fewer than 14 days", async () => {
    const d = new FakeData();
    d.readingsList = syntheticDays(3);
    const out = (await executeTool(getAgp, { bin_minutes: 60 }, ctxFor(d))) as Out;
    expect(out.bins).toHaveLength(24);
    expect(out.notes.join(" ")).toMatch(/al menos 14 días/);
  });
});

describe("get_weekly_report", () => {
  it("7 local days, comparison and prudent highlights", async () => {
    const out = (await executeTool(getWeeklyReport, {}, ctxFor(twoWeeks()))) as Out;
    expect(out.days).toHaveLength(7);
    expect(out.days.at(-1).date).toBe("2026-12-13");
    expect(out.days[0].weekday).toBe("lunes");
    expect(out.week.period.label).toBe("2026-12-07..2026-12-13");
    expect(out.changes.tir_pct.delta).not.toBeNull();
    expect(out.events.hypo.count).toBeGreaterThan(0);
    for (const h of out.highlights) expect(h).not.toMatch(ALARM);
    expect(out.highlights.join(" ")).toMatch(/Tiempo en rango de la semana/);
  });
});

describe("find_patterns", () => {
  it("core patterns, n >= 5 and Spanish summaries", async () => {
    const out = (await executeTool(findPatternsTool, { period: "14d" }, ctxFor(twoWeeks()))) as Out;
    const byKey = Object.fromEntries(out.patterns.map((p: Out) => [p.key, p]));
    // The synthetic dip at 03:00 happens every night.
    expect(byKey.nocturnal_hypos).toMatchObject({ status: "pattern", min_n: 5 });
    expect(byKey.nocturnal_hypos.summary).toMatch(/Se observa una asociación/);
    expect(byKey.breakfast_peaks.status).toBe("insufficient_data");
    expect(byKey.breakfast_peaks.summary).toMatch(/no hay datos suficientes/);
    for (const p of out.patterns) expect(p.summary).not.toMatch(ALARM);
  });

  it("summaries for tag effects", () => {
    expect(
      patternSummary({
        key: "tag_effect:exercise",
        status: "no_pattern",
        n: 6,
        min_n: 5,
        details: {
          tagged_tir_pct: 70,
          baseline_tir_pct: 72,
          diff_tir_points: -2,
          diff_tbr_points: 1,
        },
      }),
    ).toMatch(/^horas con la etiqueta ejercicio: No se observa un patrón claro/);
  });
});

describe("find_unannounced_rises", () => {
  it("lists rises without a marker and drops those with one", async () => {
    const d = new FakeData();
    const start = NOW - 6 * 60 * MIN;
    d.readingsList = Array.from({ length: 72 }, (_, i) => {
      const m = i * 5;
      const v = m < 60 ? 110 : m < 150 ? 110 + ((m - 60) / 90) * 110 : 220 - (m - 150) * 0.5;
      return { ts: start + m * MIN, mgDl: Math.round(v) };
    });
    const out = (await executeTool(findUnannouncedRises, { period: "24h" }, ctxFor(d))) as Out;
    expect(out.total_rises).toBe(1);
    expect(out.rises[0]).toMatchObject({ after_low: false });
    expect(out.rises[0].rise_mg_dl).toBeGreaterThanOrEqual(100);
    d.mealList = [{ ts: start + 65 * MIN, carbsG: 30 }];
    const explained = (await executeTool(
      findUnannouncedRises,
      { period: "24h" },
      ctxFor(d),
    )) as Out;
    expect(explained.total_rises).toBe(0);
  });
});
