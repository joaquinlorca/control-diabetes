import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { NEXT_COOKIE, safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const store = await cookies();
      const next = safeNext(store.get(NEXT_COOKIE)?.value);
      store.delete(NEXT_COOKIE);
      // The consent page forwards to `next` once the current version is accepted.
      return NextResponse.redirect(new URL(withNext("/consentimiento", next), url.origin));
    }
  }
  return NextResponse.redirect(new URL("/login?e=1", url.origin));
}
