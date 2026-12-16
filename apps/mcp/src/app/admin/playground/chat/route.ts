import { makeChatHandler } from "@/lib/playground/handlers";

// Admin-only playground (ADR-0022). A turn may chain several model calls and tools.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export const POST = makeChatHandler();
