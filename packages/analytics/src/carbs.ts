/**
 * Deterministic carb-entry adjustment rules (ADR-0020). Given how previous
 * similar meals went, decide whether to enter the same grams, more grams
 * (only for high-fat/protein meals with a late high, within the published
 * range), or not to increase (any hypo). Never insulin units, ratios,
 * sensitivity factors, targets or pump settings (CLAUDE.md principle 9).
 */

import type { MealOutcome } from "./meals";

/**
 * Extra coverage for high-fat/protein meals, as extra grams entered (with a
 * fixed carb ratio the bolus scales linearly with the grams). ISPAD 2022
 * describes increments of up to 30-35 % for high-fat meals; the upper bound
 * stays at the low end of that (30 %) and the lower bound (15 %) is a
 * conservative design choice, since the 780G already adds auto-corrections.
 * Sources and verification in ADR-0020.
 */
export const FAT_PROTEIN_EXTRA_PCT = { min: 15, max: 30 } as const;
/** Considered history: the most recent similar meals with usable data. */
export const MAX_HISTORY = 5;

export interface PastMeal {
  ts: number;
  carbs_entered_g: number | null;
  outcome: MealOutcome;
}

export type AdjustmentKind =
  "no_history" | "insufficient_data" | "keep" | "increase" | "do_not_increase" | "review_estimate";

export type AdjustmentReason =
  | "no_similar_meals"
  | "no_usable_data"
  | "hypo_after_similar_meal"
  | "previous_above_estimate"
  | "late_high_after_fatty_meal"
  | "high_throughout_not_fatty"
  | "went_well"
  | "early_peak"
  | "mixed_results"
  | "already_at_upper_bound"
  | "single_observation"
  | "no_base_grams";

export interface CarbAdjustment {
  kind: AdjustmentKind;
  /** Similar meals with usable data that the rule looked at. */
  n: number;
  outcomes: Record<MealOutcome, number>;
  base_carbs_g: number | null;
  base_source: "last_entered" | "planned" | null;
  extra_pct: { min: number; max: number } | null;
  suggested_carbs_g: { min: number; max: number } | null;
  reasons: AdjustmentReason[];
  /** Adjustment relative to usual / last time: the answer must end with the disclaimer. */
  sensitive: boolean;
}

export interface CarbAdjustmentInput {
  /** Previous similar meals, any order. */
  history: readonly PastMeal[];
  /** Today's meal is high in fat/protein. */
  highFatProtein: boolean;
  /** Claude's estimate for today's meal, if any. */
  plannedCarbsG: number | null;
}

function emptyOutcomes(): Record<MealOutcome, number> {
  return {
    in_target: 0,
    early_high: 0,
    late_high: 0,
    high_throughout: 0,
    hypo: 0,
    insufficient_data: 0,
  };
}

export function carbAdjustment(input: CarbAdjustmentInput): CarbAdjustment {
  const sorted = [...input.history].sort((a, b) => b.ts - a.ts);
  const usable = sorted.filter((m) => m.outcome !== "insufficient_data").slice(0, MAX_HISTORY);
  const outcomes = emptyOutcomes();
  for (const m of usable) outcomes[m.outcome]++;
  const n = usable.length;
  const planned = input.plannedCarbsG;
  const lastEntered = usable.find((m) => m.carbs_entered_g !== null)?.carbs_entered_g ?? null;
  const base = lastEntered ?? planned;
  const baseSource: CarbAdjustment["base_source"] =
    lastEntered !== null ? "last_entered" : planned !== null ? "planned" : null;
  const out = (
    o: Partial<CarbAdjustment> & Pick<CarbAdjustment, "kind" | "reasons">,
  ): CarbAdjustment => ({
    n,
    outcomes,
    base_carbs_g: base,
    base_source: baseSource,
    extra_pct: null,
    suggested_carbs_g: null,
    sensitive: false,
    ...o,
    reasons: n === 1 ? [...o.reasons, "single_observation" as const] : o.reasons,
  });

  if (sorted.length === 0) return out({ kind: "no_history", reasons: ["no_similar_meals"] });
  if (n === 0) return out({ kind: "insufficient_data", reasons: ["no_usable_data"] });

  // Rule 1 — never increase after a hypo with a similar meal.
  if (outcomes.hypo > 0) {
    const reasons: AdjustmentReason[] = ["hypo_after_similar_meal"];
    let suggested: CarbAdjustment["suggested_carbs_g"] = null;
    if (planned !== null && lastEntered !== null && lastEntered > planned) {
      // Last time more than today's estimate was entered: go back to the estimate.
      reasons.push("previous_above_estimate");
      suggested = { min: planned, max: planned };
    }
    return out({ kind: "do_not_increase", reasons, suggested_carbs_g: suggested, sensitive: true });
  }

  // Rule 2 — high-fat/protein meal with a late high: increase within the published range.
  const lateLike = outcomes.late_high + outcomes.high_throughout;
  if (input.highFatProtein && outcomes.late_high > 0 && lateLike * 2 > n) {
    if (base === null) {
      return out({
        kind: "increase",
        reasons: ["late_high_after_fatty_meal", "no_base_grams"],
        sensitive: true,
      });
    }
    const { min, max } = FAT_PROTEIN_EXTRA_PCT;
    // n = 1: lower bound only. Consistent n >= 3: the whole range. Otherwise lower half.
    const upper = n === 1 ? min : n >= 3 && lateLike === n ? max : Math.round((min + max) / 2);
    const cap = planned !== null ? Math.round(planned * (1 + max / 100)) : Infinity;
    if (base >= cap) {
      return out({
        kind: "keep",
        reasons: ["late_high_after_fatty_meal", "already_at_upper_bound"],
        suggested_carbs_g: { min: base, max: base },
        sensitive: true,
      });
    }
    const lo = Math.min(cap, Math.round(base * (1 + min / 100)));
    const hi = Math.min(cap, Math.round(base * (1 + upper / 100)));
    return out({
      kind: "increase",
      reasons: ["late_high_after_fatty_meal"],
      extra_pct: { min, max: upper },
      suggested_carbs_g: { min: lo, max: hi },
      sensitive: true,
    });
  }

  // Rule 3 — high most of the window, not a fatty meal: re-check the carb count.
  if (!input.highFatProtein && outcomes.high_throughout * 2 > n) {
    return out({
      kind: "review_estimate",
      reasons: ["high_throughout_not_fatty"],
      sensitive: true,
    });
  }

  // Rule 4 — it went well (or only an early peak): same grams as last time.
  const keepReasons: AdjustmentReason[] = [];
  if (outcomes.in_target * 2 > n) keepReasons.push("went_well");
  else if (outcomes.early_high > 0) keepReasons.push("early_peak");
  if (keepReasons.length === 0) keepReasons.push("mixed_results");
  return out({
    kind: "keep",
    reasons: keepReasons,
    suggested_carbs_g: base === null ? null : { min: base, max: base },
  });
}
