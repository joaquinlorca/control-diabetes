/**
 * Admin-only access for the MCP playground (ADR-0022). Anyone who is not an
 * allowlisted admin gets a 404: the route must look like it does not exist.
 * The session only identifies the admin: the playground never reads real data.
 */

import { supabaseServer } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses `ADMIN_USER_IDS` (comma or whitespace separated UUIDs). Invalid entries are ignored. */
export function parseAdminIds(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => UUID.test(s)),
  );
}

export function isAdmin(userId: string | null | undefined, raw: string | undefined): boolean {
  if (!userId) return false;
  return parseAdminIds(raw).has(userId.toLowerCase());
}

export interface AdminSession {
  userId: string;
}

export interface SessionReader {
  /** Validated user (asks the Auth server, not just the cookie). */
  getUserId(): Promise<string | null>;
}

/** Returns the admin session, or null (the caller answers 404). */
export async function resolveAdmin(
  reader: SessionReader,
  rawAllowlist: string | undefined,
): Promise<AdminSession | null> {
  if (parseAdminIds(rawAllowlist).size === 0) return null;
  const userId = await reader.getUserId();
  if (!userId || !isAdmin(userId, rawAllowlist)) return null;
  return { userId };
}

export async function supabaseSessionReader(): Promise<SessionReader> {
  const supabase = await supabaseServer();
  return {
    async getUserId() {
      const { data, error } = await supabase.auth.getUser();
      return error ? null : (data.user?.id ?? null);
    },
  };
}

export async function requireAdmin(): Promise<AdminSession | null> {
  return resolveAdmin(await supabaseSessionReader(), process.env.ADMIN_USER_IDS);
}

/** Same-origin check for the playground POST handlers (defense in depth on top of SameSite cookies). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}
