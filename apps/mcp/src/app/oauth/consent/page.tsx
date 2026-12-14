import { redirect } from "next/navigation";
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
      <main>
        <h1>Conectar con Claude</h1>
        <p>Falta la solicitud de autorización. Vuelve a Claude e intenta conectar de nuevo.</p>
      </main>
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
      <main>
        <h1>Conectar con Claude</h1>
        <p>La solicitud ya no es válida o expiró. Vuelve a Claude e intenta conectar de nuevo.</p>
      </main>
    );
  }
  // Already approved before: Supabase answers with the redirect directly.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const clientHost = host(data.client.uri);
  const redirectHost = host(data.redirect_uri);
  return (
    <main>
      <h1>Conectar con Claude</h1>
      <p>
        <strong>{data.client.name || "Una aplicación"}</strong>
        {clientHost ? ` (${clientHost})` : ""} quiere acceder a tus datos de diabetes.
      </p>
      <p>Si lo autorizas, podrá:</p>
      <ul>
        <li>
          Leer tus datos de glucosa, insulina, comidas registradas y estado de la bomba y el sensor.
        </li>
        <li>Pedir una actualización de tus datos desde CareLink.</li>
      </ul>
      <p>No podrá:</p>
      <ul>
        <li>Cambiar nada en tu bomba ni en CareLink: el servicio es de solo lectura.</li>
        <li>Ver tu correo ni tu nombre en las respuestas de las herramientas.</li>
      </ul>
      <p>
        Recuerda: no recomienda dosis y no es un sistema de alertas. Puedes revocar el acceso cuando
        quieras en <a href="/conexiones">Conexiones activas</a>.
      </p>
      {redirectHost ? <p>Al terminar volverás a: {redirectHost}</p> : null}
      <form action={decide}>
        <input type="hidden" name="authorization_id" value={id} />
        <button type="submit" name="decision" value="approve">
          Autorizar
        </button>{" "}
        <button type="submit" name="decision" value="deny">
          Rechazar
        </button>
      </form>
      {params.e ? <p>No se pudo completar. Intenta de nuevo.</p> : null}
    </main>
  );
}
