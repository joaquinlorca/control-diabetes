import { SERVER_INSTRUCTIONS } from "@cd/tools";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyAccessToken } from "@/lib/auth";
import { registerAll } from "@/lib/mcp-server";
import { SERVER_INFO } from "@/lib/server-info";

// Stateless Streamable HTTP (ADR-0007). get_current_status may wait ~12 s for a sync.
export const maxDuration = 60;

const handler = createMcpHandler(registerAll, {
  serverInfo: SERVER_INFO,
  instructions: SERVER_INSTRUCTIONS,
});

const authHandler = withMcpAuth(handler, (_req, token) => verifyAccessToken(token), {
  required: true,
  resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
});

export { authHandler as GET, authHandler as POST, authHandler as DELETE };
