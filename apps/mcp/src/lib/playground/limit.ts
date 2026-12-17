/**
 * Per-IP question limit of the public demo (ADR-0022). The IP never leaves
 * this process: the database only sees an HMAC of it with a secret salt and
 * the UTC day, so hashes cannot be reversed or linked across days.
 * The limits themselves (10 per IP, 200 in total per day) live in the
 * database function `public.playground_take`.
 */

import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@cd/db";
import { supabaseEnv } from "@/lib/env";

/** Questions per IP per day; must match c_ip_limit in `public.playground_take` (shown in the UI). */
export const DAILY_QUESTION_LIMIT = 10;

export interface TakeResult {
  allowed: boolean;
  /** Why it was refused: this IP's daily limit, or the demo's daily total. */
  reason: "ip" | "global" | null;
  /** Questions this IP has left today. */
  remaining: number;
}

export interface Limiter {
  take(ipHash: string): Promise<TakeResult>;
}

/**
 * Gemini API terms (effective 2026-03-23): only paid services may serve users
 * in the EEA, Switzerland and the UK. The free-tier demo is closed there.
 */
const PAID_ONLY_REGIONS = new Set(
  (
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE " +
    "IS LI NO CH GB"
  ).split(" "),
);

/** Country from Vercel's edge (`x-vercel-ip-country`); null when unknown (e.g. local dev). */
export function clientCountry(request: Request): string | null {
  return request.headers.get("x-vercel-ip-country")?.trim().toUpperCase() || null;
}

export function regionBlocked(country: string | null): boolean {
  return country !== null && PAID_ONLY_REGIONS.has(country);
}

/** Client IP as set by Vercel's edge (it overwrites these headers). */
export function clientIp(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export function ipHash(ip: string, salt: string, now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  return createHmac("sha256", salt).update(`${day}|${ip}`).digest("hex");
}

function parseTake(data: unknown): TakeResult {
  const d = (data ?? {}) as Record<string, unknown>;
  const reason = d.reason === "ip" || d.reason === "global" ? d.reason : null;
  return {
    allowed: d.allowed === true,
    reason: d.allowed === true ? null : (reason ?? "global"),
    remaining: typeof d.remaining === "number" ? d.remaining : 0,
  };
}

/** Anonymous client (publishable key only): the RPC is the only thing it can do here. */
export function supabaseLimiter(): Limiter {
  const { url, key } = supabaseEnv();
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async take(hash) {
      const { data, error } = await client.rpc("playground_take", { p_ip_hash: hash });
      if (error) throw new Error("limit_unavailable");
      return parseTake(data);
    },
  };
}
