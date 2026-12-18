/**
 * Identity reported in the MCP `initialize` response. `title` is the
 * human-readable display name from the 2025-06-18 spec; `name` stays a
 * stable programmatic id. mcp-handler's type only declares name/version but
 * passes the object through to the SDK, which accepts `title`.
 */
export const SERVER_INFO = { name: "glico", title: "Glico", version: "0.2.0" };
