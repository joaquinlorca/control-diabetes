import Link from "next/link";
import { redirect } from "next/navigation";
import { Turnstile } from "@/components/turnstile";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, input, noticeError, noticeOk } from "@/components/ui";
import {
  MIN_PASSWORD_LENGTH,
  passwordProblem,
  rememberNext,
  requestOrigin,
  withError,
} from "@/lib/auth-flow";
import { turnstileSiteKey } from "@/lib/env";
import { safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

const SIGNUP_ERRORS: Record<string, string> = {
  fields: "Escribe tu correo y una contraseña.",
  short: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
  long: "La contraseña es demasiado larga (máximo 72 caracteres).",
  mismatch: "Las contraseñas no coinciden.",
  weak: "Esa contraseña es muy débil. Prueba con una más larga o distinta.",
  exists: "Ya hay una cuenta con ese correo. Inicia sesión o recupera tu contraseña.",
  captcha: "Completa la verificación e intenta de nuevo.",
  send: "No pudimos crear la cuenta. Espera un momento e intenta de nuevo.",
};

async function signUp(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const repeat = String(formData.get("repeat") ?? "");
  const next = safeNext(String(formData.get("next") ?? ""));
  const back = withNext("/registro", next);
  if (!email || !password) redirect(withError(back, "fields"));
  const problem = passwordProblem(password, repeat);
  if (problem) redirect(withError(back, problem));
  const captchaToken = String(formData.get("captcha_token") ?? "");
  if (turnstileSiteKey() && !captchaToken) redirect(withError(back, "captcha"));
  await rememberNext(next);
  const supabase = await supabaseServer();
  // Open sign-up (ADR-0025). For now without email confirmation (ADR-0006,
  // update 2026-12-26): Supabase returns a session and the user goes straight
  // on. If confirmation is turned on later, there is no session and the user is
  // told to check the inbox. Never log the email.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${await requestOrigin()}/auth/confirm`,
      ...(captchaToken ? { captchaToken } : {}),
    },
  });
  if (error) {
    const code =
      error.code === "weak_password"
        ? "weak"
        : error.code === "captcha_failed"
          ? "captcha"
          : error.code === "user_already_exists"
            ? "exists"
            : "send";
    redirect(withError(back, code));
  }
  if (data.session) {
    await rememberNext(null);
    // The consent page forwards to `next` once the current version is accepted.
    redirect(withNext("/consentimiento", next));
  }
  redirect("/registro?enviado=1");
}

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const siteKey = turnstileSiteKey();
  return (
    <PageShell
      back={{ href: withNext("/login", next), label: "Iniciar sesión" }}
      eyebrow="Cuenta"
      title="Crear cuenta"
      intro="Con tu correo y una contraseña."
    >
      {params.enviado ? (
        <div className={`${noticeOk} space-y-2`}>
          <p>
            Listo. Te enviamos un correo con un enlace para confirmar tu cuenta. Ábrelo para
            terminar el registro.
          </p>
          <p className="text-xs opacity-80">
            Si no te llega en unos minutos, revisa la carpeta de spam.
          </p>
        </div>
      ) : (
        <form action={signUp} className={`${card} space-y-4 p-6`}>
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
            <label htmlFor="password" className="text-sm font-medium">
              Contraseña
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={72}
              autoComplete="new-password"
              className={input}
            />
            <p className="text-xs text-faint">Al menos {MIN_PASSWORD_LENGTH} caracteres.</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="repeat" className="text-sm font-medium">
              Repite la contraseña
            </label>
            <input
              id="repeat"
              name="repeat"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={72}
              autoComplete="new-password"
              className={input}
            />
          </div>
          <input type="hidden" name="next" value={next ?? ""} />
          {siteKey ? <Turnstile siteKey={siteKey} /> : null}
          <button type="submit" className={`${btnPrimary} w-full`}>
            Crear cuenta
          </button>
          {params.e ? (
            <p className={noticeError}>{SIGNUP_ERRORS[params.e] ?? SIGNUP_ERRORS.send}</p>
          ) : null}
          <p className="text-xs text-faint">
            Al crear la cuenta aceptas los{" "}
            <Link href="/terminos" className="text-accent hover:underline">
              términos
            </Link>
            . Después te pediremos tu consentimiento para tratar tus datos de salud.
          </p>
        </form>
      )}
    </PageShell>
  );
}
