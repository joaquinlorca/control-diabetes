import { metadataCorsOptionsRequestHandler } from "mcp-handler";
import { supabaseEnv } from "@/lib/env";

/**
 * Fallback for MCP clients of the 2025-03 era that look for the authorization
 * server metadata on the MCP origin instead of following RFC 9728. It mirrors
 * Supabase's own document (issuer stays Supabase). Public metadata only.
 */
export async function GET(): Promise<Response> {
  const base = supabaseEnv().url.replace(/\/$/, "");
  const res = await fetch(`${base}/.well-known/oauth-authorization-server/auth/v1`, {
    next: { revalidate: 3600 },
  });
  if (!res.ok) return new Response(null, { status: 404 });
  return new Response(await res.text(), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
export const OPTIONS = metadataCorsOptionsRequestHandler();
