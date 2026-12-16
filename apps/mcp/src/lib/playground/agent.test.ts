/**
 * Playground tool-use loop with a scripted fake model and fake tools. No
 * network, no real data (synthetic values only).
 */

import {
  PROMPTS,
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
  anthropicTools,
  echoable,
  needsConfirmation,
  runTurn,
  systemPrompt,
  type TurnDeps,
} from "./agent";
import { promptMeta } from "./meta";

/** executeTool records MCP activity first; nothing else of the data source is used by the fake tools. */
const ctx = { data: { touch: async () => ({ requested: false }) } } as unknown as ToolContext;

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

type Reply = { stop: string; content: object[] };

function scripted(replies: Reply[]) {
  const requests: Parameters<TurnDeps["createMessage"]>[0][] = [];
  const createMessage: TurnDeps["createMessage"] = async (params) => {
    requests.push(structuredClone(params));
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    return { model: "fake-model", stop_reason: r.stop, content: r.content } as never;
  };
  return { createMessage, requests };
}

const deps = (tools: ToolDefinition[], createMessage: TurnDeps["createMessage"]): TurnDeps => ({
  createMessage,
  tools,
  toolCtx: ctx,
  model: "claude-opus-5-5",
  now: () => new Date("2026-12-16T12:00:00Z"),
});

/** Non-null access that fails the test instead of using `!`. */
function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error("missing value");
  return v;
}

const user = (text: string) => ({ role: "user" as const, content: text });

describe("runTurn", () => {
  it("runs read tools in process and feeds the results back", async () => {
    const read = fakeTool("read_it");
    const { createMessage, requests } = scripted([
      {
        stop: "tool_use",
        content: [{ type: "tool_use", id: "t1", name: "read_it", input: { x: 1 } }],
      },
      { stop: "end_turn", content: [{ type: "text", text: "listo" }] },
    ]);
    const r = await runTurn([user("hola")], {}, deps([read.tool], createMessage));
    expect(r.stop).toBe("end_turn");
    expect(read.calls).toEqual([{ x: 1 }]);
    expect(requests).toHaveLength(2);
    const toolResults = must(r.messages[2]).content as {
      type: string;
      content: string;
      is_error?: boolean;
    }[];
    expect(toolResults[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
    expect(JSON.parse(must(toolResults[0]).content)).toEqual({ ok: true });
    expect(must(toolResults[0]).is_error).toBeUndefined();
  });

  it("returns the safe generic error text when a tool fails", async () => {
    const boom = fakeTool("boom", {
      run: async () => {
        throw new Error("secret internal detail");
      },
    } as never);
    const { createMessage } = scripted([
      { stop: "tool_use", content: [{ type: "tool_use", id: "t1", name: "boom", input: {} }] },
      { stop: "end_turn", content: [{ type: "text", text: "ok" }] },
    ]);
    const r = await runTurn([user("hola")], {}, deps([boom.tool], createMessage));
    const res = must((must(r.messages[2]).content as { content: string; is_error: boolean }[])[0]);
    expect(res.is_error).toBe(true);
    expect(res.content).not.toContain("secret");
  });

  it("stops before a write tool and waits for confirmation", async () => {
    const write = fakeTool("write_it", {
      annotations: { readOnlyHint: false, destructiveHint: false },
    });
    const { createMessage } = scripted([
      { stop: "tool_use", content: [{ type: "tool_use", id: "w1", name: "write_it", input: {} }] },
    ]);
    const r = await runTurn([user("anota")], {}, deps([write.tool], createMessage));
    expect(r.stop).toBe("awaiting_confirmation");
    expect(r.pending).toEqual(["w1"]);
    expect(write.calls).toHaveLength(0);
  });

  it("runs the write tool only when approved", async () => {
    const write = fakeTool("write_it", { annotations: { readOnlyHint: false } });
    const history = [
      user("anota"),
      {
        role: "assistant" as const,
        content: [{ type: "tool_use" as const, id: "w1", name: "write_it", input: {} }],
      },
    ];
    const { createMessage } = scripted([
      { stop: "end_turn", content: [{ type: "text", text: "guardado" }] },
    ]);
    const r = await runTurn(history, { w1: "approve" }, deps([write.tool], createMessage));
    expect(write.calls).toHaveLength(1);
    expect(r.stop).toBe("end_turn");
  });

  it("tells the model when the admin rejects a write", async () => {
    const write = fakeTool("write_it", { annotations: { readOnlyHint: false } });
    const history = [
      user("anota"),
      {
        role: "assistant" as const,
        content: [{ type: "tool_use" as const, id: "w1", name: "write_it", input: {} }],
      },
    ];
    const { createMessage } = scripted([
      { stop: "end_turn", content: [{ type: "text", text: "ok" }] },
    ]);
    const r = await runTurn(history, { w1: "reject" }, deps([write.tool], createMessage));
    expect(write.calls).toHaveLength(0);
    expect(
      (must(r.messages[2]).content as { content: string; is_error: boolean }[])[0],
    ).toMatchObject({
      is_error: true,
      content: REJECTED_TEXT,
    });
  });

  it("caps the number of model calls per turn", async () => {
    const read = fakeTool("read_it");
    const loop = Array.from({ length: 20 }, (_, i) => ({
      stop: "tool_use",
      content: [{ type: "tool_use", id: `t${i}`, name: "read_it", input: {} }],
    }));
    const { createMessage, requests } = scripted(loop);
    const r = await runTurn([user("hola")], {}, deps([read.tool], createMessage));
    expect(r.stop).toBe("max_steps");
    expect(requests.length).toBeLessThanOrEqual(12);
  });

  it("does not run tools after a refusal", async () => {
    const read = fakeTool("read_it");
    const { createMessage } = scripted([
      { stop: "refusal", content: [{ type: "tool_use", id: "t1", name: "read_it", input: {} }] },
    ]);
    const r = await runTurn([user("hola")], {}, deps([read.tool], createMessage));
    expect(r.stop).toBe("refusal");
    expect(read.calls).toHaveLength(0);
  });
});

describe("fidelity with /api/mcp", () => {
  it("every registry tool is read-only on main, so none needs confirmation", () => {
    // Etapa 3 adds annotation tools: the playground then asks for confirmation.
    for (const t of TOOLS) expect(needsConfirmation(t), t.name).toBe(false);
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
    const ours = anthropicTools(TOOLS);
    expect(ours.map((t) => t.name)).toEqual(listed.map((t) => t.name));
    for (const t of ours) {
      const mcp = must(listed.find((l) => l.name === t.name));
      expect(t.description).toBe(mcp.description);
      const mcpSchema = { ...mcp.inputSchema };
      delete mcpSchema.$schema;
      expect(t.input_schema).toEqual(mcpSchema);
    }
  });

  it("uses the server instructions as the system prompt", () => {
    const sys = systemPrompt(new Date("2026-12-16T12:00:00Z"));
    expect(must(sys[0]).text).toContain(SERVER_INSTRUCTIONS);
    expect(must(sys.at(-1)).text).toContain("2026-12-16");
  });

  it("exposes every MCP prompt with its arguments", () => {
    const metas = PROMPTS.map(promptMeta);
    expect(metas.map((m) => m.name)).toEqual(PROMPTS.map((p) => p.name));
    const doctor = must(metas.find((m) => m.name === "preparar_consulta"));
    expect(doctor.args[0]).toMatchObject({
      name: "dias",
      required: false,
      options: ["14", "30", "90"],
    });
  });
});

describe("echoable", () => {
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
