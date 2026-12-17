/**
 * DataSource over Supabase, authenticated with the end user's JWT. RLS limits
 * every query to that user (ADR-0006, ADR-0016); there is no service role here.
 */

import type { Database } from "@cd/db";
import type {
  DeviceEvent,
  InsulinEvent,
  MealAnnotation,
  PumpSnapshot,
  Reading,
  StatusSample,
} from "@cd/analytics";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  annotationRef,
  parseAnnotationRef,
  type CarelinkMetrics,
  type ContextTag,
  type ContextTagKind,
  type DataSource,
  type DeleteResult,
  type NewContextTag,
  type NewMealAnnotation,
  type Meal,
  type Profile,
  type StatusSnapshot,
  type SyncInfo,
  type SyncStatus,
  type TouchResult,
} from "./data";

type Client = SupabaseClient<Database>;

/** PostgREST caps responses at max_rows (1000 on Supabase): read in pages. */
const PAGE = 1000;
const SNAPSHOT_LOOKBACK_MS = 35 * 60_000;
/** Context tags are looked up from this far back, then filtered by overlap. */
const TAG_LOOKBACK_MS = 14 * 86_400_000;
const SYNC_STATUSES: readonly SyncStatus[] = [
  "pending",
  "ok",
  "error",
  "needs_relogin",
  "revoked",
  "paused",
];

/** Generic failure without row data (never log or return query payloads). */
export class DataAccessError extends Error {
  constructor(public readonly code: string) {
    super(`data_access_error:${code}`);
  }
}

export function userClient(url: string, publishableKey: string, accessToken: string): Client {
  return createClient<Database>(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const ms = (iso: string) => Date.parse(iso);
const iso = (t: number) => new Date(t).toISOString();
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

interface Result {
  data: unknown;
  error: { code?: string } | null;
}

function check<R extends Result>(res: R): NonNullable<R["data"]> | null {
  if (res.error) throw new DataAccessError(res.error.code ?? "unknown");
  return (res.data ?? null) as NonNullable<R["data"]> | null;
}

export class SupabaseDataSource implements DataSource {
  constructor(private readonly db: Client) {}

  private async paged<T>(
    fetchPage: (
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
  ): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const rows = check(await fetchPage(from, from + PAGE - 1)) ?? [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  async profile(): Promise<Profile> {
    const row = check(
      await this.db
        .from("profiles")
        .select("timezone, target_low, target_high, infusion_set_change_days")
        .maybeSingle(),
    );
    return row
      ? {
          timezone: row.timezone,
          targetLow: row.target_low,
          targetHigh: row.target_high,
          infusionSetChangeDays: row.infusion_set_change_days,
        }
      : {
          timezone: "America/Santiago",
          targetLow: 70,
          targetHigh: 180,
          infusionSetChangeDays: null,
        };
  }

  async syncInfo(): Promise<SyncInfo> {
    const row = check(
      await this.db.from("sync_state").select("status, last_synced_at").maybeSingle(),
    );
    if (!row) return { status: "unknown", lastSyncedAt: null };
    const status = SYNC_STATUSES.includes(row.status as SyncStatus)
      ? (row.status as SyncStatus)
      : "unknown";
    return { status, lastSyncedAt: row.last_synced_at ? ms(row.last_synced_at) : null };
  }

  async touch(requestSync: boolean): Promise<TouchResult> {
    const data = check(await this.db.rpc("mcp_touch", { p_request_sync: requestSync })) as {
      requested?: boolean;
    } | null;
    return { requested: data?.requested === true };
  }

  async readings(start: number, end: number): Promise<Reading[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("glucose_readings")
        .select("ts, mg_dl")
        .gte("ts", iso(start))
        .lt("ts", iso(end))
        .order("ts")
        .range(from, to),
    );
    return rows.map((r) => ({ ts: ms(r.ts), mgDl: r.mg_dl }));
  }

  async latestReading(): Promise<Reading | null> {
    const row = check(
      await this.db
        .from("glucose_readings")
        .select("ts, mg_dl")
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    return row ? { ts: ms(row.ts), mgDl: row.mg_dl } : null;
  }

  async firstReadingAt(): Promise<number | null> {
    const row = check(
      await this.db
        .from("glucose_readings")
        .select("ts")
        .order("ts", { ascending: true })
        .limit(1)
        .maybeSingle(),
    );
    return row ? ms(row.ts) : null;
  }

  async insulin(start: number, end: number): Promise<InsulinEvent[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("insulin_events")
        .select("ts, kind, units")
        .gte("ts", iso(start))
        .lt("ts", iso(end))
        .order("ts")
        .range(from, to),
    );
    return rows.map((r) => ({
      ts: ms(r.ts),
      kind: r.kind as InsulinEvent["kind"],
      units: Number(r.units),
    }));
  }

  async deviceEvents(start: number, end: number): Promise<DeviceEvent[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("device_events")
        .select("ts, kind, suspended")
        .gte("ts", iso(start))
        .lt("ts", iso(end))
        .order("ts")
        .range(from, to),
    );
    return rows.map((r) => ({
      ts: ms(r.ts),
      kind: r.kind as DeviceEvent["kind"],
      suspended: r.suspended,
    }));
  }

  async meals(start: number, end: number): Promise<Meal[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("meal_markers")
        .select("ts, carbs_g")
        .gte("ts", iso(start))
        .lt("ts", iso(end))
        .order("ts")
        .range(from, to),
    );
    return rows.map((r) => ({ ts: ms(r.ts), carbsG: r.carbs_g }));
  }

  async snapshots(start: number, end: number): Promise<PumpSnapshot[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("pump_status_snapshots")
        .select("captured_at, shield_state")
        .gte("captured_at", iso(start - SNAPSHOT_LOOKBACK_MS))
        .lt("captured_at", iso(end))
        .order("captured_at")
        .range(from, to),
    );
    return rows.map((r) => ({ capturedAt: ms(r.captured_at), shieldState: r.shield_state }));
  }

  async latestSnapshot(): Promise<StatusSnapshot | null> {
    const r = check(
      await this.db
        .from("pump_status_snapshots")
        .select(
          "captured_at, last_sg_mg_dl, last_sg_at, last_sg_trend, active_insulin_units, shield_state, readiness_state, sensor_state, sensor_remaining_min, reservoir_units, reservoir_pct, pump_battery_pct, pump_suspended, pump_comm_ok, conduit_battery_pct, conduit_in_range",
        )
        .order("captured_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (!r) return null;
    return {
      capturedAt: ms(r.captured_at),
      lastSgMgDl: r.last_sg_mg_dl,
      lastSgAt: r.last_sg_at ? ms(r.last_sg_at) : null,
      lastSgTrend: r.last_sg_trend,
      activeInsulinUnits: num(r.active_insulin_units),
      shieldState: r.shield_state,
      readinessState: r.readiness_state,
      sensorState: r.sensor_state,
      sensorRemainingMin: r.sensor_remaining_min,
      reservoirUnits: num(r.reservoir_units),
      reservoirPct: r.reservoir_pct,
      pumpBatteryPct: r.pump_battery_pct,
      pumpSuspended: r.pump_suspended,
      pumpCommOk: r.pump_comm_ok,
      conduitBatteryPct: r.conduit_battery_pct,
      conduitInRange: r.conduit_in_range,
    };
  }

  async latestCarelinkMetrics(): Promise<CarelinkMetrics | null> {
    const r = check(
      await this.db
        .from("carelink_metric_snapshots")
        .select("captured_at, time_in_range_pct, average_sg, below_pct, above_pct")
        .order("captured_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
    if (!r) return null;
    return {
      capturedAt: ms(r.captured_at),
      timeInRangePct: num(r.time_in_range_pct),
      averageSg: num(r.average_sg),
      belowPct: num(r.below_pct),
      abovePct: num(r.above_pct),
    };
  }

  async statusHistory(start: number, end: number): Promise<StatusSample[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("pump_status_snapshots")
        .select("captured_at, sensor_remaining_min, reservoir_units")
        .gte("captured_at", iso(start))
        .lt("captured_at", iso(end))
        .order("captured_at")
        .range(from, to),
    );
    return rows.map((r) => ({
      capturedAt: ms(r.captured_at),
      sensorRemainingMin: r.sensor_remaining_min,
      reservoirUnits: num(r.reservoir_units),
    }));
  }

  async mealAnnotations(start: number, end: number): Promise<MealAnnotation[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("meal_annotations")
        .select("id, ts, description, carbs_estimate_g, high_fat_protein, source")
        .gte("ts", iso(start))
        .lt("ts", iso(end))
        .order("ts")
        .range(from, to),
    );
    return rows.map((r) => ({
      ref: annotationRef("meal", r.id),
      ts: ms(r.ts),
      description: r.description,
      carbsEstimateG: r.carbs_estimate_g,
      highFatProtein: r.high_fat_protein,
      source: r.source === "claude_vision" ? "claude_vision" : "user",
    }));
  }

  async contextTags(start: number, end: number): Promise<ContextTag[]> {
    const rows = await this.paged((from, to) =>
      this.db
        .from("context_tags")
        .select("id, kind, start_at, end_at, note")
        .gte("start_at", iso(start - TAG_LOOKBACK_MS))
        .lt("start_at", iso(end))
        .order("start_at")
        .range(from, to),
    );
    return rows
      .map((r) => ({
        ref: annotationRef("context_tag", r.id),
        kind: r.kind as ContextTagKind,
        startAt: ms(r.start_at),
        endAt: r.end_at ? ms(r.end_at) : null,
        note: r.note,
      }))
      .filter((t) => (t.endAt ?? t.startAt) >= start);
  }

  async insertMealAnnotation(a: NewMealAnnotation): Promise<string> {
    const row = check(
      await this.db
        .from("meal_annotations")
        .insert({
          ts: iso(a.ts),
          description: a.description,
          carbs_estimate_g: a.carbsEstimateG,
          high_fat_protein: a.highFatProtein,
          source: a.source,
        })
        .select("id")
        .single(),
    );
    if (!row) throw new DataAccessError("insert_failed");
    return annotationRef("meal", row.id);
  }

  async insertContextTag(t: NewContextTag): Promise<string> {
    const row = check(
      await this.db
        .from("context_tags")
        .insert({
          kind: t.kind,
          start_at: iso(t.startAt),
          end_at: t.endAt === null ? null : iso(t.endAt),
          note: t.note,
        })
        .select("id")
        .single(),
    );
    if (!row) throw new DataAccessError("insert_failed");
    return annotationRef("context_tag", row.id);
  }

  async deleteAnnotation(ref: string): Promise<DeleteResult> {
    const parsed = parseAnnotationRef(ref);
    if (!parsed) return "not_found";
    const table = parsed.kind === "meal" ? "meal_annotations" : "context_tags";
    // uuids sort like their hex text: the prefix is a contiguous range.
    const lo = `${parsed.prefix}-0000-0000-0000-000000000000`;
    const hi = `${parsed.prefix}-ffff-ffff-ffff-ffffffffffff`;
    const rows =
      check(await this.db.from(table).select("id").gte("id", lo).lte("id", hi).limit(2)) ?? [];
    if (rows.length === 0) return "not_found";
    if (rows.length > 1) return "ambiguous";
    const deleted =
      check(await this.db.from(table).delete().eq("id", rows[0]!.id).select("id")) ?? []; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    return deleted.length === 1 ? "deleted" : "not_found";
  }

  async deliveredInsights(keys: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (keys.length === 0) return out;
    const rows =
      check(
        await this.db
          .from("insight_log")
          .select("insight_key, delivered_at")
          .in("insight_key", [...keys]),
      ) ?? [];
    for (const r of rows) if (r.delivered_at) out.set(r.insight_key, ms(r.delivered_at));
    return out;
  }

  async setInfusionSetChangeDays(days: number | null): Promise<void> {
    // RLS limits the update to the caller's own profile row; the filter only
    // makes the statement explicit (no table-wide update without a WHERE).
    const rows =
      check(
        await this.db
          .from("profiles")
          .update({ infusion_set_change_days: days })
          .not("user_id", "is", null)
          .select("infusion_set_change_days"),
      ) ?? [];
    if (rows.length !== 1) throw new DataAccessError("profile_not_found");
  }

  async markInsightsDelivered(keys: readonly string[], at: number): Promise<void> {
    if (keys.length === 0) return;
    // user_id defaults to the caller (RLS); first_seen_at keeps its first value.
    check(
      await this.db.from("insight_log").upsert(
        keys.map((k) => ({ insight_key: k, delivered_at: iso(at) })),
        { onConflict: "user_id,insight_key" },
      ),
    );
  }
}
