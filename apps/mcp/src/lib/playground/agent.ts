/**
 * Tool-use loop of the admin playground (ADR-0022). It simulates how an MCP
 * client (Claude.ai) uses our server: same registry, same descriptions and
 * input schemas, same server instructions, same error texts. Tools run in
 * process over a synthetic data source (never a real account).
 *
 * Stateless: the browser keeps the conversation and sends it back each turn.
 * Nothing here persists or logs content (CLAUDE.md principle 4).
 */

import type Anthropic from "@anthropic-ai/sdk";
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

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;
type ToolUse = Anthropic.Beta.Messages.BetaToolUseBlock;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

export const DEFAULT_MODEL = "claude-opus-5-5";
/** Hard cap of model calls per user turn (cost guard). */
export const MAX_STEPS = 12;
export const REJECTED_TEXT =
  "La persona no autorizó esta acción, así que no se ejecutó. Pregúntale qué prefiere hacer.";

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

export function anthropicTools(
  tools: readonly ToolDefinition[],
): Anthropic.Beta.Messages.BetaTool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: inputJsonSchema(t) as Anthropic.Beta.Messages.BetaTool.InputSchema,
  }));
}

const PREAMBLE =
  "Eres Claude. La persona conectó el conector MCP «control-diabetes» y puedes usar sus herramientas. " +
  "Estas son las instrucciones que publica ese servidor MCP:";

/** Stable part first (cacheable), the date last. */
export function systemPrompt(now: Date): Anthropic.Beta.Messages.BetaTextBlockParam[] {
  return [
    {
      type: "text",
      text: `${PREAMBLE}\n\n${SERVER_INSTRUCTIONS}`,
      cache_control: { type: "ephemeral" },
    },
    { type: "text", text: `Fecha y hora actual (UTC): ${now.toISOString()}` },
  ];
}

/**
 * Content to keep in the history. After a mid-output server-side fallback,
 * thinking and tool_use blocks before the last `fallback` block belong to the
 * declined attempt and must not be echoed back (the fallback block stays).
 */
export function echoable(content: readonly ContentBlock[]): ContentBlock[] {
  let boundary = -1;
  content.forEach((b, i) => {
    if (b.type === "fallback") boundary = i;
  });
  if (boundary < 0) return [...content];
  const dropBefore = new Set(["thinking", "redacted_thinking", "tool_use"]);
  return content.filter((b, i) => i >= boundary || !dropBefore.has(b.type));
}

export type Decisions = Record<string, "approve" | "reject">;

export type TurnStop =
  "end_turn" | "awaiting_confirmation" | "max_steps" | "max_tokens" | "refusal" | "other";

export interface TurnResult {
  messages: MessageParam[];
  stop: TurnStop;
  /** tool_use ids waiting for the admin's confirmation. */
  pending: string[];
  model: string | null;
}

export interface TurnDeps {
  createMessage(params: CreateParams): Promise<Message>;
  tools: readonly ToolDefinition[];
  toolCtx: ToolContext;
  model: string;
  now(): Date;
}

function toolUsesOf(message: MessageParam | undefined): ToolUse[] {
  if (!message || message.role !== "assistant" || typeof message.content === "string") return [];
  return message.content.filter((b): b is ToolUse => b.type === "tool_use");
}

async function runOne(use: ToolUse, deps: TurnDeps, decisions: Decisions): Promise<ToolResult> {
  const tool = deps.tools.find((t) => t.name === use.name);
  if (!tool) {
    return {
      type: "tool_result",
      tool_use_id: use.id,
      is_error: true,
      content: "Herramienta desconocida.",
    };
  }
  if (needsConfirmation(tool) && decisions[use.id] !== "approve") {
    return { type: "tool_result", tool_use_id: use.id, is_error: true, content: REJECTED_TEXT };
  }
  const started = Date.now();
  try {
    const out = await executeTool(tool, use.input, deps.toolCtx);
    logEvent("tool_call", { tool: tool.name, outcome: "ok", duration_ms: Date.now() - started });
    return { type: "tool_result", tool_use_id: use.id, content: JSON.stringify(out) };
  } catch (e) {
    logEvent("tool_call", {
      tool: tool.name,
      outcome: "error",
      error_code: errorCode(e),
      duration_ms: Date.now() - started,
    });
    return { type: "tool_result", tool_use_id: use.id, is_error: true, content: toolErrorText(e) };
  }
}

function pendingConfirmations(uses: ToolUse[], deps: TurnDeps): string[] {
  return uses
    .filter((u) => {
      const tool = deps.tools.find((t) => t.name === u.name);
      return tool !== undefined && needsConfirmation(tool);
    })
    .map((u) => u.id);
}

/**
 * Runs one user turn. If the history ends with tool calls (a turn that was
 * waiting for confirmation), they are resolved first with `decisions`.
 */
export async function runTurn(
  history: MessageParam[],
  decisions: Decisions,
  deps: TurnDeps,
): Promise<TurnResult> {
  const messages = [...history];
  let model: string | null = null;

  const waiting = toolUsesOf(messages.at(-1));
  if (waiting.length > 0) {
    const results = await Promise.all(waiting.map((u) => runOne(u, deps, decisions)));
    messages.push({ role: "user", content: results });
  }

  const tools = anthropicTools(deps.tools);
  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await deps.createMessage({
      model: deps.model,
      max_tokens: 16000,
      thinking: { type: "adaptive", display: "summarized" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(deps.now()),
      tools,
      messages,
    });
    model = response.model;
    const content = echoable(response.content);
    messages.push({ role: "assistant", content });

    if (response.stop_reason === "refusal")
      return { messages, stop: "refusal", pending: [], model };
    if (response.stop_reason === "max_tokens")
      return { messages, stop: "max_tokens", pending: [], model };
    const uses = content.filter((b): b is ToolUse => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || uses.length === 0) {
      return {
        messages,
        stop: response.stop_reason === "end_turn" ? "end_turn" : "other",
        pending: [],
        model,
      };
    }
    const pending = pendingConfirmations(uses, deps);
    if (pending.length > 0) return { messages, stop: "awaiting_confirmation", pending, model };

    const results = await Promise.all(uses.map((u) => runOne(u, deps, {})));
    messages.push({ role: "user", content: results });
  }
  return { messages, stop: "max_steps", pending: [], model };
}
