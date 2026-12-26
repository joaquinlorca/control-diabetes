import { cookies, headers } from "next/headers";
import { NEXT_COOKIE, safeNext } from "@/lib/next-path";

/** Shared helpers for the email + password pages (ADR-0006, update 2026-12-26). */

export const MIN_PASSWORD_LENGTH = 8;

export type PasswordProblem = "short" | "mismatch" | "long";

/** Mirrors the Supabase Auth setting (minimum 8 characters). */
export function passwordProblem(password: string, repeat: string): PasswordProblem | null {
  if (password.length < MIN_PASSWORD_LENGTH) return "short";
  if (password.length > 72) return "long"; // bcrypt limit used by Supabase Auth
  if (password !== repeat) return "mismatch";
  return null;
}

export async function requestOrigin(): Promise<string> {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
}

/**
 * Remember where to go after the email link (e.g. the OAuth consent of a
 * connector) without adding query strings to the redirect URL allowlist.
 */
export async function rememberNext(next: string | null): Promise<void> {
  const store = await cookies();
  if (next) {
    store.set(NEXT_COOKIE, next, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
  } else {
    store.delete(NEXT_COOKIE);
  }
}

export async function takeNext(): Promise<string | null> {
  const store = await cookies();
  const next = safeNext(store.get(NEXT_COOKIE)?.value);
  store.delete(NEXT_COOKIE);
  return next;
}

/** Appends `e=<code>` to a path that may already carry a query string. */
export function withError(path: string, code: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}e=${code}`;
}
