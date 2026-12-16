import { makeChatHandler } from "@/lib/playground/handlers";

// Public MCP demo (ADR-0022), limited per IP. A turn may chain several model calls and tools.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export const POST = makeChatHandler();
