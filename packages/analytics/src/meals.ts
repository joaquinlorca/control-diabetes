/**
 * Meals: link a user's meal annotation to the pump's MEAL marker and manual
 * bolus, measure the post-meal glucose response, classify high-fat/protein
 * meals and find similar meals (ADR-0013, ADR-0020). Descriptive only: the
 * carb-adjustment rules live in carbs.ts.
 */

import { findEvents } from "./events";
import { inWindow, round, READING_INTERVAL_MS, type Reading, type TargetRange } from "./glucose";
import type { InsulinEvent } from "./pump";
import { HOUR_MS, MINUTE_MS } from "./time";

export interface MealMarker {
  ts: number;
  carbsG: number;
}

export interface MealAnnotation {
  ref: string;
  ts: number;
  description: string;
  carbsEstimateG: number | null;
  /** Set by the user or Claude (photo/description); null = unknown. */
  highFatProtein: boolean | null;
  source: "user" | "claude_vision";
}

// ---------------------------------------------------------------------------
// Post-meal windows (ADR-0020)
// ---------------------------------------------------------------------------

/** Standard post-meal window. */
export const MEAL_WINDOW_MIN = 180;
/** High-fat/protein meals: their effect can last 5-6 h (ADR-0020). */
export const FATTY_MEAL_WINDOW_MIN = 360;
/** "Late" part of the response starts here. */
export const LATE_RESPONSE_START_MIN = 180;

// ---------------------------------------------------------------------------
// Text normalization and high-fat classification
// ---------------------------------------------------------------------------

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Very small Spanish stemmer: plural endings only ("pizzas" -> "pizza"). */
function stem(token: string): string {
  if (token.length > 4 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

const STOPWORDS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "un",
  "una",
  "unos",
  "unas",
  "con",
  "y",
  "en",
  "al",
  "a",
  "o",
  "por",
  "para",
  "mi",
  "me",
  "que",
  "comi",
  "comer",
  "voy",
  "pedazo",
  "pedazos",
  "trozo",
  "trozos",
  "porcion",
  "porciones",
  "plato",
  "media",
  "medio",
]);

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map(stem);
}

/**
 * Foods usually high in fat and/or protein (normalized, stemmed). Only a
 * fallback when the annotation does not say it explicitly (ADR-0020).
 */
export const HIGH_FAT_KEYWORDS: readonly string[] = [
  "pizza",
  "hamburguesa",
  "burger",
  "frita",
  "frito",
  "fritura",
  "papas fritas",
  "asado",
  "parrilla",
  "parrillada",
  "churrasco",
  "chorrillana",
  "lasana",
  "lasagna",
  "carbonara",
  "alfredo",
  "empanada",
  "completo",
  "hot dog",
  "choripan",
  "salchicha",
  "tocino",
  "bacon",
  "pollo frito",
  "nugget",
  "tempura",
  "nacho",
  "queso fundido",
  "fondue",
  "raclette",
  "helado",
  "donut",
  "dona",
  "croissant",
  "kfc",
  "mcdonald",
  "barro luco",
  "chacarero",
  "lomito",
  "costilla",
  "torta",
  "pastel",
  "mayonesa",
  "crema",
].map((k) => k.split(" ").map(stem).join(" "));

export type FatBasis = "annotation" | "keywords" | "default";

export function classifyHighFat(
  description: string,
  flag: boolean | null,
): { high_fat_protein: boolean; basis: FatBasis } {
  if (flag !== null) return { high_fat_protein: flag, basis: "annotation" };
  const text = ` ${tokens(description).join(" ")} `;
  const hit = HIGH_FAT_KEYWORDS.some((k) => text.includes(` ${k} `));
  return hit
    ? { high_fat_protein: true, basis: "keywords" }
    : { high_fat_protein: false, basis: "default" };
}

/**
 * Similar meals: every query token must appear in the description (stemmed,
 * accent-insensitive). Most recent first.
 */
export function findSimilarMeals<T extends { description: string; ts: number }>(
  query: string,
  meals: readonly T[],
  limit = 5,
): T[] {
  const q = tokens(query);
  if (q.length === 0) return [];
  return meals
    .filter((m) => {
      const ts = new Set(tokens(m.description));
      return q.every((t) => ts.has(t));
    })
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Annotation <-> pump marker <-> bolus
// ---------------------------------------------------------------------------

/** The annotation time is approximate (told after eating): wide match. */
export const MARKER_MATCH_MS = 60 * MINUTE_MS;
/** Manual bolus for a meal: from 30 min before to 60 min after the meal time. */
export const BOLUS_BEFORE_MS = 30 * MINUTE_MS;
export const BOLUS_AFTER_MS = 60 * MINUTE_MS;

export function nearestMarker(
  markers: readonly MealMarker[],
  ts: number,
  maxMs = MARKER_MATCH_MS,
): MealMarker | null {
  let best: MealMarker | null = null;
  for (const m of markers) {
    const d = Math.abs(m.ts - ts);
    if (d <= maxMs && (best === null || d < Math.abs(best.ts - ts))) best = m;
  }
  return best;
}

export function nearestBolus(insulin: readonly InsulinEvent[], ts: number): InsulinEvent | null {
  let best: InsulinEvent | null = null;
  for (const e of insulin) {
    if (e.kind !== "manual_bolus") continue;
    if (e.ts < ts - BOLUS_BEFORE_MS || e.ts > ts + BOLUS_AFTER_MS) continue;
    if (best === null || Math.abs(e.ts - ts) < Math.abs(best.ts - ts)) best = e;
  }
  return best;
}

export interface MealLink {
  /** Reference time for the response: pump marker if found, else the annotation. */
  meal_ts: number;
  marker: MealMarker | null;
  bolus: InsulinEvent | null;
  /** bolus.ts - meal time, minutes (negative = bolus before eating). */
  bolus_offset_min: number | null;
}

/**
 * Links a meal time (annotation) to the nearest MEAL marker and the manual
 * bolus around it. The pump marker is the more precise time; the bolus offset
 * is measured against the annotation (when the person says they ate).
 */
export function linkMeal(
  annotationTs: number | null,
  markers: readonly MealMarker[],
  insulin: readonly InsulinEvent[],
  markerTs?: number,
): MealLink {
  const marker =
    markerTs !== undefined
      ? (markers.find((m) => m.ts === markerTs) ?? null)
      : annotationTs === null
        ? null
        : nearestMarker(markers, annotationTs);
  const mealTs = marker?.ts ?? annotationTs ?? 0;
  const bolus = nearestBolus(insulin, mealTs);
  const eatenAt = annotationTs ?? mealTs;
  return {
    meal_ts: mealTs,
    marker,
    bolus,
    bolus_offset_min: bolus ? Math.round((bolus.ts - eatenAt) / MINUTE_MS) : null,
  };
}

// ---------------------------------------------------------------------------
// Post-meal response
// ---------------------------------------------------------------------------

export type MealOutcome =
  "in_target" | "early_high" | "late_high" | "high_throughout" | "hypo" | "insufficient_data";

export interface CurvePoint {
  minutes_after: number;
  mg_dl: number | null;
}

export interface MealResponse {
  window_min: number;
  window_complete: boolean;
  coverage_pct: number;
  baseline_mg_dl: number | null;
  peak_mg_dl: number | null;
  peak_minutes_after: number | null;
  rise_mg_dl: number | null;
  min_mg_dl: number | null;
  end_mg_dl: number | null;
  went_above_range: boolean;
  /** Minutes after the meal until back in range (>= 15 min) after the peak; null if not within the window. */
  back_in_range_minutes_after: number | null;
  minutes_above_range: number;
  late_minutes_above_range: number;
  late_max_mg_dl: number | null;
  hypo_events: number;
  hypo_nadir_mg_dl: number | null;
  auto_corrections: { count: number; units: number; late_count: number };
  extra_manual_boluses: number;
  curve: CurvePoint[];
  outcome: MealOutcome;
}

export interface MealResponseOptions {
  windowMin: number;
  range: TargetRange;
  /** Curve resolution in minutes. */
  stepMin?: number;
  /** Instant the data ends (now); defaults to +Infinity. */
  now?: number;
  /** Bolus linked to the meal (excluded from "extra" boluses). */
  mealBolusTs?: number | null;
}

/** Minimum coverage of the window to classify the outcome (consensus: 70 %). */
const MIN_WINDOW_COVERAGE = 70;
/** Sustained above range in the late part (>= 3 h) to call it a late high. */
export const LATE_HIGH_MIN = 60;
/** Above range for at least half of the window = high throughout. */
const HIGH_THROUGHOUT_SHARE = 0.5;

function sampleAt(rs: readonly Reading[], t: number): number | null {
  let best: Reading | null = null;
  for (const r of rs) {
    const d = Math.abs(r.ts - t);
    if (d <= 7.5 * MINUTE_MS && (best === null || d < Math.abs(best.ts - t))) best = r;
  }
  return best ? best.mgDl : null;
}

export function mealResponse(
  readings: readonly Reading[],
  insulin: readonly InsulinEvent[],
  mealTs: number,
  opts: MealResponseOptions,
): MealResponse {
  const step = opts.stepMin ?? 15;
  const windowEnd = mealTs + opts.windowMin * MINUTE_MS;
  const end = Math.min(windowEnd, opts.now ?? Infinity);
  const lateStart = mealTs + LATE_RESPONSE_START_MIN * MINUTE_MS;
  const rs = inWindow(readings, mealTs, end);
  const high = opts.range.high;

  const before = inWindow(readings, mealTs - 20 * MINUTE_MS, mealTs + 5 * MINUTE_MS);
  const baseline = before.length ? before[before.length - 1]!.mgDl : null; // eslint-disable-line @typescript-eslint/no-non-null-assertion

  let peak: Reading | null = null;
  let min: number | null = null;
  for (const r of rs) {
    if (peak === null || r.mgDl > peak.mgDl) peak = r;
    min = min === null ? r.mgDl : Math.min(min, r.mgDl);
  }
  const above = rs.filter((r) => r.mgDl > high);
  const lateAbove = above.filter((r) => r.ts >= lateStart);
  const lateReadings = rs.filter((r) => r.ts >= lateStart);

  // Back in range: after the peak (if it went above range), the first run of
  // >= 3 consecutive readings (15 min) at or below the upper limit.
  let backAt: number | null = null;
  if (peak && peak.mgDl > high) {
    let run = 0;
    let runStart = 0;
    for (const r of rs) {
      if (r.ts <= peak.ts) continue;
      if (r.mgDl <= high) {
        if (run === 0) runStart = r.ts;
        if (++run >= 3) {
          backAt = runStart;
          break;
        }
      } else run = 0;
    }
  }

  const hypos = findEvents(rs, mealTs, end, { type: "hypo", threshold: opts.range.low });
  const autos = inWindow(insulin, mealTs, end).filter((e) => e.kind === "auto_correction");
  const extras = inWindow(insulin, mealTs + 5 * MINUTE_MS, end).filter(
    (e) => e.kind === "manual_bolus" && e.ts !== opts.mealBolusTs,
  );

  const expected = Math.max(1, Math.floor((end - mealTs) / READING_INTERVAL_MS));
  const coverage = Math.min(100, (rs.length / expected) * 100);

  const curve: CurvePoint[] = [];
  for (let m = 0; m <= opts.windowMin; m += step) {
    const t = mealTs + m * MINUTE_MS;
    curve.push({ minutes_after: m, mg_dl: t <= end ? sampleAt(rs, t) : null });
  }

  const minutesAbove = above.length * 5;
  const lateMinutesAbove = lateAbove.length * 5;
  const complete = windowEnd <= (opts.now ?? Infinity);
  const hypoSeen = hypos.length > 0 || (min !== null && min < 54);

  let outcome: MealOutcome;
  if (hypoSeen) outcome = "hypo";
  else if (coverage < MIN_WINDOW_COVERAGE || rs.length === 0) outcome = "insufficient_data";
  else if (
    minutesAbove >= HIGH_THROUGHOUT_SHARE * opts.windowMin &&
    lateMinutesAbove < LATE_HIGH_MIN
  )
    outcome = "high_throughout";
  else if (opts.windowMin > LATE_RESPONSE_START_MIN && lateMinutesAbove >= LATE_HIGH_MIN)
    outcome = "late_high";
  else if (minutesAbove >= HIGH_THROUGHOUT_SHARE * opts.windowMin) outcome = "high_throughout";
  else if (above.length && peak && peak.ts - mealTs <= 2 * HOUR_MS) outcome = "early_high";
  else outcome = "in_target";
  // A window still in progress cannot show the late part yet.
  if (!complete && outcome !== "hypo" && outcome !== "late_high") outcome = "insufficient_data";

  return {
    window_min: opts.windowMin,
    window_complete: complete,
    coverage_pct: round(coverage),
    baseline_mg_dl: baseline,
    peak_mg_dl: peak?.mgDl ?? null,
    peak_minutes_after: peak ? Math.round((peak.ts - mealTs) / MINUTE_MS) : null,
    rise_mg_dl: peak && baseline !== null ? peak.mgDl - baseline : null,
    min_mg_dl: min,
    end_mg_dl: rs.length ? rs[rs.length - 1]!.mgDl : null, // eslint-disable-line @typescript-eslint/no-non-null-assertion
    went_above_range: above.length > 0,
    back_in_range_minutes_after: backAt === null ? null : Math.round((backAt - mealTs) / MINUTE_MS),
    minutes_above_range: minutesAbove,
    late_minutes_above_range: lateMinutesAbove,
    late_max_mg_dl: lateReadings.length ? Math.max(...lateReadings.map((r) => r.mgDl)) : null,
    hypo_events: hypos.length,
    hypo_nadir_mg_dl: hypos.length ? Math.min(...hypos.map((h) => h.extreme_mg_dl)) : null,
    auto_corrections: {
      count: autos.length,
      units: round(
        autos.reduce((a, e) => a + e.units, 0),
        2,
      ),
      late_count: autos.filter((e) => e.ts >= lateStart).length,
    },
    extra_manual_boluses: extras.length,
    curve,
    outcome,
  };
}
