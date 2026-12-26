import { redirect } from "next/navigation";
import { Turnstile } from "@/components/turnstile";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, input, noticeError, noticeOk } from "@/components/ui";
import { requestOrigin, withError } from "@/lib/auth-flow";
import { turnstileSiteKey } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";

const RESET_ERRORS: Record<string, string> = {
  email: "Escribe tu correo.",
  captcha: "Completa la verificación e intenta de nuevo.",
  send: "No pudimos enviar el correo. Espera un momento e intenta de nuevo.",
};

async function sendReset(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  if (!email) redirect(withError("/recuperar", "email"));
  const captchaToken = String(formData.get("captcha_token") ?? "");
  if (turnstileSiteKey() && !captchaToken) redirect(withError("/recuperar", "captcha"));
  const supabase = await supabaseServer();
  // Same answer whether or not the account exists. Never log the email.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await requestOrigin()}/auth/confirm?flow=recovery`,
    ...(captchaToken ? { captchaToken } : {}),
  });
  if (error) {
    redirect(withError("/recuperar", error.code === "captcha_failed" ? "captcha" : "send"));
  }
  redirect("/recuperar?enviado=1");
}

export default async function Recover({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const siteKey = turnstileSiteKey();
  return (
    <PageShell
      back={{ href: "/login", label: "Iniciar sesión" }}
      eyebrow="Cuenta"
      title="Recuperar contraseña"
      intro="Te enviaremos un enlace para crear una contraseña nueva. También sirve si entrabas con enlace y nunca creaste una."
    >
      {params.enviado ? (
        <div className={noticeOk}>
          Si hay una cuenta con ese correo, te llegará un enlace para crear una contraseña nueva.
          Revisa también la carpeta de spam.
        </div>
      ) : (
        <form action={sendReset} className={`${card} space-y-4 p-6`}>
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
          {siteKey ? <Turnstile siteKey={siteKey} /> : null}
          <button type="submit" className={`${btnPrimary} w-full`}>
            Enviarme el enlace
          </button>
          {params.e ? (
            <p className={noticeError}>{RESET_ERRORS[params.e] ?? RESET_ERRORS.send}</p>
          ) : null}
        </form>
      )}
    </PageShell>
  );
}
