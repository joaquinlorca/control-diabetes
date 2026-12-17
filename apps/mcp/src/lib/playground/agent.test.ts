/**
 * Provider-neutral playground loop with a scripted provider and fake tools.
 * No network, no real data (synthetic values only).
 */

import {
  READ_ONLY_ANNOTATIONS,
  SERVER_INSTRUCTIONS,
  TOOLS,
  type ToolContext,
  type ToolDefinition,
} from "@cd/tools";
import { createMcpHandler } from "mcp-handler";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { registerAll } from "@/lib/mcp-server";
import {
  REJECTED_TEXT,
  needsConfirmation,
  runTurn,
  systemPrompt,
  toolSpecs,
  type TurnDeps,
} from "./agent";
import { anthropicProvider } from "./anthropic";
import type { Step } from "./provider";

/** executeTool records MCP activity first; nothing else of the data source is used by the fake tools. */
const ctx = { data: { touch: async () => ({ requested: false }) } } as unknown as ToolContext;

function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error("missing value");
  return v;
}

function fakeTool(name: string, extra: Partial<ToolDefinition> & { annotations?: object } = {}) {
  const calls: unknown[] = [];
  const tool = {
    name,
    title: name,
    description: `desc ${name}`,
    inputSchema: z.object({ x: z.number().optional() }),
    outputSchema: z.object({ ok: z.boolean() }),
    async run(input: unknown) {
      calls.push(input);
      return { ok: true };
    },
    ...extra,
  } as unknown as ToolDefinition;
  return { tool, calls };
}

/**
 * The Anthropic adapter over a scripted model: it exercises the real native
 * format end to end without any network.
 */
type Reply = { stop: string; content: object[] };
function scripted(replies: Reply[]) {
  const requests: unknown[] = [];
  const provider = anthropicProvider(async (params) => {
    requests.push(structuredClone(params));
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    return { model: "fake-model", stop_reason: r.stop, content: r.content } as never;
  }, "claude-opus-5-5");
  return { provider, requests };
}

const deps = (tools: ToolDefinition[], provider: TurnDeps["provider"]): TurnDeps => ({
  provider,
  tools,
  toolCtx: ctx,
  now: () => new Date("2026-12-16T12:00:00Z"),
});

const toolUse = (id: string, name: string, input: object = {}) => ({
  type: "tool_use",
  id,
  name,
  input,
});

describe("runTurn", () => {
  it("runs read tools in process and feeds the results back", async () => {
    const read = fakeTool("read_it");
    const { provider, requests } = scripted([
      { stop: "tool_use", content: [toolUse("t1", "read_it", { x: 1 })] },
      { stop: "end_turn", content: [{ type: "text", text: "listo" }] },
    ]);
    const r = await runTurn([], "hola", {}, deps([read.tool], provider));
    expect(r.stop).toBe("end_turn");
    expect(read.calls).toEqual([{ x: 1 }]);
    expect(requests).toHaveLength(2);
    const tool = must(r.view[1]);
    expect(tool.role).toBe("assistant");
    expect(tool.role === "assistant" && tool.parts[0]).toMatchObject({
      type: "tool",
      name: "read_it",
      result: { isError: false },
    });
    expect(r.view.at(-1)).toEqual({ role: "assistant", parts: [{ type: "text", text: "listo" }] });
  });

  it("returns the safe generic error text when a tool fails", async () => {
    const boom = fakeTool("boom", {
      run: async () => {
        throw new Error("secret internal detail");
      },
    } as never);
    const { provider } = scripted([
      { stop: "tool_use", content: [toolUse("t1", "boom")] },
      { stop: "end_turn", content: [{ type: "text", text: "ok" }] },
    ]);
    const r = await runTurn([], "hola", {}, deps([boom.tool], provider));
    const res = (must(r.messages[2]) as { content: { content: string; is_error: boolean }[] })
      .content[0];
    expect(res?.is_error).toBe(true);
    expect(res?.content).not.toContain("secret");
  });

  it("stops before a write tool and waits for confirmation", async () => {
    const write = fakeTool("write_it", {
      annotations: { ...READ_ONLY_ANNOTATIONS, readOnlyHint: false },
    });
    const { provider } = scripted([{ stop: "tool_use", content: [toolUse("w1", "write_it")] }]);
    const r = await runTurn([], "anota", {}, deps([write.tool], provider));
    expect(r.stop).toBe("awaiting_confirmation");
    expect(r.pending).toEqual(["w1"]);
    expect(write.calls).toHaveLength(0);
  });

  it("runs the write tool only when approved", async () => {
    const write = fakeTool("write_it", {
      annotations: { ...READ_ONLY_ANNOTATIONS, readOnlyHint: false },
    });
    const history = [
      { role: "user", content: "anota" },
      { role: "assistant", content: [toolUse("w1", "write_it")] },
    ];
    const { provider } = scripted([{ stop: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    const r = await runTurn(history, null, { w1: "approve" }, deps([write.tool], provider));
    expect(write.calls).toHaveLength(1);
    expect(r.stop).toBe("end_turn");
  });

  it("tells the model when the admin rejects a write", async () => {
    const write = fakeTool("write_it", {
      annotations: { ...READ_ONLY_ANNOTATIONS, readOnlyHint: false },
    });
    const history = [
      { role: "user", content: "anota" },
      { role: "assistant", content: [toolUse("w1", "write_it")] },
    ];
    const { provider } = scripted([{ stop: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    const r = await runTurn(history, null, { w1: "reject" }, deps([write.tool], provider));
    expect(write.calls).toHaveLength(0);
    const res = (must(r.messages[2]) as { content: { content: string; is_error: boolean }[] })
      .content[0];
    expect(res).toMatchObject({ is_error: true, content: REJECTED_TEXT });
  });

  it("caps the number of model calls per turn", async () => {
    const read = fakeTool("read_it");
    const loop = Array.from({ length: 20 }, (_, i) => ({
      stop: "tool_use",
      content: [toolUse(`t${i}`, "read_it")],
    }));
    const { provider, requests } = scripted(loop);
    const r = await runTurn([], "hola", {}, deps([read.tool], provider));
    expect(r.stop).toBe("max_steps");
    expect(requests.length).toBeLessThanOrEqual(12);
  });

  it("never runs a tool call cut off by a refusal or max_tokens", async () => {
    for (const stop of ["refusal", "max_tokens"]) {
      const read = fakeTool("read_it");
      const { provider } = scripted([{ stop, content: [toolUse("t1", "read_it")] }]);
      const r = await runTurn([], "hola", {}, deps([read.tool], provider));
      expect(r.stop).toBe(stop);
      expect(read.calls).toHaveLength(0);
    }
  });

  it("works with any provider through the neutral contract", async () => {
    const read = fakeTool("read_it");
    const steps: Step[] = [
      {
        message: { m: 1 },
        calls: [{ id: "a", name: "read_it", input: {} }],
        stop: "tool_use",
        model: "x",
      },
      { message: { m: 2 }, calls: [], stop: "end_turn", model: "x" },
    ];
    const seen: unknown[][] = [];
    const r = await runTurn(
      [],
      "hola",
      {},
      {
        ...deps([read.tool], {
          name: "gemini",
          userMessage: (text) => ({ user: text }),
          toolResultsMessage: (o) => ({ results: o }),
          callsIn: () => [],
          step: async (history) => {
            seen.push([...history]);
            return must(steps.shift());
          },
          describe: () => ({ kind: "other" }),
        }),
      },
    );
    expect(r.stop).toBe("end_turn");
    expect(r.provider).toBe("gemini");
    expect(read.calls).toHaveLength(1);
    expect(seen[1]).toHaveLength(3); // user, model call, tool results
  });
});

describe("fidelity with /api/mcp", () => {
  it("asks for confirmation exactly for the writes (annotations ADR-0013, preferences ADR-0024)", () => {
    const writes = TOOLS.filter((t) => needsConfirmation(t))
      .map((t) => t.name)
      .sort();
    expect(writes).toEqual([
      "add_context_tag",
      "annotate_meal",
      "delete_annotation",
      "set_reminder_preferences",
    ]);
  });

  it("sends the registry descriptions and the same input schemas the MCP server lists", async () => {
    const handler = createMcpHandler(registerAll, { serverInfo: { name: "test", version: "0" } });
    const res = await handler(
      new Request("https://mcp.example/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    const text = await res.text();
    const line = text.startsWith("{")
      ? text
      : (text.split("\n").find((l) => l.startsWith("data: ")) ?? "").slice(6);
    const listed = JSON.parse(line).result.tools as {
      name: string;
      description: string;
      inputSchema: Record<string, unknown>;
    }[];
    const ours = toolSpecs(TOOLS);
    expect(ours.map((t) => t.name)).toEqual(listed.map((t) => t.name));
    for (const t of ours) {
      const mcp = must(listed.find((l) => l.name === t.name));
      expect(t.description).toBe(mcp.description);
      const mcpSchema = { ...mcp.inputSchema };
      delete mcpSchema.$schema;
      expect(t.inputSchema).toEqual(mcpSchema);
    }
  });

  it("uses the server instructions as the system prompt", () => {
    const sys = systemPrompt(new Date("2026-12-16T12:00:00Z"));
    expect(sys).toContain(SERVER_INSTRUCTIONS);
    expect(sys).toContain("2026-12-16");
  });
});

describe("systemPrompt", () => {
  it("gives the model the synthetic person's local time, not only UTC", () => {
    const text = systemPrompt(new Date(Date.UTC(2026, 11, 17, 3, 55)));
    expect(text).toContain("2026-12-17 00:55");
    expect(text).toContain("America/Santiago");
  });
});
