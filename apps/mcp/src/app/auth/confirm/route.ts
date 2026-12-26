import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { takeNext } from "@/lib/auth-flow";
import { withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Landing of every Supabase Auth email.
 *
 * - Our templates (packages/db/supabase/templates) link here with
 *   `token_hash` + `type`: works in any browser (no PKCE verifier needed).
 * - Supabase's default templates go through /auth/v1/verify and land here with
 *   a PKCE `code` (same browser only). `flow=recovery` marks password resets.
 */
const DESTINATION: Partial<Record<EmailOtpType, string>> = {
  signup: "/consentimiento",
  email: "/consentimiento",
  magiclink: "/consentimiento",
  invite: "/nueva-clave",
  recovery: "/nueva-clave",
  email_change: "/cuenta?ok=correo",
};

async function destination(target: string): Promise<string> {
  const next = await takeNext();
  // The consent page forwards to `next` once the current version is accepted.
  return target === "/consentimiento" ? withNext(target, next) : target;
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const supabase = await supabaseServer();

  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const target = type ? DESTINATION[type] : undefined;
  if (tokenHash && type && target) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(new URL(await destination(target), url.origin));
  }

  const code = url.searchParams.get("code");
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const flowTarget =
        url.searchParams.get("flow") === "recovery" ? "/nueva-clave" : "/consentimiento";
      return NextResponse.redirect(new URL(await destination(flowTarget), url.origin));
    }
  }

  return NextResponse.redirect(new URL("/login?e=link", url.origin));
}
