/**
 * Data access contract for the tools. Implementations run with the end user's
 * JWT (RLS applies, ADR-0006/0016): they can only ever see that user's rows.
 * All timestamps are epoch ms (UTC).
 */

import type {
  DeviceEvent,
  InsulinEvent,
  MealAnnotation,
  PumpSnapshot,
  Reading,
  StatusSample,
} from "@cd/analytics";
import type { CONTEXT_TAG_KINDS } from "@cd/schemas";

export type SyncStatus =
  "pending" | "ok" | "error" | "needs_relogin" | "revoked" | "paused" | "unknown";

export interface Profile {
  timezone: string;
  targetLow: number;
  targetHigh: number;
  /** Days between infusion set changes, as told by the person (ADR-0024); null if unknown. */
  infusionSetChangeDays?: number | null;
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

export type ContextTagKind = (typeof CONTEXT_TAG_KINDS)[number];

export interface ContextTag {
  ref: string;
  kind: ContextTagKind;
  startAt: number;
  endAt: number | null;
  note: string | null;
}

export interface NewMealAnnotation {
  ts: number;
  description: string;
  carbsEstimateG: number | null;
  highFatProtein: boolean | null;
  source: "user" | "claude_vision";
}

export interface NewContextTag {
  kind: ContextTagKind;
  startAt: number;
  endAt: number | null;
  note: string | null;
}

export type DeleteResult = "deleted" | "not_found" | "ambiguous";

/**
 * Short, non-identifying handle of a user's own annotation (ADR-0013):
 * "m-" (meal) or "t-" (context tag) + the first 8 hex digits of its UUID.
 * Full UUIDs never reach the LLM (CLAUDE.md principle 7).
 */
export function annotationRef(kind: "meal" | "context_tag", uuid: string): string {
  return `${kind === "meal" ? "m" : "t"}-${uuid.slice(0, 8).toLowerCase()}`;
}

export function parseAnnotationRef(
  ref: string,
): { kind: "meal" | "context_tag"; prefix: string } | null {
  const m = /^([mt])-([0-9a-f]{8})$/.exec(ref);
  if (!m) return null;
  return { kind: m[1] === "m" ? "meal" : "context_tag", prefix: m[2]! }; // eslint-disable-line @typescript-eslint/no-non-null-assertion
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
  /** Sensor life and reservoir samples (pattern inference, ⚠️ not verified). */
  statusHistory(start: number, end: number): Promise<StatusSample[]>;

  // Annotations (ADR-0013): the only writes, always on the caller's own rows.
  mealAnnotations(start: number, end: number): Promise<MealAnnotation[]>;
  /** Tags overlapping [start, end). */
  contextTags(start: number, end: number): Promise<ContextTag[]>;
  insertMealAnnotation(a: NewMealAnnotation): Promise<string>;
  insertContextTag(t: NewContextTag): Promise<string>;
  deleteAnnotation(ref: string): Promise<DeleteResult>;

  // insight_log (ADR-0014): which proactive highlights were already told.
  /** Last delivery time (epoch ms) of each of these keys that was ever delivered. */
  deliveredInsights(keys: readonly string[]): Promise<Map<string, number>>;
  /** Records (or refreshes) the delivery of these keys at `at`. */
  markInsightsDelivered(keys: readonly string[], at: number): Promise<void>;

  // Reminder preferences (ADR-0024): the caller's own profile, one column only.
  setInfusionSetChangeDays(days: number | null): Promise<void>;
}
