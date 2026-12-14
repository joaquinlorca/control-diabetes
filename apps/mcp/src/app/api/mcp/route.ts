import { SERVER_INSTRUCTIONS } from "@cd/tools";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyAccessToken } from "@/lib/auth";
import { registerAll } from "@/lib/mcp-server";

// Stateless Streamable HTTP (ADR-0007). get_current_status may wait ~12 s for a sync.
export const maxDuration = 60;

const handler = createMcpHandler(registerAll, {
  serverInfo: { name: "control-diabetes", version: "0.2.0" },
  instructions: SERVER_INSTRUCTIONS,
});

const authHandler = withMcpAuth(handler, (_req, token) => verifyAccessToken(token), {
  required: true,
  resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
});

export { authHandler as GET, authHandler as POST, authHandler as DELETE };
