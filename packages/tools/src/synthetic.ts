/**
 * Synthetic, deterministic data source for the admin playground (ADR-0022).
 * It implements the same DataSource contract as SupabaseDataSource, so the
 * tools run unchanged, but every value is invented: no real person's data is
 * ever read or sent to an LLM provider from the playground (CLAUDE.md).
 *
 * Values depend only on the timestamp (hash-based noise on a 5-minute grid),
 * so the same instant gives the same reading across requests and the
 * conversation stays coherent while `now` moves forward.
 */

import {
  MINUTE_MS,
  type DeviceEvent,
  type InsulinEvent,
  type MealAnnotation,
  type PumpSnapshot,
  type Reading,
  type StatusSample,
} from "@cd/analytics";
import {
  annotationRef,
  parseAnnotationRef,
  type CarelinkMetrics,
  type ContextTag,
  type DataSource,
  type DeleteResult,
  type Meal,
  type NewContextTag,
  type NewMealAnnotation,
  type Profile,
  type StatusSnapshot,
  type SyncInfo,
  type TouchResult,
} from "./data";

const STEP = 5 * MINUTE_MS;
const HOUR = 60 * MINUTE_MS;
const DAY = 24 * HOUR;
/** Synthetic person lives in Chile; a fixed -03:00 offset is enough for invented data. */
const OFFSET_MS = -3 * HOUR;

/** Deterministic pseudo-random number in [0, 1) from integers (no global state). */
export function hash01(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 0x85ebca6b);
    h = Math.imul(h ^ Math.floor(x / 4294967296), 0xc2b2ae35);
    h ^= h >>> 16;
  }
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

interface DayPlan {
  meals: Meal[];
  /** Night with a mild low around 03:00. */
  lowNight: boolean;
  /** Sensor gap start (local day start + offset), or null. */
  gapStart: number | null;
  /** Manual-mode window start, or null. */
  manualStart: number | null;
}

const MEAL_SLOTS: readonly { hour: number; carbs: [number, number] }[] = [
  { hour: 8, carbs: [30, 55] },
  { hour: 13.5, carbs: [45, 80] },
  { hour: 20.5, carbs: [40, 75] },
];

/** Start (UTC ms) of the local day that contains `ts`. */
function localDayStart(ts: number): number {
  return Math.floor((ts + OFFSET_MS) / DAY) * DAY - OFFSET_MS;
}

function planFor(dayStart: number): DayPlan {
  const d = Math.round(dayStart / DAY);
  const meals = MEAL_SLOTS.map((slot, i) => {
    const shift = (hash01(d, i, 1) - 0.5) * 90 * MINUTE_MS;
    const [lo, hi] = slot.carbs;
    const ts = Math.round((dayStart + slot.hour * HOUR + shift) / STEP) * STEP;
    return { ts, carbsG: Math.round(lo + hash01(d, i, 2) * (hi - lo)) };
  });
  return {
    meals,
    lowNight: hash01(d, 7) < 0.25,
    gapStart: hash01(d, 8) < 0.12 ? dayStart + (10 + Math.floor(hash01(d, 9) * 8)) * HOUR : null,
    manualStart:
      hash01(d, 10) < 0.15 ? dayStart + (11 + Math.floor(hash01(d, 11) * 6)) * HOUR : null,
  };
}

/** Meal response: gamma-like curve, peak ~60-75 min after eating, back in ~3 h. */
function mealEffect(dt: number, carbs: number, d: number): number {
  if (dt < 0 || dt > 4 * HOUR) return 0;
  const t = dt / HOUR;
  const peak = carbs * (1.3 + hash01(d, carbs) * 0.9);
  return peak * (t / 1.1) * Math.exp(1 - t / 1.1) * (t < 3.5 ? 1 : (4 - t) / 0.5);
}

function glucoseAt(ts: number): number | null {
  const dayStart = localDayStart(ts);
  const plan = planFor(dayStart);
  if (plan.gapStart !== null && ts >= plan.gapStart && ts < plan.gapStart + 2 * HOUR) return null;
  const d = Math.round(dayStart / DAY);
  const hour = (ts - dayStart) / HOUR;
  let g = 118 + (hash01(d, 3) - 0.5) * 20;
  g += 22 * Math.exp(-((hour - 6.5) ** 2) / 3); // dawn phenomenon
  g += 9 * Math.sin((2 * Math.PI * hour) / 7 + hash01(d, 4) * 6);
  for (const plan2 of [planFor(dayStart - DAY), plan]) {
    for (const m of plan2.meals) g += mealEffect(ts - m.ts, m.carbsG, d);
  }
  if (plan.lowNight) g -= 70 * Math.exp(-((hour - 3) ** 2) / 0.8);
  g += (hash01(Math.round(ts / STEP), 5) - 0.5) * 10;
  return Math.max(40, Math.min(400, Math.round(g)));
}

/** Some dinners come with a note, as a person would log them. */
const DINNER_NOTES: readonly { description: string; highFatProtein: boolean }[] = [
  { description: "Pizza con amigos", highFatProtein: true },
  { description: "Pastas con salsa de tomate", highFatProtein: false },
  { description: "Asado con ensalada y pan", highFatProtein: true },
  { description: "Sushi", highFatProtein: false },
];

/** Deterministic 8-hex-digit id prefix (refs only need those, ADR-0013). */
function fakeUuid(...xs: number[]): string {
  const hex = Math.floor(hash01(...xs) * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  return `${hex}-0000-4000-8000-000000000000`;
}

const TRENDS = ["DOWN_DOUBLE", "DOWN", "NONE", "UP", "UP_DOUBLE"] as const;

export class SyntheticDataSource implements DataSource {
  readonly #now: number;
  readonly #first: number;
  /** Annotations written during this request only: nothing is ever stored. */
  readonly #addedMeals: MealAnnotation[] = [];
  readonly #addedTags: ContextTag[] = [];
  readonly #deleted = new Set<string>();
  /** Highlights told during this request only (the playground stores nothing). */
  readonly #insightLog = new Map<string, number>();
  #seq = 0;
  /** The fictional person changes the set every 3 days; changeable during this request only. */
  #setDays: number | null = 3;

  /** @param now current time (epoch ms) @param days history length kept by the fake service */
  constructor(now: number, days = 90) {
    this.#now = Math.floor(now / STEP) * STEP - STEP;
    this.#first = localDayStart(this.#now - days * DAY);
  }

  #slots(start: number, end: number): number[] {
    const from = Math.max(Math.ceil(start / STEP) * STEP, this.#first);
    const to = Math.min(end, this.#now + 1);
    const out: number[] = [];
    for (let t = from; t < to; t += STEP) out.push(t);
    return out;
  }

  #mealsIn(start: number, end: number): Meal[] {
    const out: Meal[] = [];
    for (let day = localDayStart(Math.max(start, this.#first)); day < end; day += DAY) {
      for (const m of planFor(day).meals)
        if (m.ts >= start && m.ts < end && m.ts >= this.#first && m.ts <= this.#now) out.push(m);
    }
    return out;
  }

  async profile(): Promise<Profile> {
    return {
      timezone: "America/Santiago",
      targetLow: 70,
      targetHigh: 180,
      infusionSetChangeDays: this.#setDays,
    };
  }

  async syncInfo(): Promise<SyncInfo> {
    return { status: "ok", lastSyncedAt: this.#now };
  }

  async touch(): Promise<TouchResult> {
    return { requested: false };
  }

  async readings(start: number, end: number): Promise<Reading[]> {
    const out: Reading[] = [];
    for (const ts of this.#slots(start, end)) {
      const mgDl = glucoseAt(ts);
      if (mgDl !== null) out.push({ ts, mgDl });
    }
    return out;
  }

  async latestReading(): Promise<Reading | null> {
    const recent = await this.readings(this.#now - 3 * HOUR, this.#now + 1);
    return recent.at(-1) ?? null;
  }

  async firstReadingAt(): Promise<number | null> {
    return this.#first;
  }

  async insulin(start: number, end: number): Promise<InsulinEvent[]> {
    const out: InsulinEvent[] = [];
    for (const ts of this.#slots(start, end)) {
      const g = glucoseAt(ts) ?? 140;
      const base = 0.04 + Math.max(0, g - 110) / 2500;
      out.push({
        ts,
        kind: "auto_basal",
        units: Math.round((base + hash01(ts / STEP, 6) * 0.03) * 100) / 100,
      });
      if (g > 190 && hash01(ts / STEP, 12) < 0.08) {
        out.push({
          ts,
          kind: "auto_correction",
          units: Math.round((0.3 + hash01(ts / STEP, 13) * 0.9) * 10) / 10,
        });
      }
    }
    for (const m of this.#mealsIn(start, end)) {
      out.push({ ts: m.ts, kind: "manual_bolus", units: Math.round((m.carbsG / 11) * 10) / 10 });
    }
    return out.sort((a, b) => a.ts - b.ts);
  }

  async deviceEvents(start: number, end: number): Promise<DeviceEvent[]> {
    const out: DeviceEvent[] = [];
    for (let day = localDayStart(Math.max(start, this.#first)); day < end; day += DAY) {
      if (!planFor(day).lowNight) continue;
      const ts = day + 2.75 * HOUR;
      if (ts >= start && ts < end && ts <= this.#now) {
        out.push({ ts, kind: "low_glucose_suspend", suspended: true });
        out.push({ ts: ts + 30 * MINUTE_MS, kind: "low_glucose_suspend", suspended: false });
      }
    }
    return out.filter((e) => e.ts >= start && e.ts < end && e.ts <= this.#now);
  }

  async meals(start: number, end: number): Promise<Meal[]> {
    return this.#mealsIn(start, end);
  }

  async snapshots(start: number, end: number): Promise<PumpSnapshot[]> {
    const out: PumpSnapshot[] = [];
    const from = Math.ceil((start - 35 * MINUTE_MS) / (15 * MINUTE_MS)) * 15 * MINUTE_MS;
    for (
      let t = Math.max(from, this.#first);
      t < Math.min(end, this.#now + 1);
      t += 15 * MINUTE_MS
    ) {
      const m = planFor(localDayStart(t)).manualStart;
      const manual = m !== null && t >= m && t < m + 2 * HOUR;
      out.push({ capturedAt: t, shieldState: manual ? "MANUAL" : "AUTO_BASAL" });
    }
    return out;
  }

  async latestSnapshot(): Promise<StatusSnapshot | null> {
    const latest = await this.latestReading();
    const prev = latest ? glucoseAt(latest.ts - 3 * STEP) : null;
    const delta = latest && prev !== null ? (latest.mgDl - prev) / 15 : 0;
    const trend = TRENDS[Math.max(0, Math.min(4, Math.round(delta) + 2))] ?? "NONE";
    const n = this.#now / STEP;
    return {
      capturedAt: this.#now,
      lastSgMgDl: latest?.mgDl ?? null,
      lastSgAt: latest?.ts ?? null,
      lastSgTrend: trend,
      activeInsulinUnits: Math.round(hash01(n, 20) * 30) / 10,
      shieldState: "AUTO_BASAL",
      readinessState: null,
      sensorState: "SG_NORMAL",
      sensorRemainingMin: Math.round(hash01(Math.floor(n / 288), 21) * 10080),
      reservoirUnits: Math.round(40 + hash01(Math.floor(n / 288), 22) * 200),
      reservoirPct: null,
      pumpBatteryPct: 25 + Math.round(hash01(Math.floor(n / 288), 23) * 75),
      pumpSuspended: false,
      pumpCommOk: true,
      conduitBatteryPct: 60,
      conduitInRange: true,
    };
  }

  async latestCarelinkMetrics(): Promise<CarelinkMetrics | null> {
    const day = await this.readings(this.#now - DAY, this.#now + 1);
    if (day.length === 0) return null;
    const pct = (f: (r: Reading) => boolean) =>
      Math.round((day.filter(f).length / day.length) * 100);
    return {
      capturedAt: this.#now,
      timeInRangePct: pct((r) => r.mgDl >= 70 && r.mgDl <= 180),
      averageSg: Math.round(day.reduce((s, r) => s + r.mgDl, 0) / day.length),
      belowPct: pct((r) => r.mgDl < 70),
      abovePct: pct((r) => r.mgDl > 180),
    };
  }

  async statusHistory(start: number, end: number): Promise<StatusSample[]> {
    const out: StatusSample[] = [];
    const from = Math.max(Math.ceil(start / HOUR) * HOUR, this.#first);
    for (let t = from; t < Math.min(end, this.#now + 1); t += HOUR) {
      // Sensor changed every 7 days, reservoir refilled every 3 days.
      const sensorAge = (t - this.#first) % (7 * DAY);
      const resAge = (t - this.#first) % (3 * DAY);
      out.push({
        capturedAt: t,
        sensorRemainingMin: Math.round((7 * DAY - sensorAge) / MINUTE_MS),
        reservoirUnits: Math.max(5, Math.round(180 - (resAge / DAY) * 52)),
      });
    }
    return out;
  }

  async mealAnnotations(start: number, end: number): Promise<MealAnnotation[]> {
    const seeded: MealAnnotation[] = [];
    for (const m of this.#mealsIn(start, end)) {
      const hour = (m.ts - localDayStart(m.ts)) / HOUR;
      if (hour < 18 || hash01(m.ts, 30) >= 0.35) continue;
      const note = DINNER_NOTES[Math.floor(hash01(m.ts, 31) * DINNER_NOTES.length)];
      if (!note) continue;
      seeded.push({
        ref: annotationRef("meal", fakeUuid(m.ts, 32)),
        ts: m.ts,
        description: note.description,
        carbsEstimateG: m.carbsG,
        highFatProtein: note.highFatProtein,
        source: "user",
      });
    }
    return [...seeded, ...this.#addedMeals]
      .filter((a) => a.ts >= start && a.ts < end && !this.#deleted.has(a.ref))
      .sort((a, b) => a.ts - b.ts);
  }

  async contextTags(start: number, end: number): Promise<ContextTag[]> {
    const seeded: ContextTag[] = [];
    for (let day = localDayStart(Math.max(start, this.#first)); day < end; day += DAY) {
      if (hash01(Math.round(day / DAY), 40) >= 0.25) continue;
      const startAt = day + 18.5 * HOUR;
      if (startAt > this.#now) continue;
      seeded.push({
        ref: annotationRef("context_tag", fakeUuid(day, 41)),
        kind: "exercise",
        startAt,
        endAt: startAt + HOUR,
        note: "Trote",
      });
    }
    return [...seeded, ...this.#addedTags].filter(
      (t) => t.startAt < end && (t.endAt ?? t.startAt) >= start && !this.#deleted.has(t.ref),
    );
  }

  async insertMealAnnotation(a: NewMealAnnotation): Promise<string> {
    const ref = annotationRef("meal", fakeUuid(this.#now, 50, ++this.#seq));
    this.#addedMeals.push({ ref, ...a });
    return ref;
  }

  async insertContextTag(t: NewContextTag): Promise<string> {
    const ref = annotationRef("context_tag", fakeUuid(this.#now, 51, ++this.#seq));
    this.#addedTags.push({ ref, ...t });
    return ref;
  }

  async deleteAnnotation(ref: string): Promise<DeleteResult> {
    const p = parseAnnotationRef(ref);
    if (!p || this.#deleted.has(ref)) return "not_found";
    // Added annotations may be timed at "now" or later; seeded ones are in the history.
    const window = [this.#first, this.#now + 1] as const;
    const exists =
      p.kind === "meal"
        ? this.#addedMeals.some((a) => a.ref === ref) ||
          (await this.mealAnnotations(...window)).some((a) => a.ref === ref)
        : this.#addedTags.some((t) => t.ref === ref) ||
          (await this.contextTags(...window)).some((t) => t.ref === ref);
    if (!exists) return "not_found";
    this.#deleted.add(ref);
    return "deleted";
  }

  async deliveredInsights(keys: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const k of keys) {
      const at = this.#insightLog.get(k);
      if (at !== undefined) out.set(k, at);
    }
    return out;
  }

  async markInsightsDelivered(keys: readonly string[], at: number): Promise<void> {
    for (const k of keys) this.#insightLog.set(k, at);
  }

  async setInfusionSetChangeDays(days: number | null): Promise<void> {
    this.#setDays = days;
  }
}
