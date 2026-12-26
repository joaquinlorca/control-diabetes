import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { btnDanger, card, noticeError, noticeInfo, noticeOk } from "@/components/ui";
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
    <PageShell
      back={{ href: "/cuenta", label: "Mi cuenta" }}
      eyebrow="Cuenta"
      title="Conexiones activas"
      intro="Aplicaciones que pueden leer tus datos a través del conector. Al revocar, dejan de tener acceso de inmediato."
    >
      <div className="space-y-4">
        {params.ok ? <p className={noticeOk}>Acceso revocado.</p> : null}
        {params.e ? <p className={noticeError}>No se pudo revocar. Intenta de nuevo.</p> : null}
        {error ? <p className={noticeError}>No se pudieron cargar las conexiones.</p> : null}
        {grants && grants.length === 0 ? (
          <p className={noticeInfo}>No hay conexiones activas.</p>
        ) : null}
        {(grants ?? []).length > 0 ? (
          <ul className={`${card} divide-y divide-line`}>
            {(grants ?? []).map((g) => (
              <li key={g.client.id} className="flex items-center justify-between gap-4 p-5">
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {g.client.name || "Aplicación sin nombre"}
                  </div>
                  {g.granted_at ? (
                    <div className="mt-0.5 text-xs text-faint">
                      Desde {dateFmt.format(new Date(g.granted_at))}
                    </div>
                  ) : null}
                </div>
                <form action={revoke}>
                  <input type="hidden" name="client_id" value={g.client.id} />
                  <button type="submit" className={btnDanger}>
                    Revocar
                  </button>
                </form>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="pt-2 text-sm">
          <Link href="/cuenta" className="text-accent hover:underline">
            Mi cuenta →
          </Link>
        </p>
      </div>
    </PageShell>
  );
}
