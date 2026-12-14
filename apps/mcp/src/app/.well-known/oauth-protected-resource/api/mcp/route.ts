import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";
import { issuerUrl } from "@/lib/auth";

// RFC 9728 metadata for the resource https://<host>/api/mcp (path-suffixed form).
export function GET(req: Request): Response {
  return protectedResourceHandler({ authServerUrls: [issuerUrl()] })(req);
}
export const OPTIONS = metadataCorsOptionsRequestHandler();
