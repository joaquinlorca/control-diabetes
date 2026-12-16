/**
 * Stage 3 acceptance (docs/PLAN.md): annotate "5 pedazos de pizza", link it
 * to the pump's MEAL marker and bolus, and on another day get how similar
 * meals went plus a deterministic carb-grams adjustment. Synthetic data only.
 */

import type { InsulinEvent, Reading } from "@cd/analytics";
import { FAT_PROTEIN_EXTRA_PCT } from "@cd/analytics";
import { describe, expect, it } from "vitest";
import {
  addContextTag,
  annotateMeal,
  deleteAnnotation,
  listAnnotations,
} from "../annotation-tools";
import { findSimilarMealsTool, getMealResponse } from "../meal-tools";
import { ToolInputError } from "../period";
import { executeTool } from "../registry";
import { CARB_SOURCES, CLOSING_DISCLAIMER } from "../text";
import { FakeData, MIN, NOW, ctxFor } from "./fake";

type Out = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DAY = 24 * 60 * MIN;
/** A week ago at 20:00 local (NOW is 12:00 local). */
const PIZZA = NOW - 7 * DAY + 8 * 60 * MIN;

/** Linear interpolation every 5 min through (minutes, mg/dL) knots; 120 elsewhere. */
function readings(
  curves: { at: number; knots: [number, number][] }[],
  from: number,
  to: number,
): Reading[] {
  const out: Reading[] = [];
  for (let t = from; t < to; t += 5 * MIN) {
    let v = 120;
    for (const c of curves) {
      const m = (t - c.at) / MIN;
      const k = c.knots;
      if (m < k[0]![0] || m > k[k.length - 1]![0]) continue; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      for (let i = 1; i < k.length; i++) {
        const [m0, v0] = k[i - 1]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
        const [m1, v1] = k[i]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
        if (m >= m0 && m <= m1) {
          v = Math.round(v0 + ((v1 - v0) * (m - m0)) / (m1 - m0));
          break;
        }
      }
    }
    out.push({ ts: t, mgDl: v });
  }
  return out;
}

const LATE_HIGH: [number, number][] = [
  [0, 120],
  [90, 165],
  [180, 215],
  [270, 225],
  [310, 175],
  [390, 150],
];

function pizzaData(knots = LATE_HIGH): FakeData {
  const d = new FakeData();
  d.readingsList = readings([{ at: PIZZA, knots }], NOW - 8 * DAY, NOW);
  d.mealList = [{ ts: PIZZA - 5 * MIN, carbsG: 90 }];
  const autos: InsulinEvent[] = [200, 240, 280].map((m) => ({
    ts: PIZZA + m * MIN,
    kind: "auto_correction",
    units: 0.8,
  }));
  d.insulinList = [{ ts: PIZZA - 10 * MIN, kind: "manual_bolus", units: 6 }, ...autos];
  return d;
}

describe("acceptance: pizza", () => {
  it("annotates, links to the marker and bolus, and suggests grams on another day", async () => {
    const d = pizzaData();
    // The night of the pizza (ctx "now" = 20:15 that day).
    const then = ctxFor(d, PIZZA + 15 * MIN);
    const saved = (await executeTool(
      annotateMeal,
      { description: "comí 5 pedazos de pizza", at: "2026-12-06T20:00" },
      then,
    )) as Out;
    expect(saved.annotation_ref).toMatch(/^m-[0-9a-f]{8}$/);
    expect(saved.meal).toMatchObject({
      high_fat_protein: true,
      fat_classification: "keywords",
      pump: { carbs_entered_g: 90, bolus_delivered_units: 6, bolus_minutes_from_meal: -10 },
    });
    expect(saved.window_hours).toBe(6);

    // A week later.
    const ctx = ctxFor(d);
    const resp = (await executeTool(
      getMealResponse,
      { annotation_ref: saved.annotation_ref },
      ctx,
    )) as Out;
    expect(resp.response).toMatchObject({
      window_hours: 6,
      outcome: "late_high",
      peak_mg_dl: 225,
      auto_corrections: { count: 3, late_count: 3 },
      hypo_events: 0,
    });
    expect(resp.response.peak_at).toMatch(/T00:|T01:/);
    expect(resp.response.back_in_range_minutes_after).toBeGreaterThan(270);

    const sim = (await executeTool(
      findSimilarMealsTool,
      { query: "pizza", planned_carbs_g: 90 },
      ctx,
    )) as Out;
    expect(sim.today).toEqual({ high_fat_protein: true, window_hours: 6, planned_carbs_g: 90 });
    expect(sim.matches).toHaveLength(1);
    expect(sim.matches[0].meal.pump).toMatchObject({
      carbs_entered_g: 90,
      bolus_delivered_units: 6,
    });
    expect(sim.matches[0].response.outcome).toBe("late_high");
    const adj = sim.carb_adjustment;
    expect(adj).toMatchObject({ kind: "increase", n: 1, single_observation: true });
    const lo = Math.round(90 * (1 + FAT_PROTEIN_EXTRA_PCT.min / 100));
    expect(adj.suggested_carbs_g).toEqual({ min: lo, max: lo });
    expect(adj.sources).toEqual([...CARB_SOURCES]);
    expect(adj.reasons.map((r: Out) => r.code)).toEqual([
      "late_high_after_fatty_meal",
      "single_observation",
    ]);
    expect(sim.closing_disclaimer).toBe(CLOSING_DISCLAIMER);
  });

  it("a similar meal that went well: same grams and no disclaimer", async () => {
    const d = pizzaData([
      [0, 120],
      [90, 170],
      [180, 140],
      [360, 120],
    ]);
    d.annotations = [
      {
        ref: "m-0000000a",
        ts: PIZZA,
        description: "pizza",
        carbsEstimateG: 90,
        highFatProtein: true,
        source: "user",
      },
    ];
    const sim = (await executeTool(findSimilarMealsTool, { query: "pizza" }, ctxFor(d))) as Out;
    expect(sim.carb_adjustment).toMatchObject({
      kind: "keep",
      suggested_carbs_g: { min: 90, max: 90 },
    });
    expect(sim.carb_adjustment.sources).toEqual([]);
    expect(sim.closing_disclaimer).toBeNull();
  });

  it("never increases after a hypo", async () => {
    const d = pizzaData([
      [0, 120],
      [90, 170],
      [200, 65],
      [240, 60],
      [300, 110],
      [360, 120],
    ]);
    d.annotations = [
      {
        ref: "m-0000000b",
        ts: PIZZA,
        description: "pizza",
        carbsEstimateG: null,
        highFatProtein: null,
        source: "user",
      },
    ];
    const sim = (await executeTool(
      findSimilarMealsTool,
      { query: "pizza", planned_carbs_g: 80 },
      ctxFor(d),
    )) as Out;
    expect(sim.carb_adjustment.kind).toBe("do_not_increase");
    expect(sim.carb_adjustment.suggested_carbs_g).toEqual({ min: 80, max: 80 });
    expect(sim.closing_disclaimer).toBe(CLOSING_DISCLAIMER);
  });

  it("no similar meals: no adjustment, no disclaimer", async () => {
    const sim = (await executeTool(
      findSimilarMealsTool,
      { query: "sushi" },
      ctxFor(pizzaData()),
    )) as Out;
    expect(sim.matches).toEqual([]);
    expect(sim.carb_adjustment.kind).toBe("no_history");
    expect(sim.closing_disclaimer).toBeNull();
  });

  it("get_meal_response by time uses the pump marker when there is no annotation", async () => {
    const out = (await executeTool(
      getMealResponse,
      { at: "2026-12-06T20:10" },
      ctxFor(pizzaData()),
    )) as Out;
    expect(out.meal).toMatchObject({ annotation_ref: null, fat_classification: "no_annotation" });
    expect(out.meal.pump.carbs_entered_g).toBe(90);
    expect(out.response.window_hours).toBe(3);
    await expect(
      executeTool(getMealResponse, { at: "2026-12-01T08:00" }, ctxFor(pizzaData())),
    ).rejects.toThrow(ToolInputError);
  });
});

describe("annotations", () => {
  it("context tags, listing and deleting by ref", async () => {
    const d = new FakeData();
    const ctx = ctxFor(d);
    const tag = (await executeTool(
      addContextTag,
      { kind: "exercise", start: "2026-12-13T08:00", end: "2026-12-13T09:00", note: "trote" },
      ctx,
    )) as Out;
    expect(tag.annotation_ref).toMatch(/^t-/);
    expect(tag.context_tag).toMatchObject({ kind: "exercise", start: "2026-12-13T08:00:00-03:00" });
    const meal = (await executeTool(annotateMeal, { description: "ensalada" }, ctx)) as Out;
    expect(meal.meal.high_fat_protein).toBe(false);
    expect(meal.notes.join(" ")).toMatch(/marcador/);

    const list = (await executeTool(listAnnotations, {}, ctx)) as Out;
    expect(list.meals).toHaveLength(1);
    expect(list.context_tags).toHaveLength(1);

    const del = (await executeTool(
      deleteAnnotation,
      { annotation_ref: meal.annotation_ref },
      ctx,
    )) as Out;
    expect(del.deleted).toBe(true);
    const again = (await executeTool(
      deleteAnnotation,
      { annotation_ref: meal.annotation_ref },
      ctx,
    )) as Out;
    expect(again.deleted).toBe(false);
  });

  it("rejects future times, ends before starts and bad refs", async () => {
    const ctx = ctxFor(new FakeData());
    await expect(
      executeTool(annotateMeal, { description: "pan", at: "2026-12-13T14:00" }, ctx),
    ).rejects.toThrow(/futuro/);
    await expect(
      executeTool(
        addContextTag,
        { kind: "stress", start: "2026-12-13T10:00", end: "2026-12-13T09:00" },
        ctx,
      ),
    ).rejects.toThrow(/posterior/);
    await expect(executeTool(deleteAnnotation, { annotation_ref: "x-123" }, ctx)).rejects.toThrow(
      ToolInputError,
    );
  });
});
