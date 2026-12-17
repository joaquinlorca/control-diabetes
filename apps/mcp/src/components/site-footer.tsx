import Link from "next/link";
import { Logo } from "./logo";

const LINKS = [
  { href: "/terminos", label: "Términos" },
  { href: "/terminos#privacidad", label: "Privacidad" },
  { href: "/terminos#demo", label: "Sobre la demo" },
  { href: "/login", label: "Iniciar sesión" },
  { href: "/conexiones", label: "Conexiones" },
  { href: "/cuenta", label: "Mi cuenta" },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-line/60">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm space-y-3">
          <Logo />
          <p className="text-sm leading-relaxed text-faint">
            No recomienda dosis ni cambios en la bomba y no es un sistema de alertas. Para
            hipoglucemias, usa las alarmas de tu bomba. Ante cualquier duda, consulta a tu equipo
            médico.
          </p>
        </div>
        <nav aria-label="Pie de página" className="grid grid-cols-2 gap-x-10 gap-y-2 text-sm">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="text-muted transition hover:text-accent">
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="mx-auto max-w-6xl px-4 pb-10 font-mono text-xs text-faint sm:px-6">
        Código abierto · AGPL-3.0 · Proyecto independiente, sin relación con Medtronic ni Anthropic.
      </div>
    </footer>
  );
}
