import { redirect } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, input, noticeError } from "@/components/ui";
import { MIN_PASSWORD_LENGTH, passwordProblem, withError } from "@/lib/auth-flow";
import { supabaseServer } from "@/lib/supabase/server";

const PASSWORD_ERRORS: Record<string, string> = {
  short: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
  long: "La contraseña es demasiado larga (máximo 72 caracteres).",
  mismatch: "Las contraseñas no coinciden.",
  weak: "Esa contraseña es muy débil. Prueba con una más larga o distinta.",
  same: "La contraseña nueva debe ser distinta de la anterior.",
  save: "No pudimos guardar la contraseña. Intenta de nuevo.",
};

async function savePassword(formData: FormData) {
  "use server";
  const password = String(formData.get("password") ?? "");
  const repeat = String(formData.get("repeat") ?? "");
  const problem = passwordProblem(password, repeat);
  if (problem) redirect(withError("/nueva-clave", problem));
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?e=link");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    const code =
      error.code === "weak_password" ? "weak" : error.code === "same_password" ? "same" : "save";
    redirect(withError("/nueva-clave", code));
  }
  redirect("/cuenta?ok=clave");
}

/** Reached from the recovery email (session opened by /auth/confirm) or from /cuenta. */
export default async function NewPassword({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/recuperar");
  const params = await searchParams;
  return (
    <PageShell
      back={{ href: "/cuenta", label: "Mi cuenta" }}
      eyebrow="Cuenta"
      title="Nueva contraseña"
      intro="Elige la contraseña con la que vas a entrar desde ahora."
    >
      <form action={savePassword} className={`${card} space-y-4 p-6`}>
        <div className="space-y-2">
          <label htmlFor="password" className="text-sm font-medium">
            Contraseña nueva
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
        <button type="submit" className={`${btnPrimary} w-full`}>
          Guardar contraseña
        </button>
        {params.e ? (
          <p className={noticeError}>{PASSWORD_ERRORS[params.e] ?? PASSWORD_ERRORS.save}</p>
        ) : null}
      </form>
    </PageShell>
  );
}
