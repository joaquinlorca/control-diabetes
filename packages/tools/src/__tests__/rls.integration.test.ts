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

  it("a forged or missing token reads nothing", async () => {
    const ctx = ctxAs("not-a-valid-token");
    await expect(executeTool(getGlucoseSummary, {}, ctx)).rejects.toThrow();
  });
});
