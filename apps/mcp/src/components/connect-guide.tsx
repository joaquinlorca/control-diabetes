import { existsSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { CopyField } from "./copy-field";
import { Reveal } from "./reveal";

/** Screenshots are optional: a missing file shows a dashed placeholder instead. */
function Shot({ name, label }: { name: string; label: string }) {
  if (existsSync(join(process.cwd(), "public", "onboarding", name))) {
    return (
      <img
        src={`/onboarding/${name}`}
        alt={label}
        className="w-full rounded-xl border border-line"
        loading="lazy"
      />
    );
  }
  return (
    <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-line-strong px-3 text-center text-xs text-faint">
      {label}
    </div>
  );
}

function Chip({ children, ok }: { children: React.ReactNode; ok?: boolean }) {
  return (
    <span
      className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
        ok ? "border-ok/35 text-ok" : "border-line text-muted"
      }`}
    >
      {children}
    </span>
  );
}

function Phase({ label }: { label: string }) {
  return (
    <div className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-accent">
      {label}
    </div>
  );
}

function Item({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="relative pb-6 last:pb-0">
      <span
        aria-hidden="true"
        className="absolute -left-[1.6rem] top-1 h-3 w-3 rounded-full border-2 border-accent bg-canvas"
      />
      <h3 className="font-medium">{title}</h3>
      {children ? (
        <div className="mt-1.5 space-y-2.5 text-sm leading-relaxed text-muted">{children}</div>
      ) : null}
    </li>
  );
}

const timeline = "ml-1.5 space-y-0 border-l-2 border-line pl-6";
const link = "text-accent underline underline-offset-4";

/** Landing "Conectar" guide (ADR-0025): first the pump (CareLink), then Claude. */
export function ConnectGuide({ mcpUrl }: { mcpUrl: string }) {
  return (
    <div className="space-y-8">
      <Reveal>
        <div className="space-y-4">
          <Phase label="Parte 1 · Tu bomba" />
          <ol className={timeline}>
            <Item title="Crea tu cuenta y escribe tu usuario de CareLink">
              <p>
                <Link href="/registro" className={link}>
                  Crea tu cuenta
                </Link>{" "}
                (o{" "}
                <Link href="/login" className={link}>
                  inicia sesión
                </Link>
                ) y, en Conectar CareLink, escribe tu nombre de usuario de CareLink, no tu correo.
              </p>
              <p className="rounded-xl border border-line-strong bg-accent-soft px-3 py-2.5 text-fg">
                <strong className="text-accent">¿No conoces tu nombre de usuario?</strong> Si entras
                a CareLink con tu correo, en su inicio de sesión toca ¿Ha olvidado su nombre de
                usuario? y sigue los pasos.
              </p>
            </Item>
            <Item title="Te enviamos una solicitud desde un correo de Glico">
              <p>
                Es una cuenta de cuidador de Glico. Las enviamos en tandas, normalmente en menos de
                24 h.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Chip>En cola</Chip>
                <span aria-hidden="true" className="text-xs text-faint">
                  →
                </span>
                <Chip>Solicitud enviada</Chip>
              </div>
            </Item>
            <Item title="La apruebas en MiniMed Mobile">
              <div className="grid grid-cols-2 gap-2">
                <Shot name="02-aprobar-solicitud-1.png" label="Aviso de la solicitud" />
                <Shot name="03-aprobar-solicitud-2.png" label="Aprobar la solicitud" />
              </div>
            </Item>
            <Item title="Glico empieza a sincronizar solo">
              <p>En minutos. La solicitud vence a los 14 días: si pasa, la pides de nuevo.</p>
              <div className="flex">
                <Chip ok>Conectada</Chip>
              </div>
            </Item>
          </ol>
        </div>
      </Reveal>

      <Reveal delay={120}>
        <div className="space-y-4">
          <Phase label="Parte 2 · Claude" />
          <ol className={timeline}>
            <Item title="Agrega el conector">
              <p>
                En Claude, abre Configuración → Conectores → Agregar conector personalizado y pega
                el link de abajo.
              </p>
            </Item>
            <Item title="Entra y autoriza">
              <p>
                Inicia sesión con tu correo, acepta el consentimiento y autoriza a Claude. Listo:
                pregúntale.
              </p>
            </Item>
          </ol>
          <CopyField label="URL del conector" value={mcpUrl} />
        </div>
      </Reveal>
    </div>
  );
}
