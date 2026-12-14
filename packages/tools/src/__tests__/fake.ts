/** In-memory DataSource with synthetic data (never real data, CLAUDE.md). */

import type { DeviceEvent, InsulinEvent, PumpSnapshot, Reading } from "@cd/analytics";
import type {
  CarelinkMetrics,
  DataSource,
  Meal,
  Profile,
  StatusSnapshot,
  SyncInfo,
  TouchResult,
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
