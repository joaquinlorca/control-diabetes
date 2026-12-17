/**
 * Anthropic Messages API adapter of the admin playground (ADR-0022).
 * Adaptive thinking with summaries, server-side fallback on refusals.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type {
  Described,
  Provider,
  Step,
  StepStop,
  ToolCall,
  ToolOutcome,
  ToolSpec,
} from "./provider";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

export type CreateMessage = (params: CreateParams) => Promise<Message>;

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

type Block = { type: string; [k: string]: unknown };

function blocks(message: unknown): Block[] {
  const content = (message as { content?: unknown }).content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

function stopOf(reason: string | null): StepStop {
  if (reason === "tool_use") return "tool_use";
  if (reason === "end_turn") return "end_turn";
  if (reason === "max_tokens") return "max_tokens";
  if (reason === "refusal") return "refusal";
  return "other";
}

export function anthropicProvider(createMessage: CreateMessage, model: string): Provider {
  return {
    name: "anthropic",
    userMessage: (text): MessageParam => ({ role: "user", content: text }),
    toolResultsMessage: (outcomes: ToolOutcome[]): MessageParam => ({
      role: "user",
      content: outcomes.map((o) => ({
        type: "tool_result" as const,
        tool_use_id: o.id,
        content: o.content,
        ...(o.isError ? { is_error: true } : {}),
      })),
    }),
    callsIn(message): ToolCall[] {
      if ((message as { role?: string }).role !== "assistant") return [];
      return blocks(message)
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: String(b.id), name: String(b.name), input: b.input }));
    },
    async step(history, system, tools: ToolSpec[]): Promise<Step> {
      const response = await createMessage({
        model,
        max_tokens: 16000,
        thinking: { type: "adaptive", display: "summarized" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: system }],
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
        })),
        messages: history as MessageParam[],
      });
      const content = echoable(response.content);
      const stop = stopOf(response.stop_reason);
      const calls =
        stop === "tool_use"
          ? content
              .filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use")
              .map((b) => ({ id: b.id, name: b.name, input: b.input }))
          : [];
      return { message: { role: "assistant", content }, calls, stop, model: response.model };
    },
    describe(message): Described {
      const role = (message as { role?: string }).role;
      const content = (message as { content?: unknown }).content;
      if (role === "user" && typeof content === "string")
        return { kind: "user_text", text: content };
      if (role === "user") {
        const results = blocks(message).filter((b) => b.type === "tool_result");
        return {
          kind: "tool_results",
          results: results.map((r) => ({
            id: String(r.tool_use_id),
            content: typeof r.content === "string" ? r.content : JSON.stringify(r.content),
            isError: r.is_error === true,
          })),
        };
      }
      if (role === "assistant") {
        const parts: Extract<Described, { kind: "assistant" }>["parts"] = [];
        for (const b of blocks(message)) {
          if (b.type === "text") parts.push({ type: "text", text: String(b.text) });
          else if (b.type === "thinking" && b.thinking)
            parts.push({ type: "thinking", text: String(b.thinking) });
          else if (b.type === "tool_use")
            parts.push({ type: "tool", id: String(b.id), name: String(b.name), input: b.input });
        }
        return { kind: "assistant", parts };
      }
      return { kind: "other" };
    },
  };
}
