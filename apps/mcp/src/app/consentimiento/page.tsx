import { redirect } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, card, noticeError, noticeOk } from "@/components/ui";
import { CONSENT_POINTS, CONSENT_VERSION, hasCurrentConsent } from "@/lib/consent";
import { safeNext, withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

async function accept(formData: FormData) {
  "use server";
  const next = safeNext(String(formData.get("next") ?? ""));
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("record_consent", { p_version: CONSENT_VERSION });
  if (error) redirect(withNext("/consentimiento", next) + (next ? "&e=1" : "?e=1"));
  redirect(next ?? "/consentimiento?ok=1");
}

export default async function Consent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const params = await searchParams;
  const next = safeNext(params.next);
  if (!user) redirect(withNext("/login", next));
  const current = await hasCurrentConsent(supabase);
  if (current && next) redirect(next);

  return (
    <PageShell
      eyebrow={`Versión ${CONSENT_VERSION}`}
      title="Consentimiento"
      intro="Antes de conectar tus datos, revisa y acepta cómo se tratan."
    >
      <div className="space-y-5">
        <ol className={`${card} space-y-4 p-6`}>
          {CONSENT_POINTS.map((p, i) => (
            <li key={p} className="flex gap-4 text-sm leading-relaxed text-muted">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft font-mono text-xs text-accent">
                {i + 1}
              </span>
              <span>{p}</span>
            </li>
          ))}
        </ol>
        {current || params.ok ? (
          <p className={noticeOk}>Aceptaste esta versión. Puedes cerrar esta página.</p>
        ) : (
          <form action={accept}>
            <input type="hidden" name="next" value={next ?? ""} />
            <button type="submit" className={`${btnPrimary} w-full`}>
              Acepto
            </button>
          </form>
        )}
        {params.e ? <p className={noticeError}>No se pudo guardar. Intenta de nuevo.</p> : null}
        <p className="text-sm text-muted">
          <Link href="/terminos#privacidad" className="text-accent hover:underline">
            Privacidad
          </Link>{" "}
          ·{" "}
          <Link href="/conexiones" className="text-accent hover:underline">
            Conexiones activas
          </Link>{" "}
          ·{" "}
          <Link href="/cuenta" className="text-accent hover:underline">
            Mi cuenta
          </Link>
        </p>
      </div>
    </PageShell>
  );
}
