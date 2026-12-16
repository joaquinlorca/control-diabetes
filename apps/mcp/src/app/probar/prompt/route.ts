import { makePromptHandler } from "@/lib/playground/handlers";

// Public MCP demo (ADR-0022): renders an MCP prompt as the user message.
export const dynamic = "force-dynamic";

export const POST = makePromptHandler();
