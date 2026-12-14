import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";
import { issuerUrl } from "@/lib/auth";

// RFC 9728 metadata. Resource = this origin; see also ./api/mcp for the MCP endpoint itself.
export function GET(req: Request): Response {
  return protectedResourceHandler({ authServerUrls: [issuerUrl()] })(req);
}
export const OPTIONS = metadataCorsOptionsRequestHandler();
