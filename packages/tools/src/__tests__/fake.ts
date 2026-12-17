/** In-memory DataSource with synthetic data (never real data, CLAUDE.md). */

import type {
  DeviceEvent,
  InsulinEvent,
  MealAnnotation,
  PumpSnapshot,
  Reading,
  StatusSample,
} from "@cd/analytics";
import {
  annotationRef,
  parseAnnotationRef,
  type CarelinkMetrics,
  type ContextTag,
  type DataSource,
  type DeleteResult,
  type NewContextTag,
  type NewMealAnnotation,
  type Meal,
  type Profile,
  type StatusSnapshot,
  type SyncInfo,
  type TouchResult,
} from "../data";
import type { ToolContext } from "../registry";

/** 2026-12-13 12:00 in Santiago (-03). */
export const NOW = Date.UTC(2026, 11, 13, 15, 0);
export const MIN = 60_000;

const within = <T extends { ts: number }>(xs: T[], s: number, e: number) =>
  xs.filter((x) => x.ts >= s && x.ts < e);

export class FakeData implements DataSource {
  profileValue: Profile = { timezone: "America/Santiago", targetLow: 70, targetHigh: 180 };
  sync: SyncInfo = { status: "ok", lastSyncedAt: NOW - 10 * MIN };
  readingsList: Reading[] = [];
  insulinList: InsulinEvent[] = [];
  deviceList: DeviceEvent[] = [];
  mealList: Meal[] = [];
  snapList: PumpSnapshot[] = [];
  status: StatusSnapshot | null = null;
  carelink: CarelinkMetrics | null = null;
  touches: boolean[] = [];
  statusList: StatusSample[] = [];
  annotations: MealAnnotation[] = [];
  tags: ContextTag[] = [];
  insightLog = new Map<string, number>();
  private seq = 0;
  /** What the worker does after a requested sync (simulated). */
  onSync: (() => void) | null = null;

  async profile() {
    return this.profileValue;
  }
  async syncInfo() {
    return { ...this.sync };
  }
  async touch(requestSync: boolean): Promise<TouchResult> {
    this.touches.push(requestSync);
    if (requestSync && this.onSync) this.onSync();
    return { requested: requestSync };
  }
  async readings(s: number, e: number) {
    return within(this.readingsList, s, e);
  }
  async latestReading() {
    return [...this.readingsList].sort((a, b) => b.ts - a.ts)[0] ?? null;
  }
  async firstReadingAt() {
    return this.readingsList.reduce<number | null>(
      (m, r) => (m === null || r.ts < m ? r.ts : m),
      null,
    );
  }
  async insulin(s: number, e: number) {
    return within(this.insulinList, s, e);
  }
  async deviceEvents(s: number, e: number) {
    return within(this.deviceList, s, e);
  }
  async meals(s: number, e: number) {
    return within(this.mealList, s, e);
  }
  async snapshots(s: number, e: number) {
    return this.snapList.filter((x) => x.capturedAt >= s - 35 * MIN && x.capturedAt < e);
  }
  async latestSnapshot() {
    return this.status;
  }
  async latestCarelinkMetrics() {
    return this.carelink;
  }
  async statusHistory(s: number, e: number) {
    return this.statusList.filter((x) => x.capturedAt >= s && x.capturedAt < e);
  }
  async mealAnnotations(s: number, e: number) {
    return within(this.annotations, s, e);
  }
  async contextTags(s: number, e: number) {
    return this.tags.filter((t) => t.startAt < e && (t.endAt ?? t.startAt) >= s);
  }
  /** Synthetic UUID-like ids: 8 hex digits are enough for the refs. */
  private nextId(): string {
    this.seq++;
    return `${this.seq.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  }
  async insertMealAnnotation(a: NewMealAnnotation) {
    const ref = annotationRef("meal", this.nextId());
    this.annotations.push({ ref, ...a });
    return ref;
  }
  async insertContextTag(t: NewContextTag) {
    const ref = annotationRef("context_tag", this.nextId());
    this.tags.push({ ref, ...t });
    return ref;
  }
  async deleteAnnotation(ref: string): Promise<DeleteResult> {
    const p = parseAnnotationRef(ref);
    if (!p) return "not_found";
    if (p.kind === "meal") {
      const before = this.annotations.length;
      this.annotations = this.annotations.filter((a) => a.ref !== ref);
      return before === this.annotations.length ? "not_found" : "deleted";
    }
    const before = this.tags.length;
    this.tags = this.tags.filter((t) => t.ref !== ref);
    return before === this.tags.length ? "not_found" : "deleted";
  }
  async deliveredInsights(keys: readonly string[]) {
    const out = new Map<string, number>();
    for (const k of keys) {
      const at = this.insightLog.get(k);
      if (at !== undefined) out.set(k, at);
    }
    return out;
  }
  async markInsightsDelivered(keys: readonly string[], at: number) {
    for (const k of keys) this.insightLog.set(k, at);
  }
  async setInfusionSetChangeDays(days: number | null) {
    this.profileValue = { ...this.profileValue, infusionSetChangeDays: days };
  }
}

/** Synthetic day: a sine-like curve plus one 20-min dip below 70 at 03:00 local. */
export function syntheticDays(days: number, end = NOW): Reading[] {
  const out: Reading[] = [];
  const start = end - days * 24 * 60 * MIN;
  for (let t = start; t < end; t += 5 * MIN) {
    const hourLocal = ((((t - 3 * 60 * MIN) / (60 * MIN)) % 24) + 24) % 24;
    let v = Math.round(140 + 50 * Math.sin((hourLocal / 24) * 2 * Math.PI));
    if (hourLocal >= 3 && hourLocal < 3 + 20 / 60) v = 62;
    out.push({ ts: t, mgDl: Math.max(40, Math.min(400, v)) });
  }
  return out;
}

export function ctxFor(data: FakeData, now = NOW): ToolContext & { slept: number } {
  const ctx = {
    data,
    slept: 0,
    now: () => now + ctx.slept,
    sleep: async (ms: number) => {
      ctx.slept += ms;
    },
  };
  return ctx;
}
