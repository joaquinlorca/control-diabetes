/**
 * Data access contract for the tools. Implementations run with the end user's
 * JWT (RLS applies, ADR-0006/0016): they can only ever see that user's rows.
 * All timestamps are epoch ms (UTC).
 */

import type { DeviceEvent, InsulinEvent, PumpSnapshot, Reading } from "@cd/analytics";

export type SyncStatus =
  "pending" | "ok" | "error" | "needs_relogin" | "revoked" | "paused" | "unknown";

export interface Profile {
  timezone: string;
  targetLow: number;
  targetHigh: number;
}

export interface SyncInfo {
  status: SyncStatus;
  lastSyncedAt: number | null;
}

export interface StatusSnapshot {
  capturedAt: number;
  lastSgMgDl: number | null;
  lastSgAt: number | null;
  lastSgTrend: string | null;
  activeInsulinUnits: number | null;
  shieldState: string | null;
  readinessState: string | null;
  sensorState: string | null;
  sensorRemainingMin: number | null;
  reservoirUnits: number | null;
  reservoirPct: number | null;
  pumpBatteryPct: number | null;
  pumpSuspended: boolean | null;
  pumpCommOk: boolean | null;
  conduitBatteryPct: number | null;
  conduitInRange: boolean | null;
}

export interface CarelinkMetrics {
  capturedAt: number;
  timeInRangePct: number | null;
  averageSg: number | null;
  belowPct: number | null;
  abovePct: number | null;
}

export interface Meal {
  ts: number;
  carbsG: number;
}

export interface TouchResult {
  requested: boolean;
}

export interface DataSource {
  profile(): Promise<Profile>;
  syncInfo(): Promise<SyncInfo>;
  /** Records MCP activity; optionally asks the worker for a fresh sync (ADR-0019). */
  touch(requestSync: boolean): Promise<TouchResult>;
  readings(start: number, end: number): Promise<Reading[]>;
  latestReading(): Promise<Reading | null>;
  /** Oldest stored reading (start of the history kept by the service), or null. */
  firstReadingAt(): Promise<number | null>;
  insulin(start: number, end: number): Promise<InsulinEvent[]>;
  deviceEvents(start: number, end: number): Promise<DeviceEvent[]>;
  meals(start: number, end: number): Promise<Meal[]>;
  /** Shield-state samples in [start - 35 min, end), so the state at `start` is known. */
  snapshots(start: number, end: number): Promise<PumpSnapshot[]>;
  latestSnapshot(): Promise<StatusSnapshot | null>;
  latestCarelinkMetrics(): Promise<CarelinkMetrics | null>;
}
