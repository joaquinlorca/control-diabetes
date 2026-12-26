import { existsSync } from "node:fs";
import { join } from "node:path";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import {
  btnDanger,
  btnGhost,
  btnPrimary,
  card,
  input,
  noticeError,
  noticeInfo,
  noticeOk,
} from "@/components/ui";
import { hasCurrentConsent } from "@/lib/consent";
import { errorMessage, parseStatus, rpcErrorCode, validateUsername } from "@/lib/onboarding";
import { supabaseServer } from "@/lib/supabase/server";

async function submitUsername(formData: FormData) {
  "use server";
  const v = validateUsername(String(formData.get("username") ?? ""));
  if (!v.ok) redirect(`/conectar?e=${v.code}`);
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("request_carelink_link", { p_username: v.value });
  // The RPC raises P0001 with the error code as message. Only known codes reach the URL.
  if (error) redirect(`/conectar?e=${rpcErrorCode(error.message)}`);
  redirect("/conectar");
}

async function cancel() {
  "use server";
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("cancel_my_onboarding");
  if (error) redirect("/conectar?e=cancel_failed");
  redirect("/conectar");
}

/** Screenshots are optional: a missing file just hides the image. */
async function disconnect() {
  "use server";
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("disconnect_my_carelink");
  if (error) redirect("/conectar?e=disconnect_failed");
  redirect("/conectar?ok=desconectado");
}

/** Stops the CareLink connection (ADR-0026). Synced data is kept; deleting it is in Mi cuenta. */
function DisconnectForm({ sent }: { sent?: boolean }) {
  return (
    <form action={disconnect} className={`${card} space-y-3 p-5`}>
      <h2 className="font-medium">{sent ? "Cancelar la solicitud" : "Desconectar CareLink"}</h2>
      <p className="text-sm leading-relaxed text-muted">
        {sent
          ? "Dejamos de esperar tu aprobación y retiramos la solicitud."
          : "Glico deja de recibir datos nuevos de tu bomba y deja de seguir tu cuenta de CareLink."}{" "}
        Los datos ya guardados se mantienen; para borrarlos, borra tu cuenta en Mi cuenta. Puedes
        volver a conectarte cuando quieras.
      </p>
      <button type="submit" className={`${btnDanger} w-full`}>
        {sent ? "Cancelar solicitud" : "Desconectar CareLink"}
      </button>
    </form>
  );
}

function hasImage(name: string): boolean {
  return existsSync(join(process.cwd(), "public", "onboarding", name));
}

function Step({ n, children, img }: { n: number; children: React.ReactNode; img?: string }) {
  return (
    <li className="flex gap-4 text-sm leading-relaxed text-muted">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent-soft font-mono text-xs text-accent">
        {n}
      </span>
      <div className="space-y-3">
        <p>{children}</p>
        {img && hasImage(img) ? (
          <img
            src={`/onboarding/${img}`}
            alt=""
            className="max-w-full rounded-xl border border-line"
          />
        ) : null}
      </div>
    </li>
  );
}

function UsernameForm({ error }: { error?: string | undefined }) {
  return (
    <form action={submitUsername} className={`${card} space-y-4 p-6`}>
      <div className="space-y-2">
        <label htmlFor="username" className="text-sm font-medium">
          Tu usuario de CareLink
        </label>
        <input
          id="username"
          name="username"
          required
          minLength={3}
          maxLength={64}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={input}
        />
        <p className="text-xs leading-relaxed text-faint">
          Es el nombre de usuario con el que entras a CareLink, no tu correo. Si no lo recuerdas,
          usa &quot;¿Ha olvidado su nombre de usuario?&quot; en carelink.minimed.eu.
        </p>
      </div>
      <button type="submit" className={`${btnPrimary} w-full`}>
        Conectar CareLink
      </button>
      {error ? <p className={noticeError}>{errorMessage(error)}</p> : null}
    </form>
  );
}

export default async function Connect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fconectar");
  if (!(await hasCurrentConsent(supabase))) redirect("/consentimiento?next=%2Fconectar");

  const params = await searchParams;
  const { data } = await supabase.rpc("my_onboarding_status");
  const st = parseStatus(data);

  let body: React.ReactNode;
  let refresh = false;
  switch (st.status) {
    case "queued":
      body = (
        <div className="space-y-4">
          <div className={noticeInfo}>
            Te enviaremos la solicitud de <strong>{st.displayName ?? "tu cuenta"}</strong> pronto,
            normalmente en menos de 24 h. Cuando esté lista, te pediremos que la apruebes aquí.
          </div>
          <form action={cancel}>
            <button type="submit" className={`${btnGhost} w-full`}>
              Corregir mi usuario
            </button>
          </form>
        </div>
      );
      break;
    case "no_capacity":
      body = (
        <div className="space-y-4">
          <div className={noticeInfo}>
            Estamos habilitando más cupos. Guardamos tu solicitud y te avisaremos en esta página
            apenas haya espacio.
          </div>
          <form action={cancel}>
            <button type="submit" className={`${btnGhost} w-full`}>
              Corregir mi usuario
            </button>
          </form>
        </div>
      );
      break;
    case "request_sent":
      refresh = true;
      body = (
        <div className="space-y-5">
          <p className={noticeInfo}>
            Ya enviamos la solicitud. Falta tu aprobación; esta página se actualiza sola.
          </p>
          <ol className={`${card} space-y-5 p-6`}>
            <Step n={1} img="02-aprobar-solicitud-1.png">
              Abre la app MiniMed Mobile en tu teléfono.
            </Step>
            <Step n={2} img="03-aprobar-solicitud-2.png">
              Aprueba la solicitud de <strong>{st.displayName ?? "Glico"}</strong> que llegó a tu
              cuenta.
            </Step>
          </ol>
          <p className="text-xs leading-relaxed text-faint">
            Si escribiste mal tu usuario de CareLink, cancela la solicitud y envíala de nuevo. Si no
            la apruebas, vence sola en 14 días.
          </p>
          <DisconnectForm sent />
        </div>
      );
      break;
    case "linked": {
      const h = await headers();
      const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
      body = (
        <div className="space-y-5">
          <p className={noticeOk}>Listo: tu CareLink está conectado.</p>
          <ol className={`${card} space-y-5 p-6`}>
            <Step n={1} img="04-conector-claude-1.png">
              En Claude, ve a Configuración → Conectores.
            </Step>
            <Step n={2} img="05-conector-claude-2.png">
              Elige &quot;Agregar conector personalizado&quot; y pega esta URL:{" "}
              <code className="break-all rounded bg-canvas/60 px-1.5 py-0.5 font-mono text-xs text-fg">
                {origin}/api/mcp
              </code>
            </Step>
          </ol>
          <DisconnectForm />
        </div>
      );
      break;
    }
    default:
      body = (
        <div className="space-y-4">
          {params.ok === "desconectado" ? (
            <p className={noticeOk}>Listo: desconectamos tu cuenta de CareLink.</p>
          ) : null}
          {st.status === "expired" ? (
            <p className={noticeInfo}>
              La solicitud anterior venció sin aprobarse. Puedes enviarla de nuevo.
            </p>
          ) : null}
          <UsernameForm error={params.e} />
        </div>
      );
  }

  return (
    <PageShell
      back={{ href: "/cuenta", label: "Mi cuenta" }}
      eyebrow="Cuenta"
      title="Conectar CareLink"
      intro="Solo lectura: nunca pedimos tu contraseña de CareLink."
    >
      {refresh ? <meta httpEquiv="refresh" content="60" /> : null}
      {body}
      {params.e && st.status !== "none" && st.status !== "expired" ? (
        <p className={`${noticeError} mt-4`}>{errorMessage(params.e)}</p>
      ) : null}
      <p className="mt-6 text-sm text-muted">
        <Link href="/cuenta" className="text-accent hover:underline">
          Mi cuenta
        </Link>
      </p>
    </PageShell>
  );
}
