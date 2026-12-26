import Link from "next/link";
import { redirect } from "next/navigation";
import { Turnstile } from "@/components/turnstile";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, input, noticeError, noticeOk } from "@/components/ui";
import { withError } from "@/lib/auth-flow";
import { turnstileSiteKey } from "@/lib/env";
import { safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

const LOGIN_ERRORS: Record<string, string> = {
  fields: "Escribe tu correo y tu contraseña.",
  captcha: "Completa la verificación e intenta de nuevo.",
  credentials: "Correo o contraseña incorrectos.",
  unconfirmed:
    "Primero confirma tu correo con el enlace que te enviamos. Si no te llegó, regístrate de nuevo con el mismo correo para reenviarlo.",
  link: "El enlace no es válido o ya expiró. Intenta de nuevo.",
  send: "No pudimos iniciar sesión. Espera un momento e intenta de nuevo.",
};

async function signIn(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeNext(String(formData.get("next") ?? ""));
  const back = withNext("/login", next);
  if (!email || !password) redirect(withError(back, "fields"));
  const captchaToken = String(formData.get("captcha_token") ?? "");
  if (turnstileSiteKey() && !captchaToken) redirect(withError(back, "captcha"));
  const supabase = await supabaseServer();
  // Never log the email. The error does not say whether the account exists.
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
    ...(captchaToken ? { options: { captchaToken } } : {}),
  });
  if (error) {
    const code =
      error.code === "email_not_confirmed"
        ? "unconfirmed"
        : error.code === "invalid_credentials"
          ? "credentials"
          : error.code === "captcha_failed"
            ? "captcha"
            : "send";
    redirect(withError(back, code));
  }
  // The consent page forwards to `next` once the current version is accepted.
  redirect(withNext("/consentimiento", next));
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
          ? "Para conectar Claude con tus datos, primero entra a tu cuenta."
          : "Entra con tu correo y tu contraseña."
      }
    >
      <form action={signIn} className={`${card} space-y-4 p-6`}>
        {params.ok === "clave" ? (
          <p className={noticeOk}>Contraseña actualizada. Ya puedes entrar.</p>
        ) : null}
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
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="text-sm font-medium">
              Contraseña
            </label>
            <Link href="/recuperar" className="text-xs text-accent hover:underline">
              ¿Olvidaste tu contraseña?
            </Link>
          </div>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className={input}
          />
        </div>
        <input type="hidden" name="next" value={next ?? ""} />
        {siteKey ? <Turnstile siteKey={siteKey} /> : null}
        <button type="submit" className={`${btnPrimary} w-full`}>
          Entrar
        </button>
        {params.e ? (
          <p className={noticeError}>{LOGIN_ERRORS[params.e] ?? LOGIN_ERRORS.send}</p>
        ) : null}
        <p className="text-sm text-muted">
          ¿No tienes cuenta?{" "}
          <Link href={withNext("/registro", next)} className="text-accent hover:underline">
            Regístrate
          </Link>
        </p>
      </form>
    </PageShell>
  );
}
