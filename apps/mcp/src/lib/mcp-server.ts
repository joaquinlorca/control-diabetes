/**
 * Mounts the single tool/prompt registry (packages/tools) on an MCP server.
 * Each call builds a Supabase client with the caller's own token (RLS).
 */

import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import {
  PROMPTS,
  SupabaseDataSource,
  TOOLS,
  ToolInputError,
  annotationsOf,
  executeTool,
  userClient,
  type ToolContext,
} from "@cd/tools";
import { supabaseEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";

const GENERIC_ERROR =
  "No se pudieron leer los datos en este momento. Intenta de nuevo en unos minutos.";
const WRITE_ERROR =
  "No se pudo guardar la anotación en este momento. Intenta de nuevo en unos minutos.";

function contextFor(ctx: ServerContext): ToolContext | null {
  const token = ctx.http?.authInfo?.token;
  if (!token) return null;
  const { url, key } = supabaseEnv();
  return {
    data: new SupabaseDataSource(userClient(url, key, token)),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

export function errorCode(e: unknown): string {
  if (e instanceof ToolInputError) return "bad_input";
  if (e instanceof Error && e.message.startsWith("data_access_error:"))
    return e.message.slice(0, 40);
  if (e instanceof Error && e.name === "ZodError") return "contract";
  return "internal";
}

/** What the LLM sees when a tool fails: never internal details. */
export function toolErrorText(e: unknown, tool: (typeof TOOLS)[number]): string {
  if (e instanceof ToolInputError) return e.message;
  return annotationsOf(tool).readOnlyHint ? GENERIC_ERROR : WRITE_ERROR;
}

export function registerAll(server: McpServer): void {
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        // zod 4 schemas are Standard Schemas with JSON Schema support.
        inputSchema: tool.inputSchema as never,
        outputSchema: tool.outputSchema as never,
        annotations: { title: tool.title, ...annotationsOf(tool) },
      },
      (async (args: unknown, ctx: ServerContext) => {
        const started = Date.now();
        const toolCtx = contextFor(ctx);
        if (!toolCtx) {
          return { isError: true, content: [{ type: "text", text: "Falta autenticación." }] };
        }
        try {
          const out = (await executeTool(tool, args, toolCtx)) as Record<string, unknown>;
          logEvent("tool_call", {
            tool: tool.name,
            outcome: "ok",
            duration_ms: Date.now() - started,
          });
          return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
        } catch (e) {
          const code = errorCode(e);
          logEvent("tool_call", {
            tool: tool.name,
            outcome: "error",
            error_code: code,
            duration_ms: Date.now() - started,
          });
          return { isError: true, content: [{ type: "text", text: toolErrorText(e, tool) }] };
        }
      }) as never,
    );
  }

  for (const prompt of PROMPTS) {
    const build = async (args: Record<string, unknown>, ctx: ServerContext) => {
      const toolCtx = contextFor(ctx);
      if (!toolCtx) throw new Error("unauthenticated");
      const text = await prompt.build(args as never, toolCtx);
      logEvent("prompt_get", { prompt: prompt.name, outcome: "ok" });
      return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
    };
    if (prompt.argsSchema) {
      server.registerPrompt(
        prompt.name,
        {
          title: prompt.title,
          description: prompt.description,
          argsSchema: prompt.argsSchema as never,
        },
        build as never,
      );
    } else {
      server.registerPrompt(
        prompt.name,
        { title: prompt.title, description: prompt.description },
        (ctx) => build({}, ctx),
      );
    }
  }
}
