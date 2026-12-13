import { redirect } from "next/navigation";
import { CONSENT_POINTS, CONSENT_VERSION } from "@/lib/consent";
import { supabaseServer } from "@/lib/supabase/server";

async function accept() {
  "use server";
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("record_consent", { p_version: CONSENT_VERSION });
  redirect(error ? "/consentimiento?e=1" : "/consentimiento?ok=1");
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
  if (!user) redirect("/login");
  const params = await searchParams;
  const { data: records } = await supabase
    .from("consent_records")
    .select("version, accepted_at")
    .order("accepted_at", { ascending: false })
    .limit(1);
  const current = records?.[0]?.version === CONSENT_VERSION;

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
          <button type="submit">Acepto</button>
        </form>
      )}
      {params.e ? <p>No se pudo guardar. Intenta de nuevo.</p> : null}
      <p>
        <a href="/cuenta">Mi cuenta</a>
      </p>
    </main>
  );
}
