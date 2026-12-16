/**
 * Access to the public demo (ADR-0022): anyone can use it within a daily
 * limit per IP, admins have no limit, and only our own page may call it.
 */

import type { ToolContext } from "@cd/tools";
import { describe, expect, it, vi } from "vitest";
import { isAdmin, parseAdminIds, resolveAdmin, sameOrigin, type SessionReader } from "./admin";
import { anthropicProvider } from "./anthropic";
import { defaultDeps, makeChatHandler, makePromptHandler, type HandlerDeps } from "./handlers";
import { clientIp, ipHash, type Limiter, type TakeResult } from "./limit";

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

const answers = () =>
  anthropicProvider(
    async () =>
      ({
        model: "fake",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "hola" }],
      }) as never,
    "claude-opus-5-5",
  );

function limiter(results: TakeResult[] = []) {
  const seen: string[] = [];
  const l: Limiter = {
    take: async (hash) => {
      seen.push(hash);
      return results.shift() ?? { allowed: true, reason: null, remaining: 9 };
    },
  };
  return { limiter: () => l, seen };
}

function deps(admin: boolean, over: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    ...defaultDeps,
    requireAdmin: async () => (admin ? { userId: ADMIN } : null),
    limiter: limiter().limiter,
    ipSalt: () => "test-salt",
    toolContext: () => ({}) as ToolContext,
    provider: () =>
      anthropicProvider(async () => {
        throw new Error("model must not be called");
      }, "claude-opus-5-5"),
    ...over,
  };
}

const post = (body: unknown, origin = "https://app.test", ip = "203.0.113.7") =>
  new Request("https://app.test/probar/chat", {
    method: "POST",
    headers: { "content-type": "application/json", host: "app.test", origin, "x-real-ip": ip },
    body: JSON.stringify(body),
  });

const chatBody = { messages: [], text: "hola" };

describe("ip hash", () => {
  it("never stores the IP: salted, daily and hex", () => {
    const day = new Date("2026-12-16T12:00:00Z");
    const h = ipHash("203.0.113.7", "s", day);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("203");
    expect(ipHash("203.0.113.7", "s", day)).toBe(h);
    expect(ipHash("203.0.113.7", "other", day)).not.toBe(h);
    expect(ipHash("203.0.113.7", "s", new Date("2026-12-17T12:00:00Z"))).not.toBe(h);
  });

  it("reads the client IP from Vercel's headers", () => {
    const req = (h: Record<string, string>) => new Request("https://x.test", { headers: h });
    expect(clientIp(req({ "x-real-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(req({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" }))).toBe("2.2.2.2");
    expect(clientIp(req({}))).toBe("unknown");
  });
});

describe("demo handlers", () => {
  it("a visitor gets an answer and the questions left; the limiter sees only a hash", async () => {
    const l = limiter([{ allowed: true, reason: null, remaining: 4 }]);
    const res = await makeChatHandler(deps(false, { provider: answers, limiter: l.limiter }))(
      post(chatBody),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).remaining).toBe(4);
    expect(l.seen).toHaveLength(1);
    expect(l.seen[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses over the limit without calling the model", async () => {
    const provider = vi.fn(answers);
    for (const [reason, code] of [
      ["ip", "limit_ip"],
      ["global", "limit_global"],
    ] as const) {
      const l = limiter([{ allowed: false, reason, remaining: 0 }]);
      const res = await makeChatHandler(deps(false, { provider, limiter: l.limiter }))(
        post(chatBody),
      );
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ error: code });
    }
    // Without a key nothing is counted either.
    const r = await makeChatHandler(deps(false, { provider: () => null }))(post(chatBody));
    expect(r.status).toBe(503);
  });

  it("fails closed when the limit cannot be checked or the salt is missing", async () => {
    const broken: Limiter = {
      take: async () => {
        throw new Error("db down");
      },
    };
    const down = await makeChatHandler(deps(false, { limiter: () => broken }))(post(chatBody));
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "limit_unavailable" });
    const noSalt = await makeChatHandler(deps(false, { ipSalt: () => undefined }))(post(chatBody));
    expect(await noSalt.json()).toEqual({ error: "not_configured" });
  });

  it("closes the free Gemini demo in the EEA, Switzerland and the UK, before counting", async () => {
    const gemini = () => ({ ...answers(), name: "gemini" as const });
    const l = limiter();
    const req = (country: string) => {
      const r = post(chatBody);
      r.headers.set("x-vercel-ip-country", country);
      return r;
    };
    const chat = makeChatHandler(deps(false, { provider: gemini, limiter: l.limiter }));
    for (const c of ["DE", "ch", "GB", "NO"]) {
      const res = await chat(req(c));
      expect(res.status, c).toBe(451);
      expect(await res.json()).toEqual({ error: "region" });
    }
    expect(l.seen).toHaveLength(0);
    expect((await chat(req("CL"))).status).toBe(200);
    expect((await chat(post(chatBody))).status).toBe(200); // unknown country (local dev)
    // A paid provider is not restricted, and admins are never blocked.
    expect((await makeChatHandler(deps(false, { provider: answers }))(req("DE"))).status).toBe(200);
    expect((await makeChatHandler(deps(true, { provider: gemini }))(req("DE"))).status).toBe(200);
  });

  it("admins have no limit", async () => {
    const l = limiter([{ allowed: false, reason: "ip", remaining: 0 }]);
    const res = await makeChatHandler(deps(true, { provider: answers, limiter: l.limiter }))(
      post(chatBody),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).remaining).toBeNull();
    expect(l.seen).toHaveLength(0);
  });

  it("another origin gets a 403 and nothing is counted", async () => {
    const l = limiter();
    const res = await makeChatHandler(deps(false, { limiter: l.limiter }))(
      post(chatBody, "https://evil.test"),
    );
    expect(res.status).toBe(403);
    expect(l.seen).toHaveLength(0);
    const prompt = await makePromptHandler(deps(false))(
      post({ name: "preparar_consulta" }, "https://evil.test"),
    );
    expect(prompt.status).toBe(403);
  });

  it("says when the API key is missing instead of failing", async () => {
    const res = await makeChatHandler(deps(true, { provider: () => null }))(post(chatBody));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "missing_api_key" });
  });

  it("rejects malformed and oversized bodies before counting", async () => {
    const l = limiter();
    const d = deps(false, { limiter: l.limiter });
    expect((await makeChatHandler(d)(post({ messages: [] }))).status).toBe(400);
    expect((await makeChatHandler(d)(post({ messages: [], text: "   " }))).status).toBe(400);
    expect((await makeChatHandler(d)(post({ text: "x".repeat(2_001) }))).status).toBe(400);
    const long = { text: "hola", messages: Array.from({ length: 81 }, () => ({ role: "user" })) };
    expect((await makeChatHandler(d)(post(long))).status).toBe(400);
    expect(l.seen).toHaveLength(0);
  });

  it("runs a turn and returns the neutral view", async () => {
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
