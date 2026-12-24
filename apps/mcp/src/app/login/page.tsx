import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Turnstile } from "@/components/turnstile";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, input, noticeError, noticeOk } from "@/components/ui";
import { turnstileSiteKey } from "@/lib/env";
import { NEXT_COOKIE, safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

const LOGIN_ERRORS: Record<string, string> = {
  email: "Escribe tu correo.",
  captcha: "Completa la verificación e intenta de nuevo.",
  send: "No pudimos enviar el enlace. Espera un momento e intenta de nuevo.",
};

function loginError(next: string | null, code: keyof typeof LOGIN_ERRORS): string {
  return withNext("/login", next) + (next ? "&" : "?") + `e=${code}`;
}

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  const next = safeNext(String(formData.get("next") ?? ""));
  if (!email) redirect(loginError(next, "email"));
  const captchaToken = String(formData.get("captcha_token") ?? "");
  if (turnstileSiteKey() && !captchaToken) redirect(loginError(next, "captcha"));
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
  // Open sign-up (ADR-0025): the account is created on first login, so an error
  // here reveals nothing about which emails exist. Never log the email.
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${origin}/auth/callback`,
      ...(captchaToken ? { captchaToken } : {}),
    },
  });
  if (error) redirect(loginError(next, "send"));
  redirect("/login?sent=1");
}

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const siteKey = turnstileSiteKey();
  return (
    <PageShell
      eyebrow="Cuenta"
      title="Iniciar sesión"
      intro={
        next?.startsWith("/oauth/consent")
          ? "Para conectar Claude con tus datos, primero entra con tu correo."
          : "Te enviamos un enlace a tu correo. Sin contraseñas."
      }
    >
      {params.sent ? (
        <div className={noticeOk}>
          Te enviamos un enlace para entrar. Ábrelo en este mismo navegador.
        </div>
      ) : (
        <form action={sendLink} className={`${card} space-y-4 p-6`}>
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium">
              Correo
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="tu@correo.com"
              className={input}
            />
          </div>
          <input type="hidden" name="next" value={next ?? ""} />
          {siteKey ? <Turnstile siteKey={siteKey} /> : null}
          <button type="submit" className={`${btnPrimary} w-full`}>
            Enviarme un enlace
          </button>
          {params.e ? (
            <p className={noticeError}>{LOGIN_ERRORS[params.e] ?? LOGIN_ERRORS.send}</p>
          ) : null}
          <p className="text-xs text-faint">Si no tienes cuenta, se crea al entrar.</p>
        </form>
      )}
    </PageShell>
  );
}
