/**
 * Provider-neutral tool-use loop of the admin playground (ADR-0022). It
 * simulates how an MCP client uses our server: same registry, same
 * descriptions and input schemas, same server instructions, same error texts.
 * Tools run in process over a synthetic data source (never a real account).
 *
 * Stateless: the browser keeps the native history and sends it back each
 * turn. Nothing here persists or logs content (CLAUDE.md principle 4).
 */

import {
  READ_ONLY_ANNOTATIONS,
  SERVER_INSTRUCTIONS,
  executeTool,
  type ToolContext,
  type ToolDefinition,
} from "@cd/tools";
import { z } from "zod";
import { errorCode, toolErrorText } from "@/lib/mcp-server";
import { logEvent } from "@/lib/log";
import {
  buildView,
  type Provider,
  type ToolCall,
  type ToolOutcome,
  type ToolSpec,
  type ViewItem,
} from "./provider";

/** Hard cap of model calls per user turn (cost and quota guard). */
export const MAX_STEPS = 12;
export const REJECTED_TEXT =
  "La persona no autorizó esta acción, así que no se ejecutó. Pregúntale qué prefiere hacer.";
export const UNKNOWN_TOOL_TEXT = "Herramienta desconocida.";

export type Annotations = typeof READ_ONLY_ANNOTATIONS;

/** MCP annotations of a tool: read-only unless the tool declares its own (Etapa 3 adds some). */
export function annotationsFor(tool: ToolDefinition): Annotations {
  const own = (tool as { annotations?: Partial<Annotations> }).annotations;
  return { ...READ_ONLY_ANNOTATIONS, ...own };
}

/** Like Claude.ai: anything that is not read-only, or is destructive, needs the person's OK. */
export function needsConfirmation(tool: ToolDefinition): boolean {
  const a = annotationsFor(tool);
  return !a.readOnlyHint || a.destructiveHint;
}

/** JSON Schema of a tool's input, as the MCP server publishes it. */
export function inputJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.inputSchema, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export function toolSpecs(tools: readonly ToolDefinition[]): ToolSpec[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: inputJsonSchema(t),
  }));
}

const PREAMBLE =
  "La persona conectó el conector MCP «control-diabetes» y puedes usar sus herramientas. " +
  "Estas son las instrucciones que publica ese servidor MCP:";

/** Time zone of the synthetic person (SyntheticDataSource profile). */
const DEMO_TZ = "America/Santiago";

export function systemPrompt(now: Date): string {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: DEMO_TZ,
    dateStyle: "short",
    timeStyle: "short",
  }).format(now);
  return (
    `${PREAMBLE}\n\n${SERVER_INSTRUCTIONS}\n\n` +
    `Fecha y hora actual: ${local} en la hora local de la persona (${DEMO_TZ}); ` +
    `${now.toISOString()} en UTC.`
  );
}

export type Decisions = Record<string, "approve" | "reject">;

export type TurnStop =
  "end_turn" | "awaiting_confirmation" | "max_steps" | "max_tokens" | "refusal" | "other";

export interface TurnResult {
  /** Native history (round-trips through the browser unchanged). */
  messages: unknown[];
  view: ViewItem[];
  stop: TurnStop;
  /** Tool call ids waiting for the admin's confirmation. */
  pending: string[];
  model: string | null;
  provider: string;
}

export interface TurnDeps {
  provider: Provider;
  tools: readonly ToolDefinition[];
  toolCtx: ToolContext;
  now(): Date;
}

async function runOne(call: ToolCall, deps: TurnDeps, decisions: Decisions): Promise<ToolOutcome> {
  const base = { id: call.id, name: call.name };
  const tool = deps.tools.find((t) => t.name === call.name);
  if (!tool) return { ...base, content: UNKNOWN_TOOL_TEXT, isError: true };
  if (needsConfirmation(tool) && decisions[call.id] !== "approve") {
    return { ...base, content: REJECTED_TEXT, isError: true };
  }
  const started = Date.now();
  try {
    const out = await executeTool(tool, call.input, deps.toolCtx);
    logEvent("tool_call", { tool: tool.name, outcome: "ok", duration_ms: Date.now() - started });
    return { ...base, content: JSON.stringify(out), isError: false };
  } catch (e) {
    logEvent("tool_call", {
      tool: tool.name,
      outcome: "error",
      error_code: errorCode(e),
      duration_ms: Date.now() - started,
    });
    return { ...base, content: toolErrorText(e, tool), isError: true };
  }
}

function needingConfirmation(calls: ToolCall[], deps: TurnDeps): string[] {
  return calls
    .filter((c) => {
      const tool = deps.tools.find((t) => t.name === c.name);
      return tool !== undefined && needsConfirmation(tool);
    })
    .map((c) => c.id);
}

/**
 * Runs one user turn. `text` starts a new user message; without it, the
 * history must end with tool calls waiting for confirmation, which are
 * resolved first with `decisions`.
 */
export async function runTurn(
  history: unknown[],
  text: string | null,
  decisions: Decisions,
  deps: TurnDeps,
): Promise<TurnResult> {
  const { provider } = deps;
  const messages = [...history];
  let model: string | null = null;
  const done = (stop: TurnStop, pending: string[] = []): TurnResult => ({
    messages,
    view: buildView(provider, messages),
    stop,
    pending,
    model,
    provider: provider.name,
  });

  const waiting = messages.length > 0 ? provider.callsIn(messages.at(-1)) : [];
  if (waiting.length > 0) {
    const outcomes = await Promise.all(waiting.map((c) => runOne(c, deps, decisions)));
    messages.push(provider.toolResultsMessage(outcomes));
  }
  if (text !== null) messages.push(provider.userMessage(text));

  const specs = toolSpecs(deps.tools);
  for (let step = 0; step < MAX_STEPS; step++) {
    const result = await provider.step(messages, systemPrompt(deps.now()), specs);
    model = result.model;
    messages.push(result.message);

    // A refusal or a cut-off output can leave a partial tool call: never run it.
    if (result.stop === "refusal" || result.stop === "max_tokens") return done(result.stop);
    if (result.stop !== "tool_use" || result.calls.length === 0) {
      return done(result.stop === "end_turn" ? "end_turn" : "other");
    }
    const pending = needingConfirmation(result.calls, deps);
    if (pending.length > 0) return done("awaiting_confirmation", pending);

    const outcomes = await Promise.all(result.calls.map((c) => runOne(c, deps, {})));
    messages.push(provider.toolResultsMessage(outcomes));
  }
  return done("max_steps");
}
