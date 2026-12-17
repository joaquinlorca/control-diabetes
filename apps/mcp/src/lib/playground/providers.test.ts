/**
 * Provider adapters of the playground: native formats in and out, with fake
 * SDK responses (no network). The Gemini shapes follow a real response
 * captured on 2026-12-16 (function call with id and thoughtSignature).
 */

import { describe, expect, it } from "vitest";
import { echoable } from "./anthropic";
import { geminiProvider, type GenerateContent } from "./gemini";
import { buildView, type ToolSpec } from "./provider";
import { providerConfig } from "./handlers";

const TOOLS: ToolSpec[] = [
  { name: "get_x", description: "d", inputSchema: { type: "object", properties: {} } },
];

function gemini(responses: object[]) {
  const requests: Parameters<GenerateContent>[0][] = [];
  const provider = geminiProvider(async (params) => {
    requests.push(params);
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    return r as never;
  }, "gemini-flash-latest");
  return { provider, requests };
}

describe("gemini adapter", () => {
  it("sends the system prompt, tools as JSON Schema, and the history unchanged", async () => {
    const { provider, requests } = gemini([
      {
        modelVersion: "gemini-3.8-flash",
        candidates: [
          {
            finishReason: "STOP",
            content: {
              role: "model",
              parts: [
                { text: "mirando…", thought: true },
                {
                  functionCall: { id: "c1", name: "get_x", args: { a: 1 } },
                  thoughtSignature: "SIG",
                },
              ],
            },
          },
        ],
      },
    ]);
    const history = [provider.userMessage("hola")];
    const step = await provider.step(history, "SYSTEM", TOOLS);
    const req = requests[0];
    expect(req?.model).toBe("gemini-flash-latest");
    expect(req?.config?.systemInstruction).toBe("SYSTEM");
    expect(req?.config?.tools).toEqual([
      {
        functionDeclarations: [
          { name: "get_x", description: "d", parametersJsonSchema: TOOLS[0]?.inputSchema },
        ],
      },
    ]);
    expect(step.stop).toBe("tool_use");
    expect(step.model).toBe("gemini-3.8-flash");
    expect(step.calls).toEqual([{ id: "c1", name: "get_x", input: { a: 1 } }]);
    // The thought signature must round-trip untouched.
    expect(JSON.stringify(step.message)).toContain("SIG");
    expect(provider.callsIn(step.message)).toEqual(step.calls);
  });

  it("returns tool results as functionResponse parts and pairs them in the view", () => {
    const { provider } = gemini([]);
    const model = {
      role: "model",
      parts: [
        { functionCall: { id: "c1", name: "get_x", args: {} } },
        { functionCall: { name: "get_x", args: {} } },
      ],
    };
    const results = provider.toolResultsMessage([
      { id: "c1", name: "get_x", content: '{"ok":true}', isError: false },
      { id: "gen:1:get_x", name: "get_x", content: "No se pudo.", isError: true },
    ]) as { parts: { functionResponse: Record<string, unknown> }[] };
    expect(results.parts[0]?.functionResponse).toEqual({
      id: "c1",
      name: "get_x",
      response: { output: { ok: true } },
    });
    // Invented ids are never sent back to Gemini.
    expect(results.parts[1]?.functionResponse).toEqual({
      name: "get_x",
      response: { error: "No se pudo." },
    });

    const view = buildView(provider, [provider.userMessage("hola"), model, results]);
    expect(view[0]).toEqual({ role: "user", text: "hola" });
    const parts = view[1]?.role === "assistant" ? view[1].parts : [];
    expect(parts[0]).toMatchObject({ type: "tool", id: "c1", result: { isError: false } });
    expect(parts[1]).toMatchObject({ type: "tool", id: "gen:1:get_x", result: { isError: true } });
  });

  it("maps blocked and safety stops to refusal, and text to end_turn", async () => {
    const { provider } = gemini([
      { promptFeedback: { blockReason: "SAFETY" } },
      { candidates: [{ finishReason: "SAFETY", content: { role: "model", parts: [] } }] },
      {
        candidates: [
          { finishReason: "STOP", content: { role: "model", parts: [{ text: "hola" }] } },
        ],
      },
      {
        candidates: [
          { finishReason: "MAX_TOKENS", content: { role: "model", parts: [{ text: "ho" }] } },
        ],
      },
    ]);
    const stops = [];
    for (let i = 0; i < 4; i++) stops.push((await provider.step([], "S", TOOLS)).stop);
    expect(stops).toEqual(["refusal", "refusal", "end_turn", "max_tokens"]);
  });
});

describe("gemini retries", () => {
  it("retries transient 503s and gives up on quota errors", async () => {
    let calls = 0;
    const ok = {
      candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text: "hola" }] } }],
    };
    const flaky = geminiProvider(
      async () => {
        calls++;
        if (calls < 3) throw Object.assign(new Error("busy"), { status: 503 });
        return ok as never;
      },
      "m",
      async () => undefined,
    );
    expect((await flaky.step([], "S", TOOLS)).stop).toBe("end_turn");
    expect(calls).toBe(3);

    let quota = 0;
    const limited = geminiProvider(
      async () => {
        quota++;
        throw Object.assign(new Error("quota"), { status: 429 });
      },
      "m",
      async () => undefined,
    );
    await expect(limited.step([], "S", TOOLS)).rejects.toThrow("quota");
    expect(quota).toBe(1);
  });
});

describe("anthropic echoable", () => {
  it("keeps everything when there was no fallback", () => {
    const c = [{ type: "thinking" }, { type: "text" }] as never[];
    expect(echoable(c)).toEqual(c);
  });

  it("drops thinking and tool_use from the declined attempt, keeping the fallback block", () => {
    const c = [
      { type: "thinking", n: 1 },
      { type: "text", n: 2 },
      { type: "tool_use", n: 3 },
      { type: "fallback", n: 4 },
      { type: "thinking", n: 5 },
      { type: "tool_use", n: 6 },
    ] as never[];
    expect(echoable(c).map((b) => (b as unknown as { n: number }).n)).toEqual([2, 4, 5, 6]);
  });
});

describe("providerConfig", () => {
  it("prefers Gemini when its key is set, unless PLAYGROUND_PROVIDER says otherwise", () => {
    expect(providerConfig({ GEMINI_API_KEY: "k" })).toEqual({
      name: "gemini",
      model: "gemini-flash-lite-latest",
      keyVar: "GEMINI_API_KEY",
      hasKey: true,
    });
    expect(providerConfig({})).toMatchObject({
      name: "anthropic",
      model: "claude-opus-5-5",
      hasKey: false,
    });
    expect(
      providerConfig({
        GEMINI_API_KEY: "k",
        PLAYGROUND_PROVIDER: "anthropic",
        PLAYGROUND_MODEL: "claude-haiku-5-5",
      }),
    ).toMatchObject({
      name: "anthropic",
      model: "claude-haiku-5-5",
      keyVar: "ANTHROPIC_API_KEY",
      hasKey: false,
    });
  });
});
