/**
 * Acceptance (PLAN, Stage 2): a token of user A never sees data of user B,
 * end to end through the real tools and SupabaseDataSource, against the LOCAL
 * Supabase stack (CI "database" job). Synthetic users and values only.
 *
 * Runs only when IT_SUPABASE_URL, IT_PUBLISHABLE_KEY and IT_SERVICE_ROLE_KEY
 * are set (from `supabase status -o env`); the service role is used here only
 * to seed the local database, never in the product.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addContextTag,
  annotateMeal,
  deleteAnnotation,
  listAnnotations,
} from "../annotation-tools";
import { getHighlights } from "../highlight-tools";
import { findSimilarMealsTool } from "../meal-tools";
import { setReminderPreferences } from "../preference-tools";
import {
  executeTool,
  findEventsTool,
  getCurrentStatus,
  getGlucoseSeries,
  getGlucoseSummary,
  type ToolContext,
} from "../registry";
import { SupabaseDataSource, userClient } from "../supabase-source";

const URL_ = process.env.IT_SUPABASE_URL;
const KEY = process.env.IT_PUBLISHABLE_KEY;
const SERVICE = process.env.IT_SERVICE_ROLE_KEY;
const enabled = Boolean(URL_ && KEY && SERVICE);

type Out = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const NOW = Date.now();
const START = NOW - 6 * 3600_000;
const PASSWORD = "synthetic-Password-1";

describe.skipIf(!enabled)("RLS through the tools (local Supabase)", () => {
  let admin: SupabaseClient;
  const users: { id: string; token: string; value: number }[] = [];

  beforeAll(async () => {
    admin = createClient(URL_!, SERVICE!, { auth: { persistSession: false } }); // eslint-disable-line @typescript-eslint/no-non-null-assertion
    const run = Math.random().toString(36).slice(2, 8);
    for (const [label, value] of [
      ["a", 111],
      ["b", 222],
    ] as const) {
      const email = `it-${label}-${run}@example.test`;
      const created = await admin.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
      });
      if (created.error || !created.data.user) throw new Error("create user failed");
      const id = created.data.user.id;
      const rows = Array.from({ length: 72 }, (_, i) => ({
        user_id: id,
        ts: new Date(START + i * 300_000).toISOString(),
        mg_dl: value,
      }));
      const ins = await admin.from("glucose_readings").insert(rows);
      if (ins.error) throw new Error("seed failed");
      const anon = createClient(URL_!, KEY!, { auth: { persistSession: false } }); // eslint-disable-line @typescript-eslint/no-non-null-assertion
      const session = await anon.auth.signInWithPassword({ email, password: PASSWORD });
      if (session.error || !session.data.session) throw new Error("sign-in failed");
      users.push({ id, token: session.data.session.access_token, value });
    }
  });

  afterAll(async () => {
    for (const u of users) await admin.auth.admin.deleteUser(u.id);
  });

  function ctxAs(token: string): ToolContext {
    return {
      data: new SupabaseDataSource(userClient(URL_!, KEY!, token)), // eslint-disable-line @typescript-eslint/no-non-null-assertion
      now: () => Date.now(),
      sleep: async () => undefined,
    };
  }

  it("A's summary and series only contain A's readings", async () => {
    const [a, b] = users;
    if (!a || !b) throw new Error("seed missing");
    const summary = (await executeTool(
      getGlucoseSummary,
      { period: "24h" },
      ctxAs(a.token),
    )) as Out;
    expect(summary.coverage.readings).toBe(72);
    expect(summary.metrics.mean_mg_dl.value).toBe(111);
    const series = (await executeTool(getGlucoseSeries, { period: "24h" }, ctxAs(a.token))) as Out;
    expect(series.points.every((p: Out) => p.mg_dl === a.value)).toBe(true);
    const asB = (await executeTool(getGlucoseSeries, { period: "24h" }, ctxAs(b.token))) as Out;
    expect(asB.points.every((p: Out) => p.mg_dl === b.value)).toBe(true);
    expect(asB.points).toHaveLength(72);
  });

  it("other tools and the activity RPC stay scoped to the caller", async () => {
    const [a] = users;
    if (!a) throw new Error("seed missing");
    const events = (await executeTool(findEventsTool, { period: "24h" }, ctxAs(a.token))) as Out;
    expect(events.summary.hypo.count).toBe(0);
    const status = (await executeTool(getCurrentStatus, {}, ctxAs(a.token))) as Out;
    expect(status.glucose.mg_dl).toBe(111);
    // A has no CareLink link: no sync can be forced for it.
    expect(status.freshness.sync_requested).toBe(false);
  });

  it("annotations: each user writes, lists and deletes only their own", async () => {
    const [a, b] = users;
    if (!a || !b) throw new Error("seed missing");
    const meal = (await executeTool(
      annotateMeal,
      { description: "pizza sintética", carbs_estimate_g: 80 },
      ctxAs(a.token),
    )) as Out;
    expect(meal.annotation_ref).toMatch(/^m-[0-9a-f]{8}$/);
    const tag = (await executeTool(addContextTag, { kind: "exercise" }, ctxAs(a.token))) as Out;
    expect(tag.annotation_ref).toMatch(/^t-[0-9a-f]{8}$/);

    const listA = (await executeTool(listAnnotations, {}, ctxAs(a.token))) as Out;
    expect(listA.meals.map((m: Out) => m.annotation_ref)).toEqual([meal.annotation_ref]);
    expect(listA.context_tags).toHaveLength(1);
    const listB = (await executeTool(listAnnotations, {}, ctxAs(b.token))) as Out;
    expect(listB.meals).toEqual([]);
    expect(listB.context_tags).toEqual([]);
    const simB = (await executeTool(
      findSimilarMealsTool,
      { query: "pizza" },
      ctxAs(b.token),
    )) as Out;
    expect(simB.matches).toEqual([]);

    // B cannot delete A's annotation, even knowing its ref.
    const byB = (await executeTool(
      deleteAnnotation,
      { annotation_ref: meal.annotation_ref },
      ctxAs(b.token),
    )) as Out;
    expect(byB.deleted).toBe(false);
    const byA = (await executeTool(
      deleteAnnotation,
      { annotation_ref: meal.annotation_ref },
      ctxAs(a.token),
    )) as Out;
    expect(byA.deleted).toBe(true);
    const tagDel = (await executeTool(
      deleteAnnotation,
      { annotation_ref: tag.annotation_ref },
      ctxAs(a.token),
    )) as Out;
    expect(tagDel.deleted).toBe(true);
  });

  it("highlights: each user's insight_log is their own and nothing repeats", async () => {
    const [a, b] = users;
    if (!a || !b) throw new Error("seed missing");
    const first = (await executeTool(getHighlights, {}, ctxAs(a.token))) as Out;
    const keys = first.highlights.map((h: Out) => h.insight_key);
    expect(keys.length).toBeGreaterThan(0);
    expect(first.notes.join(" ")).not.toMatch(/podrían repetirse/);
    // The upsert went through RLS: the same call does not repeat anything.
    const again = (await executeTool(getHighlights, {}, ctxAs(a.token))) as Out;
    expect(again.highlights.map((h: Out) => h.insight_key)).toEqual(
      expect.not.arrayContaining(keys),
    );
    // B's log is separate: B still gets its own first night summary.
    const forB = (await executeTool(getHighlights, {}, ctxAs(b.token))) as Out;
    const night = keys.find((k: string) => k.startsWith("night:"));
    expect(forB.highlights.map((h: Out) => h.insight_key)).toContain(night);
    const logA = await admin.from("insight_log").select("insight_key").eq("user_id", a.id);
    expect((logA.data ?? []).map((r) => r.insight_key).sort()).toEqual([...keys].sort());
  });

  it("reminder preference: each user updates only their own profile", async () => {
    const [a, b] = users;
    if (!a || !b) throw new Error("seed missing");
    const saved = (await executeTool(
      setReminderPreferences,
      { infusion_set_change_days: 3 },
      ctxAs(a.token),
    )) as Out;
    expect(saved.saved).toBe(true);
    const rows = await admin
      .from("profiles")
      .select("user_id, infusion_set_change_days")
      .in("user_id", [a.id, b.id]);
    const byId = Object.fromEntries((rows.data ?? []).map((r) => [r.user_id, r]));
    expect(byId[a.id]?.infusion_set_change_days).toBe(3);
    expect(byId[b.id]?.infusion_set_change_days).toBeNull();
  });

  it("a forged or missing token reads nothing", async () => {
    const ctx = ctxAs("not-a-valid-token");
    await expect(executeTool(getGlucoseSummary, {}, ctx)).rejects.toThrow();
  });
});
