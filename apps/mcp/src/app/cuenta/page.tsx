import { redirect } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { btnDanger, btnGhost, card, input, noticeError, noticeOk } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";

async function deleteAccount(formData: FormData) {
  "use server";
  if (formData.get("confirm") !== "BORRAR") redirect("/cuenta?e=confirm");
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("delete_my_account");
  if (error) redirect("/cuenta?e=1");
  await supabase.auth.signOut();
  redirect("/?borrada=1");
}

async function signOut() {
  "use server";
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/");
}

const OK_MESSAGES: Record<string, string> = {
  clave: "Contraseña actualizada.",
  correo: "Correo actualizado.",
};

export default async function Account({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const params = await searchParams;
  return (
    <PageShell eyebrow="Cuenta" title="Mi cuenta">
      <div className="space-y-5">
        {params.ok && OK_MESSAGES[params.ok] ? (
          <p className={noticeOk}>{OK_MESSAGES[params.ok]}</p>
        ) : null}
        <Link
          href="/conectar"
          className={`${card} flex items-center justify-between p-5 transition hover:border-accent/40`}
        >
          <div>
            <div className="font-medium">Conexión con CareLink</div>
            <div className="mt-0.5 text-sm text-muted">
              Conecta, revisa el estado o desconecta tu cuenta de CareLink.
            </div>
          </div>
          <span className="text-accent" aria-hidden="true">
            →
          </span>
        </Link>
        <Link
          href="/conexiones"
          className={`${card} flex items-center justify-between p-5 transition hover:border-accent/40`}
        >
          <div>
            <div className="font-medium">Conexiones activas</div>
            <div className="mt-0.5 text-sm text-muted">Revisa o revoca el acceso de Claude.</div>
          </div>
          <span className="text-accent" aria-hidden="true">
            →
          </span>
        </Link>
        <Link
          href="/nueva-clave"
          className={`${card} flex items-center justify-between p-5 transition hover:border-accent/40`}
        >
          <div>
            <div className="font-medium">Cambiar contraseña</div>
            <div className="mt-0.5 text-sm text-muted">Elige una contraseña nueva para entrar.</div>
          </div>
          <span className="text-accent" aria-hidden="true">
            →
          </span>
        </Link>
        <form action={deleteAccount} className={`${card} space-y-4 border-danger/25 p-6`}>
          <h2 className="font-medium text-danger">Borrar mi cuenta y todos mis datos</h2>
          <p className="text-sm leading-relaxed text-muted">
            Se borran de inmediato tu usuario, tus lecturas, eventos, anotaciones y consentimientos.
            Las copias de seguridad cifradas se eliminan solas en un máximo de 28 días. Esto no se
            puede deshacer.
          </p>
          <div className="space-y-2">
            <label htmlFor="confirm" className="text-sm">
              Escribe <strong className="font-mono">BORRAR</strong> para confirmar
            </label>
            <input id="confirm" name="confirm" autoComplete="off" className={input} />
          </div>
          <button type="submit" className={`${btnDanger} w-full`}>
            Borrar todo
          </button>
          {params.e ? (
            <p className={noticeError}>
              No se pudo borrar. Revisa la confirmación e intenta de nuevo.
            </p>
          ) : null}
        </form>
        <form action={signOut}>
          <button type="submit" className={`${btnGhost} w-full`}>
            Cerrar sesión
          </button>
        </form>
      </div>
    </PageShell>
  );
}
