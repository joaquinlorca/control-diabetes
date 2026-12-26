/**
 * The real MCP handler with the real registry: discovery works, every tool is
 * read-only with an output schema, and /api/mcp refuses requests without a
 * valid OAuth token. No network, no data.
 */

import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { describe, expect, it } from "vitest";
import { registerAll } from "./mcp-server";

const handler = createMcpHandler(registerAll, { serverInfo: { name: "test", version: "0" } });

async function rpc(h: (r: Request) => Promise<Response>, method: string, params: object = {}) {
  const res = await h(
    new Request("https://mcp.example/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const json = text.startsWith("{")
    ? text
    : (text
        .split("\n")
        .find((l) => l.startsWith("data: "))
        ?.slice(6) ?? "{}");
  return { status: res.status, headers: res.headers, body: JSON.parse(json) };
}

describe("MCP handler", () => {
  it("lists the 20 tools; only annotation and preference tools write and only delete is destructive", async () => {
    const { body } = await rpc(handler, "tools/list");
    const tools = body.result.tools as {
      name: string;
      annotations: Record<string, unknown>;
      outputSchema?: object;
      inputSchema: object;
      description: string;
    }[];
    expect(tools).toHaveLength(20);
    const writes = [
      "annotate_meal",
      "add_context_tag",
      "delete_annotation",
      "set_reminder_preferences",
    ];
    for (const t of tools) {
      expect(t.annotations.readOnlyHint, t.name).toBe(!writes.includes(t.name));
      expect(t.annotations.destructiveHint, t.name).toBe(t.name === "delete_annotation");
      expect(t.annotations.openWorldHint, t.name).toBe(false);
      expect(t.outputSchema, t.name).toBeDefined();
      expect(t.description).toMatch(/Nunca uses estos datos para sugerir dosis/);
    }
  });

  it("lists the six Spanish prompts", async () => {
    const { body } = await rpc(handler, "prompts/list");
    expect(body.result.prompts.map((p: { name: string }) => p.name)).toEqual([
      "como_estuvo_mi_dia",
      "comparar_semanas",
      "preparar_consulta",
      "voy_a_comer",
      "revision_de_la_manana",
      "conectar_mi_bomba",
    ]);
  });

  it("answers 401 with a resource-metadata challenge without a valid token", async () => {
    const guarded = withMcpAuth(handler, async () => undefined, {
      required: true,
      resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
    });
    const { status, headers } = await rpc(guarded, "tools/list");
    expect(status).toBe(401);
    expect(headers.get("www-authenticate")).toContain(
      'resource_metadata="https://mcp.example/.well-known/oauth-protected-resource/api/mcp"',
    );
  });
});
