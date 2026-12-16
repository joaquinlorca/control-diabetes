/**
 * What the playground UI needs to know about the registry: names, titles and
 * prompt arguments. No data, no secrets.
 */

import type { PromptDefinition, ToolDefinition } from "@cd/tools";
import { z } from "zod";
import { needsConfirmation } from "./agent";

export interface PromptArgMeta {
  name: string;
  description: string;
  required: boolean;
  options: string[] | null;
}

export interface PromptMeta {
  name: string;
  title: string;
  description: string;
  args: PromptArgMeta[];
}

export interface ToolMeta {
  name: string;
  title: string;
  confirm: boolean;
}

export function promptMeta(p: PromptDefinition): PromptMeta {
  const args: PromptArgMeta[] = [];
  if (p.argsSchema) {
    const schema = z.toJSONSchema(p.argsSchema, { io: "input" }) as {
      properties?: Record<string, { description?: string; enum?: unknown[] }>;
      required?: string[];
    };
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      args.push({
        name,
        description: prop.description ?? "",
        required: schema.required?.includes(name) ?? false,
        options: Array.isArray(prop.enum) ? prop.enum.map(String) : null,
      });
    }
  }
  return { name: p.name, title: p.title, description: p.description, args };
}

export function toolMeta(t: ToolDefinition): ToolMeta {
  return { name: t.name, title: t.title, confirm: needsConfirmation(t) };
}
