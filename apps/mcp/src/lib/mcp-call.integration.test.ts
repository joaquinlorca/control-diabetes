/**
 * Full tools/call through the real MCP handler against the LOCAL Supabase
 * stack: the SDK validates every structuredContent against its outputSchema.
 * Synthetic user and values. Runs only with IT_* env (CI "database" job).
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerAll } from "./mcp-server";

const URL_ = process.env.IT_SUPABASE_URL;
const KEY = process.env.IT_PUBLISHABLE_KEY;
const SERVICE = process.env.IT_SERVICE_ROLE_KEY;
const enabled = Boolean(URL_ && KEY && SERVICE);

describe.skipIf(!enabled)("tools/call end to end (local Supabase)", () => {
  let admin: SupabaseClient;
  let userId = "";
  let token = "";
  let handler: (req: Request) => Promise<Response>;

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = URL_;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = KEY;
    admin = createClient(URL_ as string, SERVICE as string, { auth: { persistSession: false } });
    const email = `it-mcp-${Math.random().toString(36).slice(2, 8)}@example.test`;
    const password = "synthetic-Password-1";
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error("create user failed");
    userId = created.data.user.id;
    const start = Date.now() - 3 * 3600_000;
    const rows = Array.from({ length: 36 }, (_, i) => ({
      user_id: userId,
      ts: new Date(start + i * 300_000).toISOString(),
      mg_dl: i % 2 ? 100 : 160,
    }));
    if ((await admin.from("glucose_readings").insert(rows)).error) throw new Error("seed failed");
    const anon = createClient(URL_ as string, KEY as string, { auth: { persistSession: false } });
    const s = await anon.auth.signInWithPassword({ email, password });
    if (s.error || !s.data.session) throw new Error("sign-in failed");
    token = s.data.session.access_token;
    // Local tokens have no client_id (no OAuth server locally): accept them here.
    handler = withMcpAuth(
      createMcpHandler(registerAll, { serverInfo: { name: "it", version: "0" } }),
      async (_req, t) => (t ? { token: t, clientId: "it", scopes: [] } : undefined),
      { required: true },
    );
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  async function call(name: string, args: object = {}) {
    const res = await handler(
      new Request("https://mcp.example/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    const text = await res.text();
    const json = text.startsWith("{")
      ? text
      : (text
          .split("\n")
          .find((l) => l.startsWith("data: "))
          ?.slice(6) ?? "{}");
    return JSON.parse(json);
  }

  it("every tool returns schema-valid structured content", async () => {
    const inputs: Record<string, object> = {
      compare_periods: { a: { period: "24h" }, b: { period: "7d" } },
    };
    for (const name of [
      "get_current_status",
      "get_glucose_summary",
      "get_day_overview",
      "get_glucose_series",
      "find_events",
      "compare_periods",
      "get_smartguard_stats",
      "get_insulin_breakdown",
    ]) {
      const body = await call(name, inputs[name] ?? {});
      expect(body.error, name).toBeUndefined();
      expect(body.result.isError, `${name}: ${JSON.stringify(body.result.content)}`).toBeFalsy();
      expect(body.result.structuredContent.disclaimer, name).toMatch(/No recomienda dosis/);
    }
    const summary = await call("get_glucose_summary", { period: "24h" });
    expect(summary.result.structuredContent.coverage.readings).toBe(36);
    expect(summary.result.structuredContent.metrics.mean_mg_dl.value).toBe(130);
  });

  it("invalid input comes back as a tool error in Spanish", async () => {
    const body = await call("get_glucose_summary", { start_date: "2099-01-01" });
    const text = JSON.stringify(body);
    expect(text).toMatch(/futuro|inv[aá]lid/i);
  });
});
