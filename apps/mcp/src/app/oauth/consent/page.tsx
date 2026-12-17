import { redirect } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { btnGhost, btnPrimary, card, noticeError, noticeWarn } from "@/components/ui";
import { hasCurrentConsent } from "@/lib/consent";
import { withNext } from "@/lib/next-path";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Consent screen of the Supabase OAuth 2.1 Server (ADR-0006). Supabase sends
 * the user here with ?authorization_id=… when a connector (Claude) asks for
 * access. Spanish UI; the decision goes back to Supabase, which redirects to
 * the client with a code (approve) or an error (deny).
 */

const ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

async function decide(formData: FormData) {
  "use server";
  const id = String(formData.get("authorization_id") ?? "");
  if (!ID_RE.test(id)) redirect("/oauth/consent?e=1");
  const supabase = await supabaseServer();
  const approve = formData.get("decision") === "approve";
  const { data, error } = approve
    ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
    : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data?.redirect_url) redirect(`/oauth/consent?authorization_id=${id}&e=1`);
  redirect(data.redirect_url);
}

function host(uri: string | undefined): string | null {
  if (!uri) return null;
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
}

export default async function OAuthConsent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const id = params.authorization_id ?? "";
  if (!ID_RE.test(id)) {
    return (
      <PageShell eyebrow="Autorización" title="Conectar con Claude">
        <p className={noticeWarn}>
          Falta la solicitud de autorización. Vuelve a Claude e intenta conectar de nuevo.
        </p>
      </PageShell>
    );
  }
  const self = `/oauth/consent?authorization_id=${id}`;
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(withNext("/login", self));
  // Versioned consent for the data processing comes first (CLAUDE.md principle 6).
  if (!(await hasCurrentConsent(supabase))) redirect(withNext("/consentimiento", self));

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) {
    return (
      <PageShell eyebrow="Autorización" title="Conectar con Claude">
        <p className={noticeWarn}>
          La solicitud ya no es válida o expiró. Vuelve a Claude e intenta conectar de nuevo.
        </p>
      </PageShell>
    );
  }
  // Already approved before: Supabase answers with the redirect directly.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const clientHost = host(data.client.uri);
  const redirectHost = host(data.redirect_uri);
  return (
    <PageShell
      eyebrow="Autorización"
      title="Conectar con Claude"
      intro={
        <>
          <strong className="text-fg">{data.client.name || "Una aplicación"}</strong>
          {clientHost ? ` (${clientHost})` : ""} quiere acceder a tus datos de diabetes.
        </>
      }
    >
      <div className="space-y-5">
        <div className={`${card} grid gap-6 p-6 sm:grid-cols-2`}>
          <div>
            <h2 className="text-sm font-medium text-ok">Podrá</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
              <li>
                Leer tus datos de glucosa, insulina, comidas registradas y estado de la bomba y el
                sensor.
              </li>
              <li>Pedir una actualización de tus datos desde CareLink.</li>
            </ul>
          </div>
          <div>
            <h2 className="text-sm font-medium text-danger">No podrá</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
              <li>Cambiar nada en tu bomba ni en CareLink: el servicio es de solo lectura.</li>
              <li>Ver tu correo ni tu nombre en las respuestas de las herramientas.</li>
            </ul>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          Recuerda: no recomienda dosis y no es un sistema de alertas. Puedes revocar el acceso
          cuando quieras en{" "}
          <Link href="/conexiones" className="text-accent hover:underline">
            Conexiones activas
          </Link>
          .
        </p>
        {redirectHost ? (
          <p className="font-mono text-xs text-faint">Al terminar volverás a: {redirectHost}</p>
        ) : null}
        <form action={decide} className="flex flex-col gap-3 sm:flex-row">
          <input type="hidden" name="authorization_id" value={id} />
          <button type="submit" name="decision" value="approve" className={`${btnPrimary} flex-1`}>
            Autorizar
          </button>
          <button type="submit" name="decision" value="deny" className={`${btnGhost} flex-1`}>
            Rechazar
          </button>
        </form>
        {params.e ? <p className={noticeError}>No se pudo completar. Intenta de nuevo.</p> : null}
      </div>
    </PageShell>
  );
}
