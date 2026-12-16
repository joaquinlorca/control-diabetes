/**
 * Admin-only access to the playground (ADR-0022): a non-admin never gets in,
 * and every refusal is an indistinguishable 404.
 */

import type { ToolContext } from "@cd/tools";
import { describe, expect, it, vi } from "vitest";
import { isAdmin, parseAdminIds, resolveAdmin, sameOrigin, type SessionReader } from "./admin";
import { anthropicProvider } from "./anthropic";
import { defaultDeps, makeChatHandler, makePromptHandler, type HandlerDeps } from "./handlers";

const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const OTHER = "00000000-0000-4000-8000-0000000000b0";

const reader = (userId: string | null): SessionReader => ({
  getUserId: async () => userId,
});

describe("admin allowlist", () => {
  it("parses UUIDs and ignores junk", () => {
    expect([...parseAdminIds(` ${ADMIN.toUpperCase()}, nope ,${OTHER}`)]).toEqual([ADMIN, OTHER]);
    expect(parseAdminIds(undefined).size).toBe(0);
    expect(parseAdminIds("").size).toBe(0);
  });

  it("only allowlisted users are admins", () => {
    expect(isAdmin(ADMIN, ADMIN)).toBe(true);
    expect(isAdmin(OTHER, ADMIN)).toBe(false);
    expect(isAdmin(null, ADMIN)).toBe(false);
    expect(isAdmin(ADMIN, undefined)).toBe(false);
  });

  it("resolves the admin session only for an allowlisted, logged-in user", async () => {
    expect(await resolveAdmin(reader(ADMIN), ADMIN)).toEqual({ userId: ADMIN });
    expect(await resolveAdmin(reader(OTHER), ADMIN)).toBeNull();
    expect(await resolveAdmin(reader(null), ADMIN)).toBeNull();
    // Empty allowlist: nobody, without even asking the auth server.
    const r = reader(ADMIN);
    const spy = vi.spyOn(r, "getUserId");
    expect(await resolveAdmin(r, "")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("same-origin check", () => {
  const req = (headers: Record<string, string>) =>
    new Request("https://x.test/a", { method: "POST", headers });
  it("accepts only requests whose Origin matches the host", () => {
    expect(sameOrigin(req({ origin: "https://app.test", host: "app.test" }))).toBe(true);
    expect(sameOrigin(req({ origin: "https://evil.test", host: "app.test" }))).toBe(false);
    expect(sameOrigin(req({ host: "app.test" }))).toBe(false);
    expect(sameOrigin(req({ origin: "null", host: "app.test" }))).toBe(false);
  });
});

function deps(admin: boolean, over: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    ...defaultDeps,
    requireAdmin: async () => (admin ? { userId: ADMIN } : null),
    toolContext: () => ({}) as ToolContext,
    provider: () =>
      anthropicProvider(async () => {
        throw new Error("model must not be called");
      }, "claude-opus-5-5"),
    ...over,
  };
}

const post = (body: unknown, origin = "https://app.test") =>
  new Request("https://app.test/admin/playground/chat", {
    method: "POST",
    headers: { "content-type": "application/json", host: "app.test", origin },
    body: JSON.stringify(body),
  });

const chatBody = { messages: [], text: "hola" };

describe("playground handlers", () => {
  it("a non-admin gets a bare 404 and the model is never called", async () => {
    const provider = vi.fn();
    const chat = makeChatHandler(deps(false, { provider }));
    const res = await chat(post(chatBody));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
    expect(provider).not.toHaveBeenCalled();

    const prompt = makePromptHandler(deps(false));
    expect((await prompt(post({ name: "preparar_consulta" }))).status).toBe(404);
  });

  it("an admin from another origin also gets a 404", async () => {
    const res = await makeChatHandler(deps(true))(post(chatBody, "https://evil.test"));
    expect(res.status).toBe(404);
  });

  it("says when the API key is missing instead of failing", async () => {
    const res = await makeChatHandler(deps(true, { provider: () => null }))(post(chatBody));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "missing_api_key" });
  });

  it("rejects malformed bodies", async () => {
    const res = await makeChatHandler(deps(true))(post({ messages: [] }));
    expect(res.status).toBe(400);
    const blank = await makeChatHandler(deps(true))(post({ messages: [], text: "   " }));
    expect(blank.status).toBe(400);
    expect(res.status).toBe(400);
  });

  it("runs a turn for the admin", async () => {
    const toolContext = vi.fn(() => ({}) as ToolContext);
    const chat = makeChatHandler(
      deps(true, {
        toolContext,
        tools: [],
        provider: () =>
          anthropicProvider(
            async () =>
              ({
                model: "fake",
                stop_reason: "end_turn",
                content: [{ type: "text", text: "hola" }],
              }) as never,
            "claude-opus-5-5",
          ),
      }),
    );
    const res = await chat(post(chatBody));
    expect(res.status).toBe(200);
    expect(toolContext).toHaveBeenCalled();
    const body = await res.json();
    expect(body.stop).toBe("end_turn");
    expect(body.messages).toHaveLength(2);
    expect(body.view).toEqual([
      { role: "user", text: "hola" },
      { role: "assistant", parts: [{ type: "text", text: "hola" }] },
    ]);
  });

  it("does not leak API error details", async () => {
    const chat = makeChatHandler(
      deps(true, {
        provider: () =>
          anthropicProvider(async () => {
            throw new Error("upstream said something sensitive");
          }, "claude-opus-5-5"),
      }),
    );
    const res = await chat(post(chatBody));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "internal" });
  });

  it("renders an MCP prompt and validates its arguments", async () => {
    const prompt = makePromptHandler(deps(true));
    const ok = await prompt(post({ name: "preparar_consulta", args: { dias: "30" } }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).text).toContain("30 días");
    expect((await prompt(post({ name: "preparar_consulta", args: { dias: "7" } }))).status).toBe(
      400,
    );
    expect((await prompt(post({ name: "nope" }))).status).toBe(400);
  });
});
