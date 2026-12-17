/**
 * Shared building blocks of the tool registry (ADR-0007): context, tool
 * definition, MCP annotations and common data loading. Kept apart from
 * registry.ts so the tool files can share it without import cycles.
 */

import { MINUTE_MS, findEvents, formatLocal, type GlucoseEvent, type Reading } from "@cd/analytics";
import { z } from "zod";
import type { DataSource, Profile, SyncInfo } from "./data";
import { clipToHistory, type Window } from "./period";
import { NOTES, TOOL_SAFETY } from "./text";

/** MCP tool annotations (hints for the client, e.g. to ask for confirmation). */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** Read-only over the pump, CareLink and the user's data (CLAUDE.md principle 9). */
export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** Writes the user's own annotations only (ADR-0013). Never the pump or CareLink. */
export const ANNOTATION_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** Saves one of the user's own reminder preferences (ADR-0024): same value, same result. */
export const PREFERENCE_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** Deletes one of the user's own annotations (ADR-0013). */
export const ANNOTATION_DELETE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

export interface ToolContext {
  data: DataSource;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface ToolDefinition<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  inputSchema: I;
  outputSchema: O;
  /** MCP hints; read-only when absent. */
  annotations?: ToolAnnotations;
  /** The tool records MCP activity itself (it may also request a sync). */
  touchesItself?: boolean;
  run(input: z.output<I>, ctx: ToolContext): Promise<z.input<O>>;
}

export function defineTool<I extends z.ZodType, O extends z.ZodType>(
  def: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return { ...def, description: `${def.description}\n\n${TOOL_SAFETY}` };
}

export async function common(ctx: ToolContext): Promise<{
  profile: Profile;
  sync: SyncInfo;
  latest: Reading | null;
  now: number;
  clip: (w: Window) => Window;
}> {
  const [profile, sync, latest, first] = await Promise.all([
    ctx.data.profile(),
    ctx.data.syncInfo(),
    ctx.data.latestReading(),
    ctx.data.firstReadingAt(),
  ]);
  return { profile, sync, latest, now: ctx.now(), clip: (w) => clipToHistory(w, first) };
}

export function historyNotes(tz: string, ...windows: Window[]): string[] {
  const w = windows.find((x) => x.requestedStart !== undefined);
  return w ? [NOTES.historyStart(formatLocal(w.start, tz).slice(0, 16).replace("T", " "))] : [];
}

export function rangeOf(p: Profile) {
  return { low: p.targetLow, high: p.targetHigh };
}

export function bothEvents(readings: readonly Reading[], w: Window, low: number, hyper: number) {
  const hypo = findEvents(readings, w.start, w.end, { type: "hypo", threshold: low });
  const hyperEvs = findEvents(readings, w.start, w.end, { type: "hyper", threshold: hyper });
  return { hypo, hyper: hyperEvs };
}

export const byStart = (a: GlucoseEvent, b: GlucoseEvent) => a.start - b.start;

const SYNC_WAIT_STEP_MS = 1500;
const SYNC_WAIT_STEPS = 8;
/** A sync this recent is not requested again (ADR-0019). */
const JUST_SYNCED_MS = 2 * MINUTE_MS;

/**
 * Records MCP activity and, if the newest data is older than `staleMs` and no
 * sync ran in the last 2 min, asks the worker for one (ADR-0019) and waits up
 * to 12 s for it. Returns the sync info to report and whether data changed.
 */
export async function touchAndSyncIfStale(
  ctx: ToolContext,
  lastDataAt: number,
  sync: SyncInfo,
  staleMs: number,
): Promise<{ requested: boolean; refreshed: boolean; sync: SyncInfo }> {
  const t0 = ctx.now();
  const stale = !Number.isFinite(lastDataAt) || t0 - lastDataAt > staleMs;
  const justSynced = sync.lastSyncedAt !== null && t0 - sync.lastSyncedAt < JUST_SYNCED_MS;
  const { requested } = await ctx.data.touch(stale && !justSynced);
  if (!requested) return { requested, refreshed: false, sync };
  const before = sync.lastSyncedAt;
  for (let i = 0; i < SYNC_WAIT_STEPS; i++) {
    await ctx.sleep(SYNC_WAIT_STEP_MS);
    const s = await ctx.data.syncInfo();
    if (s.lastSyncedAt !== null && s.lastSyncedAt !== before)
      return { requested, refreshed: true, sync: s };
  }
  return { requested, refreshed: false, sync };
}
