import Link from "next/link";
import { Logo } from "./logo";
import { btnPrimary } from "./ui";

const NAV = [
  { href: "/#como-funciona", label: "Cómo funciona" },
  { href: "/#probar", label: "Pruébalo" },
  { href: "/#conectar", label: "Conectar" },
  { href: "/terminos", label: "Términos" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-line/60 bg-canvas/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav aria-label="Principal" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="rounded-lg px-3 py-2 text-sm text-muted transition hover:bg-white/[0.04] hover:text-fg"
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="hidden rounded-lg px-3 py-2 text-sm text-muted transition hover:text-fg sm:inline-flex"
          >
            Iniciar sesión
          </Link>
          <Link href="/#probar" className={`${btnPrimary} px-3.5 py-2`}>
            Pruébalo aquí
          </Link>
        </div>
      </div>
    </header>
  );
}
