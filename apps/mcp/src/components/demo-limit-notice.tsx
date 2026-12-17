import Link from "next/link";
import { LogoMark } from "./logo";
import { btnGhost, btnPrimary } from "./ui";

/**
 * Which daily limit of the public demo was reached (ADR-0022): this visitor's
 * questions ("ip") or the demo's total for the day ("global").
 */
export type DemoLimit = "ip" | "global";

/** Maps the stable error codes of `/probar/chat` to a limit, or null for any other error. */
export function limitFromCode(code: string): DemoLimit | null {
  if (code === "limit_ip") return "ip";
  if (code === "limit_global") return "global";
  return null;
}

/**
 * A calm card shown in place of the generic error once a daily limit is
 * reached. No alarm language: it is a pause, not a failure.
 */
export function DemoLimitNotice({ kind, dailyLimit }: { kind: DemoLimit; dailyLimit: number }) {
  const title =
    kind === "ip"
      ? "Llegaste a tu límite de preguntas por hoy"
      : "La demo alcanzó su límite de hoy";
  const body =
    kind === "ip"
      ? `Ya usaste tus ${dailyLimit} preguntas de la demo. Vuelve mañana para seguir probando, o conecta tu propia cuenta para preguntarle a Claude por tus datos reales.`
      : "Mucha gente la probó hoy y se acabaron las preguntas del día. Vuelve mañana, o conecta tu propia cuenta para preguntarle a Claude por tus datos reales.";
  return (
    <div
      role="status"
      data-limit={kind}
      className="mx-auto max-w-md rounded-2xl border border-line-strong bg-accent-soft p-5 text-center animate-fade-up"
    >
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong bg-canvas">
        <LogoMark className="h-5 w-5" />
      </div>
      <p className="mt-3 text-sm font-medium text-fg">{title}</p>
      <p className="mt-1.5 text-sm text-muted">{body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Link href="/#conectar" className={btnPrimary}>
          Conectar mi cuenta
        </Link>
        <Link href="/terminos#demo" className={btnGhost}>
          Cómo funciona la demo
        </Link>
      </div>
    </div>
  );
}
