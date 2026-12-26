/**
 * Bearer-token verification for /api/mcp (ADR-0006, ADR-0019).
 *
 * Accepts only access tokens issued by the Supabase OAuth 2.1 Server to an
 * OAuth client (they carry `client_id`), signed with the project's asymmetric
 * keys (JWKS), for a non-anonymous authenticated user. The same token is then
 * used against Supabase, so RLS applies to every query.
 *
 * A signature check alone keeps a token valid until it expires (up to 1 h) even
 * after the user revokes the connection in /conexiones. So every token that
 * passes the local checks is also checked against Supabase Auth, which rejects
 * it once its session is gone. Revocation takes effect on the next call.
 */

import type { AuthInfo } from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { supabaseEnv } from "@/lib/env";

export interface VerifierOptions {
  jwks: JWTVerifyGetKey;
  issuer: string;
  /** True only while the token's session still exists in Supabase Auth. */
  sessionAlive: (token: string) => Promise<boolean>;
}

export function makeVerifier({ jwks, issuer, sessionAlive }: VerifierOptions) {
  return async (token: string | undefined): Promise<AuthInfo | undefined> => {
    if (!token) return undefined;
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: "authenticated",
        algorithms: ["ES256", "RS256"],
      }));
    } catch {
      return undefined; // -> 401 with a WWW-Authenticate challenge
    }
    if (typeof payload.sub !== "string" || payload.role !== "authenticated") return undefined;
    if (payload.is_anonymous === true) return undefined;
    // Only OAuth-issued tokens: a browser session token of the mini web has no client_id.
    const clientId = payload.client_id;
    if (typeof clientId !== "string" || clientId.length === 0) return undefined;
    if (!(await sessionAlive(token))) return undefined; // revoked connection -> 401
    return {
      token,
      clientId,
      scopes: typeof payload.scope === "string" ? payload.scope.split(" ").filter(Boolean) : [],
      ...(typeof payload.exp === "number" ? { expiresAt: payload.exp } : {}),
    };
  };
}

export function issuerUrl(): string {
  return `${supabaseEnv().url.replace(/\/$/, "")}/auth/v1`;
}

/**
 * Asks Supabase Auth whether the token's session still exists: GET /user fails
 * once the session was revoked. Fails closed on network or server errors.
 */
export async function supabaseSessionAlive(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${issuerUrl()}/user`, {
      headers: { apikey: supabaseEnv().key, Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

let verifier: ReturnType<typeof makeVerifier> | null = null;

/** Lazily built so `next build` never needs network or env at import time. */
export function verifyAccessToken(token: string | undefined): Promise<AuthInfo | undefined> {
  if (!verifier) {
    const issuer = issuerUrl();
    verifier = makeVerifier({
      issuer,
      jwks: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
        cooldownDuration: 60_000,
      }),
      sessionAlive: supabaseSessionAlive,
    });
  }
  return verifier(token);
}
