import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

/** Active OAuth connections (ADR-0006): list and revoke. */

async function revoke(formData: FormData) {
  "use server";
  const clientId = String(formData.get("client_id") ?? "");
  if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(clientId)) redirect("/conexiones?e=1");
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId });
  if (error) redirect("/conexiones?e=1");
  revalidatePath("/conexiones");
  redirect("/conexiones?ok=1");
}

const dateFmt = new Intl.DateTimeFormat("es-CL", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Santiago",
});

export default async function Connections({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(withNext("/login", "/conexiones"));
  const params = await searchParams;
  const { data: grants, error } = await supabase.auth.oauth.listGrants();

  return (
    <main>
      <h1>Conexiones activas</h1>
      <p>
        Aplicaciones que pueden leer tus datos a través del conector. Al revocar, dejan de tener
        acceso de inmediato.
      </p>
      {error ? <p>No se pudieron cargar las conexiones.</p> : null}
      {grants && grants.length === 0 ? <p>No hay conexiones activas.</p> : null}
      <ul>
        {(grants ?? []).map((g) => (
          <li key={g.client.id}>
            <strong>{g.client.name || "Aplicación sin nombre"}</strong>
            {g.granted_at ? ` · desde ${dateFmt.format(new Date(g.granted_at))}` : ""}{" "}
            <form action={revoke} style={{ display: "inline" }}>
              <input type="hidden" name="client_id" value={g.client.id} />
              <button type="submit">Revocar</button>
            </form>
          </li>
        ))}
      </ul>
      {params.ok ? <p>Acceso revocado.</p> : null}
      {params.e ? <p>No se pudo revocar. Intenta de nuevo.</p> : null}
      <p>
        <a href="/cuenta">Mi cuenta</a>
      </p>
    </main>
  );
}
