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
});
