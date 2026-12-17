import { describe, expect, it } from "vitest";
import { carbAdjustment, FAT_PROTEIN_EXTRA_PCT, type PastMeal } from "../carbs";
import {
  classifyHighFat,
  findSimilarMeals,
  linkMeal,
  mealResponse,
  nearestMarker,
  tokens,
} from "../meals";
import type { InsulinEvent } from "../pump";
import { FIVE_MIN, T0, curve } from "./synthetic";

const MIN = 60_000;
const RANGE = { low: 70, high: 180 };

const MEAL = T0 + 20 * 60 * MIN; // 20:00 local
/** Pizza-like: modest early rise, late high from ~3 h to ~5 h. */
const pizza = curve(MEAL - 30 * MIN, [
  [0, 120],
  [30, 120],
  [120, 170],
  [210, 215],
  [300, 225],
  [340, 175],
  [420, 150],
]);
const bolus: InsulinEvent = { ts: MEAL - 10 * MIN, kind: "manual_bolus", units: 6 };
const autos: InsulinEvent[] = [200, 240, 280, 320].map((m) => ({
  ts: MEAL + m * MIN,
  kind: "auto_correction",
  units: 0.8,
}));

describe("high-fat classification and similar meals", () => {
  it("prefers the explicit flag and falls back to keywords", () => {
    expect(classifyHighFat("5 pedazos de pizza", null)).toEqual({
      high_fat_protein: true,
      basis: "keywords",
    });
    expect(classifyHighFat("Pizzas napolitanas", null).high_fat_protein).toBe(true);
    expect(classifyHighFat("ensalada con quínoa", null)).toEqual({
      high_fat_protein: false,
      basis: "default",
    });
    expect(classifyHighFat("pizza de coliflor", false)).toEqual({
      high_fat_protein: false,
      basis: "annotation",
    });
  });

  it("matches accent- and plural-insensitively, most recent first", () => {
    expect(tokens("Comí 5 pedazos de Pizzas")).toEqual(["pizza"]);
    const meals = [
      { ts: 1, description: "pizza margarita" },
      { ts: 3, description: "Pizzas con amigos" },
      { ts: 2, description: "lasaña" },
    ];
    expect(findSimilarMeals("pizza", meals).map((m) => m.ts)).toEqual([3, 1]);
    expect(findSimilarMeals("lasana", meals).map((m) => m.ts)).toEqual([2]);
    expect(findSimilarMeals("de la", meals)).toEqual([]);
  });
});

describe("linking an annotation to the pump", () => {
  it("finds the nearest MEAL marker within 60 min and the bolus around it", () => {
    const markers = [
      { ts: MEAL - 5 * MIN, carbsG: 90 },
      { ts: MEAL - 3 * 3600_000, carbsG: 30 },
    ];
    expect(nearestMarker(markers, MEAL + 20 * MIN)?.carbsG).toBe(90);
    expect(nearestMarker(markers, MEAL + 2 * 3600_000)).toBeNull();
    const link = linkMeal(MEAL, markers, [bolus, ...autos]);
    expect(link.meal_ts).toBe(MEAL - 5 * MIN);
    expect(link.bolus?.units).toBe(6);
    expect(link.bolus_offset_min).toBe(-10);
  });

  it("works without a marker or bolus", () => {
    const link = linkMeal(MEAL, [], []);
    expect(link).toEqual({ meal_ts: MEAL, marker: null, bolus: null, bolus_offset_min: null });
  });
});

describe("mealResponse", () => {
  it("a fatty meal in a 6 h window shows the late high and the auto-corrections", () => {
    const r = mealResponse(pizza, [bolus, ...autos], MEAL, {
      windowMin: 360,
      range: RANGE,
      mealBolusTs: bolus.ts,
    });
    expect(r.outcome).toBe("late_high");
    expect(r.peak_mg_dl).toBe(225);
    expect(r.peak_minutes_after).toBe(270);
    expect(r.baseline_mg_dl).toBe(120);
    expect(r.rise_mg_dl).toBe(105);
    expect(r.late_minutes_above_range).toBeGreaterThanOrEqual(60);
    expect(r.auto_corrections).toEqual({ count: 4, units: 3.2, late_count: 4 });
    expect(r.extra_manual_boluses).toBe(0);
    expect(r.back_in_range_minutes_after).toBe(310);
    expect(r.curve).toHaveLength(25);
    expect(r.window_complete).toBe(true);
  });

  it("the same meal in a 3 h window misses the late part", () => {
    const r = mealResponse(pizza, [bolus], MEAL, { windowMin: 180, range: RANGE });
    expect(r.outcome).not.toBe("late_high");
    expect(r.late_max_mg_dl).toBeNull();
  });

  it("a hypo after the meal is always reported as hypo", () => {
    const low = curve(MEAL, [
      [0, 130],
      [60, 150],
      [150, 65],
      [200, 62],
      [240, 100],
      [360, 120],
    ]);
    const r = mealResponse(low, [], MEAL, { windowMin: 360, range: RANGE });
    expect(r.outcome).toBe("hypo");
    expect(r.hypo_events).toBe(1);
    expect(r.hypo_nadir_mg_dl).toBeLessThan(70);
  });

  it("in range, early peak and incomplete windows", () => {
    const ok = curve(MEAL, [
      [0, 110],
      [60, 160],
      [180, 120],
    ]);
    expect(mealResponse(ok, [], MEAL, { windowMin: 180, range: RANGE }).outcome).toBe("in_target");
    const early = curve(MEAL, [
      [0, 110],
      [50, 230],
      [100, 170],
      [180, 120],
    ]);
    expect(mealResponse(early, [], MEAL, { windowMin: 180, range: RANGE }).outcome).toBe(
      "early_high",
    );
    const partial = mealResponse(ok, [], MEAL, {
      windowMin: 360,
      range: RANGE,
      now: MEAL + 100 * MIN,
    });
    expect(partial.window_complete).toBe(false);
    expect(partial.outcome).toBe("insufficient_data");
    expect(partial.curve.at(-1)?.mg_dl).toBeNull();
  });

  it("a gap in the data means insufficient data", () => {
    const sparse = pizza.filter((_, i) => i % 3 === 0);
    expect(mealResponse(sparse, [], MEAL, { windowMin: 360, range: RANGE }).outcome).toBe(
      "insufficient_data",
    );
    expect(FIVE_MIN).toBe(5 * MIN);
  });
});

describe("carbAdjustment (ADR-0020)", () => {
  const past = (outcome: PastMeal["outcome"], carbs: number | null, daysAgo: number): PastMeal => ({
    ts: MEAL - daysAgo * 86_400_000,
    carbs_entered_g: carbs,
    outcome,
  });
  const { min, max } = FAT_PROTEIN_EXTRA_PCT;

  it("no history and no usable data", () => {
    expect(carbAdjustment({ history: [], highFatProtein: true, plannedCarbsG: 80 })).toMatchObject({
      kind: "no_history",
      sensitive: false,
    });
    expect(
      carbAdjustment({
        history: [past("insufficient_data", 80, 2)],
        highFatProtein: true,
        plannedCarbsG: 80,
      }),
    ).toMatchObject({ kind: "insufficient_data", n: 0, sensitive: false });
  });

  it("n = 1 late high after a fatty meal: only the lower bound, flagged as single observation", () => {
    const a = carbAdjustment({
      history: [past("late_high", 100, 7)],
      highFatProtein: true,
      plannedCarbsG: 100,
    });
    expect(a.kind).toBe("increase");
    expect(a.extra_pct).toEqual({ min, max: min });
    expect(a.suggested_carbs_g).toEqual({
      min: Math.round(100 * (1 + min / 100)),
      max: Math.round(100 * (1 + min / 100)),
    });
    expect(a.reasons).toContain("single_observation");
    expect(a.sensitive).toBe(true);
  });

  it("consistent n >= 3 can use the whole published range, never above it", () => {
    const a = carbAdjustment({
      history: [past("late_high", 100, 3), past("late_high", 100, 10), past("late_high", 100, 20)],
      highFatProtein: true,
      plannedCarbsG: 100,
    });
    expect(a.extra_pct).toEqual({ min, max });
    expect(a.suggested_carbs_g?.max).toBeLessThanOrEqual(Math.round(100 * (1 + max / 100)));
  });

  it("does not compound: already at the upper bound of today's estimate -> keep", () => {
    const a = carbAdjustment({
      history: [past("late_high", 140, 3)],
      highFatProtein: true,
      plannedCarbsG: 100,
    });
    expect(a.kind).toBe("keep");
    expect(a.reasons).toContain("already_at_upper_bound");
  });

  it("never increases after a hypo, even with late highs", () => {
    const a = carbAdjustment({
      history: [past("late_high", 100, 3), past("late_high", 100, 10), past("hypo", 115, 1)],
      highFatProtein: true,
      plannedCarbsG: 100,
    });
    expect(a.kind).toBe("do_not_increase");
    expect(a.reasons).toEqual(["hypo_after_similar_meal", "previous_above_estimate"]);
    expect(a.suggested_carbs_g).toEqual({ min: 100, max: 100 });
    expect(a.sensitive).toBe(true);
  });

  it("late high on a meal that is not fatty does not trigger the fat rule", () => {
    const a = carbAdjustment({
      history: [past("late_high", 60, 3)],
      highFatProtein: false,
      plannedCarbsG: 60,
    });
    expect(a.kind).not.toBe("increase");
  });

  it("high most of the window on a non-fatty meal: re-check the estimate, no percentage", () => {
    const a = carbAdjustment({
      history: [past("high_throughout", 60, 3), past("high_throughout", 60, 9)],
      highFatProtein: false,
      plannedCarbsG: null,
    });
    expect(a).toMatchObject({ kind: "review_estimate", extra_pct: null, suggested_carbs_g: null });
  });

  it("went well: keep the same grams, not sensitive", () => {
    const a = carbAdjustment({
      history: [past("in_target", 90, 3), past("in_target", 85, 9)],
      highFatProtein: true,
      plannedCarbsG: null,
    });
    expect(a).toMatchObject({
      kind: "keep",
      reasons: ["went_well"],
      suggested_carbs_g: { min: 90, max: 90 },
      sensitive: false,
    });
  });

  it("is deterministic", () => {
    const input = {
      history: [past("late_high", 100, 3), past("in_target", 100, 9)],
      highFatProtein: true,
      plannedCarbsG: 100,
    };
    expect(carbAdjustment(input)).toEqual(carbAdjustment(input));
  });
});
