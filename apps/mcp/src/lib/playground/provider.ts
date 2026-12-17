/**
 * LLM provider contract of the admin playground (ADR-0022). The loop in
 * agent.ts is provider-neutral; each adapter translates its own native message
 * format, which round-trips through the browser unchanged (thinking blocks and
 * thought signatures must be echoed back exactly as returned).
 */

export type ProviderName = "anthropic" | "gemini";

/** A tool as the MCP server publishes it: name, description, JSON Schema of the input. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolOutcome {
  id: string;
  name: string;
  /** JSON text of the tool output, or the safe error text. */
  content: string;
  isError: boolean;
}

export type StepStop = "tool_use" | "end_turn" | "max_tokens" | "refusal" | "other";

export interface Step {
  /** Assistant message to append to the history, in the provider's native format. */
  message: unknown;
  calls: ToolCall[];
  stop: StepStop;
  model: string | null;
}

/** Provider-neutral rendering for the UI. */
export type ViewPart =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      input: unknown;
      result?: { content: string; isError: boolean };
    };

export type ViewItem = { role: "user"; text: string } | { role: "assistant"; parts: ViewPart[] };

/** What one native message contains, as seen by the generic view builder. */
export type Described =
  | { kind: "user_text"; text: string }
  | {
      kind: "assistant";
      parts: (ViewPart | { type: "tool"; id: string; name: string; input: unknown })[];
    }
  | { kind: "tool_results"; results: { id: string; content: string; isError: boolean }[] }
  | { kind: "other" };

export interface Provider {
  name: ProviderName;
  userMessage(text: string): unknown;
  toolResultsMessage(outcomes: ToolOutcome[]): unknown;
  /** Tool calls of a native assistant message (used to resume a turn waiting for confirmation). */
  callsIn(message: unknown): ToolCall[];
  step(history: unknown[], system: string, tools: ToolSpec[]): Promise<Step>;
  describe(message: unknown): Described;
}

/** Builds the UI view of a native history, pairing each tool call with its result. */
export function buildView(provider: Provider, history: unknown[]): ViewItem[] {
  const described = history.map((m) => provider.describe(m));
  const results = new Map<string, { content: string; isError: boolean }>();
  for (const d of described)
    if (d.kind === "tool_results") for (const r of d.results) results.set(r.id, r);
  const view: ViewItem[] = [];
  for (const d of described) {
    if (d.kind === "user_text") view.push({ role: "user", text: d.text });
    if (d.kind === "assistant") {
      view.push({
        role: "assistant",
        parts: d.parts.map((p): ViewPart => {
          if (p.type !== "tool") return p;
          const result = results.get(p.id);
          return result ? { ...p, result } : p;
        }),
      });
    }
  }
  return view;
}
