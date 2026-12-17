/**
 * The synthetic data source of the admin playground (ADR-0022): every real
 * tool and prompt runs on it and passes its output contract, and its values
 * are deterministic by timestamp.
 */

import { describe, expect, it } from "vitest";
import { PROMPTS } from "../prompts";
import { TOOLS, executeTool, type ToolContext } from "../registry";
import { SyntheticDataSource } from "../synthetic";

const NOW = Date.UTC(2026, 11, 16, 15, 2, 17);
const DAY = 86_400_000;

function ctx(now = NOW): ToolContext {
  return { data: new SyntheticDataSource(now), now: () => now, sleep: async () => undefined };
}

describe("SyntheticDataSource", () => {
  it("runs every registry tool and passes its output contract", async () => {
    const inputs: Record<string, unknown> = {
      get_day_overview: { date: "2026-12-15" },
      compare_periods: {
        a: { start_date: "2026-12-02", end_date: "2026-12-08" },
        b: { start_date: "2026-12-09", end_date: "2026-12-15" },
      },
      annotate_meal: { description: "Pizza", carbs_estimate_g: 80, high_fat_protein: true },
      add_context_tag: { kind: "exercise", note: "Bicicleta" },
      delete_annotation: { annotation_ref: "m-00000000" },
      set_reminder_preferences: { infusion_set_change_days: 3 },
      get_meal_response: { at: "2026-12-15T13:30" },
      find_similar_meals: { query: "pizza" },
    };
    for (const tool of TOOLS) {
      await expect(
        executeTool(tool, inputs[tool.name] ?? {}, ctx()),
        tool.name,
      ).resolves.toBeDefined();
    }
  });

  it("renders every MCP prompt", async () => {
    for (const p of PROMPTS) {
      const text = await p.build({} as never, ctx());
      expect(text.length, p.name).toBeGreaterThan(20);
    }
  });

  it("is deterministic by timestamp across instances", async () => {
    const a = await new SyntheticDataSource(NOW).readings(NOW - DAY, NOW);
    const b = await new SyntheticDataSource(NOW + 10 * 60_000).readings(NOW - DAY, NOW);
    expect(a.length).toBeGreaterThan(200);
    expect(b.slice(0, a.length)).toEqual(a);
  });

  it("looks like a plausible two weeks: mostly in range, some lows and highs, some gaps", async () => {
    const src = new SyntheticDataSource(NOW);
    const r = await src.readings(NOW - 14 * DAY, NOW);
    const pct = (f: (mg: number) => boolean) => r.filter((x) => f(x.mgDl)).length / r.length;
    expect(pct((g) => g >= 70 && g <= 180)).toBeGreaterThan(0.5);
    expect(pct((g) => g < 70)).toBeGreaterThan(0);
    expect(pct((g) => g > 180)).toBeGreaterThan(0);
    for (const x of r) expect(x.mgDl).toBeGreaterThanOrEqual(40);
    expect(r.length).toBeLessThan(14 * 288); // sensor gaps exist
    expect((await src.meals(NOW - DAY, NOW)).length).toBeGreaterThanOrEqual(2);
    expect(await src.touch()).toEqual({ requested: false });
  });

  it("never returns data from the future or before its history start", async () => {
    const src = new SyntheticDataSource(NOW);
    const first = await src.firstReadingAt();
    const all = await src.readings(NOW - 200 * DAY, NOW + DAY);
    expect(all.every((x) => x.ts <= NOW && x.ts >= (first ?? 0))).toBe(true);
    const ins = await src.insulin(NOW - DAY, NOW + DAY);
    expect(ins.every((x) => x.ts <= NOW)).toBe(true);
  });

  it("has stage-3 data: sensor/reservoir history, dinner notes and exercise tags", async () => {
    const src = new SyntheticDataSource(NOW);
    const status = await src.statusHistory(NOW - 2 * DAY, NOW);
    expect(status.length).toBeGreaterThan(40);
    expect(status.every((s) => (s.sensorRemainingMin ?? 0) > 0)).toBe(true);
    const notes = await src.mealAnnotations(NOW - 30 * DAY, NOW);
    expect(notes.some((a) => a.highFatProtein)).toBe(true);
    expect((await src.contextTags(NOW - 30 * DAY, NOW)).length).toBeGreaterThan(0);
  });

  it("keeps annotations in memory for one instance only and can delete them", async () => {
    const src = new SyntheticDataSource(NOW);
    const ref = await src.insertMealAnnotation({
      ts: NOW - 60_000,
      description: "Empanada",
      carbsEstimateG: 40,
      highFatProtein: true,
      source: "user",
    });
    expect(ref).toMatch(/^m-[0-9a-f]{8}$/);
    expect((await src.mealAnnotations(NOW - DAY, NOW)).some((a) => a.ref === ref)).toBe(true);
    const other = new SyntheticDataSource(NOW);
    expect((await other.mealAnnotations(NOW - DAY, NOW)).some((a) => a.ref === ref)).toBe(false);
    expect(await src.deleteAnnotation(ref)).toBe("deleted");
    expect(await src.deleteAnnotation(ref)).toBe("not_found");
    const seeded = (await src.contextTags(NOW - 30 * DAY, NOW))[0];
    expect(seeded && (await src.deleteAnnotation(seeded.ref))).toBe("deleted");
  });
});
