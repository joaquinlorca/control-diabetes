import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NEXT_COOKIE, safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  const next = safeNext(String(formData.get("next") ?? ""));
  if (!email) redirect(withNext("/login", next) + (next ? "&e=1" : "?e=1"));
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
  // Remember where to go after the magic link (e.g. the OAuth consent of a
  // connector) without adding query strings to the redirect URL allowlist.
  const store = await cookies();
  if (next) {
    store.set(NEXT_COOKIE, next, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 900,
    });
  } else {
    store.delete(NEXT_COOKIE);
  }
  const supabase = await supabaseServer();
  // Phase personal: sign-ups are closed; only users created by the admin can log in.
  await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` },
  });
  // Same answer whether or not the email exists (no account enumeration).
  redirect("/login?sent=1");
}

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  return (
    <main>
      <h1>Iniciar sesión</h1>
      {next?.startsWith("/oauth/consent") ? (
        <p>Para conectar Claude con tus datos, primero entra con tu correo.</p>
      ) : null}
      {params.sent ? (
        <p>
          Si tu correo tiene una cuenta, te llegará un enlace para entrar. Ábrelo en este mismo
          navegador.
        </p>
      ) : (
        <form action={sendLink}>
          <label htmlFor="email">Correo</label>
          <br />
          <input id="email" name="email" type="email" required autoComplete="email" />{" "}
          <input type="hidden" name="next" value={next ?? ""} />
          <button type="submit">Enviarme un enlace</button>
          {params.e ? <p>Escribe tu correo.</p> : null}
        </form>
      )}
    </main>
  );
}
