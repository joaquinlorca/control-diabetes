/**
 * Route handlers of the admin playground (ADR-0022), with injectable
 * dependencies so the access rules are unit-tested. Every refusal is a bare
 * 404, the same as a route that does not exist. Tools and prompts run over
 * SyntheticDataSource: no real data is read or sent to Anthropic.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  PROMPTS,
  TOOLS,
  type ToolContext,
  type ToolDefinition,
  type PromptDefinition,
  SyntheticDataSource,
} from "@cd/tools";
import { z } from "zod";
import { logEvent } from "@/lib/log";
import { requireAdmin, sameOrigin, type AdminSession } from "./admin";
import { DEFAULT_MODEL, runTurn, type TurnDeps } from "./agent";

export interface HandlerDeps {
  requireAdmin(): Promise<AdminSession | null>;
  /** Tool context over synthetic data only: the playground never reads a real account. */
  toolContext(): ToolContext;
  apiKey(): string | undefined;
  model(): string;
  createMessage(apiKey: string): TurnDeps["createMessage"];
  tools: readonly ToolDefinition[];
  prompts: readonly PromptDefinition[];
}

export const defaultDeps: HandlerDeps = {
  requireAdmin,
  toolContext: syntheticContext,
  apiKey: () => process.env.ANTHROPIC_API_KEY || undefined,
  model: () => process.env.PLAYGROUND_MODEL || DEFAULT_MODEL,
  createMessage: (apiKey) => {
    const client = new Anthropic({ apiKey });
    return (params) => client.beta.messages.create(params);
  },
  tools: TOOLS,
  prompts: PROMPTS,
};

/** Fresh synthetic source per request: deterministic by timestamp, nothing shared or stored. */
export function syntheticContext(): ToolContext {
  return {
    data: new SyntheticDataSource(Date.now()),
    now: () => Date.now(),
    sleep: async () => undefined,
  };
}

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

const ChatBody = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.unknown() }).loose())
    .min(1),
  decisions: z.record(z.string(), z.enum(["approve", "reject"])).default({}),
});

export function makeChatHandler(deps: HandlerDeps = defaultDeps) {
  return async (request: Request): Promise<Response> => {
    const admin = await guard(request, deps);
    if (!admin) return notFound();
    const apiKey = deps.apiKey();
    if (!apiKey) return json({ error: "missing_api_key" }, 503);

    let body: z.infer<typeof ChatBody>;
    try {
      body = ChatBody.parse(await readJson(request));
    } catch {
      return json({ error: "bad_request" }, 400);
    }

    const started = Date.now();
    try {
      const result = await runTurn(body.messages as never, body.decisions, {
        createMessage: deps.createMessage(apiKey),
        tools: deps.tools,
        toolCtx: deps.toolContext(),
        model: deps.model(),
        now: () => new Date(),
      });
      logEvent("playground_turn", { outcome: result.stop, duration_ms: Date.now() - started });
      return json(result);
    } catch (e) {
      const code =
        e instanceof Anthropic.APIError ? `anthropic_${e.status ?? "network"}` : "internal";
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
