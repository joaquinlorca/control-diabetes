import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

/** Layout of the small account pages (login, consent, connections, account). */
export function PageShell({
  eyebrow,
  title,
  intro,
  back,
  children,
}: {
  /** Optional "← label" link above the title. */
  back?: { href: string; label: string };
  eyebrow?: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader />
      <div className="relative overflow-hidden">
        <div className="bg-grid pointer-events-none absolute inset-0 -z-10" />
        <div className="pointer-events-none absolute left-1/2 top-[-12rem] -z-10 h-[28rem] w-[46rem] -translate-x-1/2 rounded-full bg-accent-deep/25 blur-[120px]" />
        <main className="mx-auto min-h-[70dvh] max-w-xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="animate-fade-up">
            {back ? (
              <Link
                href={back.href}
                className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-fg"
              >
                <span aria-hidden="true">←</span> {back.label}
              </Link>
            ) : null}
            {eyebrow ? (
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">{eyebrow}</p>
            ) : null}
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
            {intro ? <div className="mt-4 leading-relaxed text-muted">{intro}</div> : null}
          </div>
          <div className="mt-10 animate-fade-up [animation-delay:120ms]">{children}</div>
        </main>
      </div>
      <SiteFooter />
    </>
  );
}
