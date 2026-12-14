import { redirect } from "next/navigation";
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
    <main>
      <h1>Consentimiento</h1>
      <p>Versión {CONSENT_VERSION}</p>
      <ul>
        {CONSENT_POINTS.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      {current || params.ok ? (
        <p>Aceptaste esta versión. Puedes cerrar esta página.</p>
      ) : (
        <form action={accept}>
          <input type="hidden" name="next" value={next ?? ""} />
          <button type="submit">Acepto</button>
        </form>
      )}
      {params.e ? <p>No se pudo guardar. Intenta de nuevo.</p> : null}
      <p>
        <a href="/conexiones">Conexiones activas</a> · <a href="/cuenta">Mi cuenta</a>
      </p>
    </main>
  );
}
