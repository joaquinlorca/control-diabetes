/**
 * Gemini API adapter of the public MCP demo (ADR-0022), with @google/genai.
 * Model parts (including `thoughtSignature`) are kept exactly as returned:
 * Gemini 3+ rejects function calling turns whose signatures were dropped.
 */

import type {
  Content,
  GenerateContentParameters,
  GenerateContentResponse,
  Part,
} from "@google/genai";
import type {
  Described,
  Provider,
  Step,
  StepStop,
  ToolCall,
  ToolOutcome,
  ToolSpec,
} from "./provider";

/**
 * Alias that tracks the current Flash-Lite model. Measured on 2026-12-16 on the
 * free tier: 8-14 s per turn with one or two tools, against 50-170 s (and
 * 429s) for `gemini-flash-latest`, with answers of similar quality.
 */
export const GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest";

export type GenerateContent = (
  params: GenerateContentParameters,
) => Promise<GenerateContentResponse>;

/**
 * The `-latest` aliases and `parametersJsonSchema` are served by v1beta; the
 * SDK's default (v1) answers 404 for the alias (verified on 2026-12-16).
 */
export const GEMINI_API_VERSION = "v1beta";

/** Prefix of ids we invent when a function call comes without one (never sent back to Gemini). */
const SYNTHETIC_ID = "gen:";

function parts(message: unknown): Part[] {
  const p = (message as Content | undefined)?.parts;
  return Array.isArray(p) ? p : [];
}

function callsOf(message: unknown): ToolCall[] {
  const out: ToolCall[] = [];
  parts(message).forEach((p, i) => {
    if (!p.functionCall?.name) return;
    out.push({
      id: p.functionCall.id ?? `${SYNTHETIC_ID}${i}:${p.functionCall.name}`,
      name: p.functionCall.name,
      input: p.functionCall.args ?? {},
    });
  });
  return out;
}

const REFUSALS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "RECITATION",
  "IMAGE_SAFETY",
]);

function stopOf(finish: string | undefined, calls: number): StepStop {
  if (calls > 0) return "tool_use";
  if (finish === "STOP") return "end_turn";
  if (finish === "MAX_TOKENS") return "max_tokens";
  if (finish && REFUSALS.has(finish)) return "refusal";
  return "other";
}

/** Retries for Gemini's transient "high demand" answers (503). Quota errors (429) are not retried. */
const RETRY_DELAYS_MS = [2000, 5000];

function isOverloaded(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { status?: unknown }).status === 503;
}

export function geminiProvider(
  generateContent: GenerateContent,
  model: string,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Provider {
  async function generate(params: Parameters<GenerateContent>[0]) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await generateContent(params);
      } catch (e) {
        const delay = RETRY_DELAYS_MS[attempt];
        if (!isOverloaded(e) || delay === undefined) throw e;
        await sleep(delay);
      }
    }
  }

  return {
    name: "gemini",
    userMessage: (text): Content => ({ role: "user", parts: [{ text }] }),
    toolResultsMessage: (outcomes: ToolOutcome[]): Content => ({
      role: "user",
      parts: outcomes.map((o) => {
        let output: unknown = o.content;
        try {
          output = JSON.parse(o.content);
        } catch {
          // Error texts are plain strings.
        }
        return {
          functionResponse: {
            ...(o.id.startsWith(SYNTHETIC_ID) ? {} : { id: o.id }),
            name: o.name,
            response: o.isError ? { error: output } : { output },
          },
        };
      }),
    }),
    callsIn: (message) =>
      (message as Content | undefined)?.role === "model" ? callsOf(message) : [],
    async step(history, system, tools: ToolSpec[]): Promise<Step> {
      const response = await generate({
        model,
        contents: history as Content[],
        config: {
          systemInstruction: system,
          maxOutputTokens: 16000,
          thinkingConfig: { includeThoughts: true },
          tools: [
            {
              functionDeclarations: tools.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.inputSchema,
              })),
            },
          ],
        },
      });
      const candidate = response.candidates?.[0];
      const content: Content = { role: "model", parts: candidate?.content?.parts ?? [] };
      if (!candidate) {
        // Prompt blocked before any output.
        const blocked = response.promptFeedback?.blockReason !== undefined;
        return {
          message: content,
          calls: [],
          stop: blocked ? "refusal" : "other",
          model: response.modelVersion ?? null,
        };
      }
      const calls = callsOf(content);
      return {
        message: content,
        calls,
        stop: stopOf(candidate.finishReason, calls.length),
        model: response.modelVersion ?? null,
      };
    },
    describe(message): Described {
      const c = message as Content | undefined;
      const ps = parts(c);
      if (c?.role === "user") {
        const responses = ps.filter((p) => p.functionResponse);
        if (responses.length === 0)
          return { kind: "user_text", text: ps.map((p) => p.text ?? "").join("") };
        return {
          kind: "tool_results",
          results: responses.map((p, i) => {
            const fr = p.functionResponse ?? {};
            const r = (fr.response ?? {}) as { output?: unknown; error?: unknown };
            const isError = "error" in r;
            const value = isError ? r.error : r.output;
            return {
              id: fr.id ?? `${SYNTHETIC_ID}${i}:${fr.name ?? ""}`,
              content: typeof value === "string" ? value : JSON.stringify(value),
              isError,
            };
          }),
        };
      }
      if (c?.role === "model") {
        const out: Extract<Described, { kind: "assistant" }>["parts"] = [];
        const calls = callsOf(c);
        let callIndex = 0;
        for (const p of ps) {
          if (p.functionCall) {
            const call = calls[callIndex++];
            if (call) out.push({ type: "tool", ...call });
          } else if (p.text && p.thought) out.push({ type: "thinking", text: p.text });
          else if (p.text) out.push({ type: "text", text: p.text });
        }
        return { kind: "assistant", parts: out };
      }
      return { kind: "other" };
    },
  };
}
