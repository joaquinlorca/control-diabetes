/**
 * Route handlers of the admin playground (ADR-0022), with injectable
 * dependencies so the access rules are unit-tested. Every refusal is a bare
 * 404, the same as a route that does not exist. Tools and prompts run over
 * SyntheticDataSource: no real data is read or sent to any LLM provider.
 */

import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI } from "@google/genai";
import {
  PROMPTS,
  TOOLS,
  SyntheticDataSource,
  type PromptDefinition,
  type ToolContext,
  type ToolDefinition,
} from "@cd/tools";
import { z } from "zod";
import { logEvent } from "@/lib/log";
import { requireAdmin, sameOrigin, type AdminSession } from "./admin";
import { runTurn } from "./agent";
import { ANTHROPIC_DEFAULT_MODEL, anthropicProvider } from "./anthropic";
import { GEMINI_API_VERSION, GEMINI_DEFAULT_MODEL, geminiProvider } from "./gemini";
import type { Provider, ProviderName } from "./provider";

export interface ProviderConfig {
  name: ProviderName;
  model: string;
  /** Name of the env var that holds the key (shown when it is missing). */
  keyVar: "GEMINI_API_KEY" | "ANTHROPIC_API_KEY";
  hasKey: boolean;
}

/**
 * PLAYGROUND_PROVIDER picks the provider; by default Gemini when its key is
 * set, otherwise Anthropic. PLAYGROUND_MODEL overrides the provider's default.
 */
export function providerConfig(
  env: Record<string, string | undefined> = process.env,
): ProviderConfig {
  const explicit = env.PLAYGROUND_PROVIDER;
  const name: ProviderName =
    explicit === "anthropic" || explicit === "gemini"
      ? explicit
      : env.GEMINI_API_KEY
        ? "gemini"
        : "anthropic";
  const keyVar = name === "gemini" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY";
  return {
    name,
    model:
      env.PLAYGROUND_MODEL || (name === "gemini" ? GEMINI_DEFAULT_MODEL : ANTHROPIC_DEFAULT_MODEL),
    keyVar,
    hasKey: Boolean(env[keyVar]),
  };
}

export interface HandlerDeps {
  requireAdmin(): Promise<AdminSession | null>;
  /** Tool context over synthetic data only: the playground never reads a real account. */
  toolContext(): ToolContext;
  /** The configured provider, or null when its API key is missing. */
  provider(): Provider | null;
  tools: readonly ToolDefinition[];
  prompts: readonly PromptDefinition[];
}

function defaultProvider(): Provider | null {
  const cfg = providerConfig();
  if (cfg.name === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    const ai = new GoogleGenAI({ apiKey, apiVersion: GEMINI_API_VERSION });
    return geminiProvider((params) => ai.models.generateContent(params), cfg.model);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey });
  return anthropicProvider((params) => client.beta.messages.create(params), cfg.model);
}

/** Fresh synthetic source per request: deterministic by timestamp, nothing shared or stored. */
export function syntheticContext(): ToolContext {
  return {
    data: new SyntheticDataSource(Date.now()),
    now: () => Date.now(),
    sleep: async () => undefined,
  };
}

export const defaultDeps: HandlerDeps = {
  requireAdmin,
  toolContext: syntheticContext,
  provider: defaultProvider,
  tools: TOOLS,
  prompts: PROMPTS,
};

const notFound = () => new Response("Not Found", { status: 404 });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/** ~1 MB of history per turn is plenty for a test conversation. */
const MAX_BODY = 1_000_000;

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error("too_large");
  return JSON.parse(text);
}

async function guard(request: Request, deps: HandlerDeps): Promise<AdminSession | null> {
  const admin = await deps.requireAdmin();
  if (!admin) return null;
  // Only checked once we know it is an admin: nobody else learns the route exists.
  if (!sameOrigin(request)) return null;
  return admin;
}

const ChatBody = z
  .object({
    /** Native history of the configured provider, as returned by the previous turn. */
    messages: z.array(z.record(z.string(), z.unknown())).default([]),
    text: z.string().trim().min(1).max(20_000).nullable().default(null),
    decisions: z.record(z.string(), z.enum(["approve", "reject"])).default({}),
  })
  .refine((b) => b.text !== null || b.messages.length > 0);

/** Error code without any upstream message text (it could echo content). */
function upstreamCode(e: unknown): string {
  if (e instanceof Anthropic.APIError) return `anthropic_${e.status ?? "network"}`;
  if (e instanceof ApiError) return `gemini_${e.status}`;
  return "internal";
}

export function makeChatHandler(deps: HandlerDeps = defaultDeps) {
  return async (request: Request): Promise<Response> => {
    const admin = await guard(request, deps);
    if (!admin) return notFound();
    const provider = deps.provider();
    if (!provider) return json({ error: "missing_api_key" }, 503);

    let body: z.infer<typeof ChatBody>;
    try {
      body = ChatBody.parse(await readJson(request));
    } catch {
      return json({ error: "bad_request" }, 400);
    }

    const started = Date.now();
    try {
      const result = await runTurn(body.messages, body.text, body.decisions, {
        provider,
        tools: deps.tools,
        toolCtx: deps.toolContext(),
        now: () => new Date(),
      });
      logEvent("playground_turn", { outcome: result.stop, duration_ms: Date.now() - started });
      return json(result);
    } catch (e) {
      const code = upstreamCode(e);
      logEvent("playground_turn", {
        outcome: "error",
        error_code: code,
        duration_ms: Date.now() - started,
      });
      return json({ error: code }, 502);
    }
  };
}

const PromptBody = z.object({
  name: z.string(),
  args: z.record(z.string(), z.string()).default({}),
});

export function makePromptHandler(deps: HandlerDeps = defaultDeps) {
  return async (request: Request): Promise<Response> => {
    const admin = await guard(request, deps);
    if (!admin) return notFound();

    let body: z.infer<typeof PromptBody>;
    try {
      body = PromptBody.parse(await readJson(request));
    } catch {
      return json({ error: "bad_request" }, 400);
    }
    const prompt = deps.prompts.find((p) => p.name === body.name);
    if (!prompt) return json({ error: "unknown_prompt" }, 400);

    // Empty fields mean "not given", like an MCP client that omits optional args.
    const raw = Object.fromEntries(Object.entries(body.args).filter(([, v]) => v !== ""));
    const args = prompt.argsSchema
      ? prompt.argsSchema.safeParse(raw)
      : { success: true as const, data: {} };
    if (!args.success) return json({ error: "bad_args" }, 400);

    try {
      const text = await prompt.build(args.data as never, deps.toolContext());
      logEvent("prompt_get", { prompt: prompt.name, outcome: "ok" });
      return json({ text });
    } catch {
      logEvent("prompt_get", { prompt: prompt.name, outcome: "error" });
      return json({ error: "internal" }, 502);
    }
  };
}
