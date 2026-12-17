import { requireAdmin } from "@/lib/playground/admin";
import { providerConfig } from "@/lib/playground/handlers";
import { DAILY_QUESTION_LIMIT } from "@/lib/playground/limit";
import { DemoChat } from "./demo-chat";
import { Reveal, RevealWords } from "./reveal";

/** "Pruébalo aquí": the public demo chat over synthetic data (ADR-0022). */
export async function DemoSection({ id = "probar" }: { id?: string }) {
  const isAdmin = (await requireAdmin()) !== null;
  const cfg = providerConfig();
  return (
    <section id={id} className="relative scroll-mt-20 px-4 py-24 sm:px-6 sm:py-32">
      <div className="pointer-events-none absolute left-1/2 top-24 -z-10 h-[30rem] w-[52rem] max-w-full -translate-x-1/2 rounded-full bg-accent-deep/20 blur-[140px]" />
      <div className="mx-auto max-w-4xl">
        <div className="text-center">
          <Reveal>
            <p className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-accent-soft px-3 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" /> Demo en vivo
            </p>
          </Reveal>
          <RevealWords
            text="Pruébalo aquí"
            accent={["aquí"]}
            className="mt-5 text-4xl font-semibold tracking-tight sm:text-6xl"
          />
          <Reveal delay={250}>
            <p className="mx-auto mt-4 max-w-xl text-balance text-lg text-muted">
              Chat de simulación con datos falsos. Pregunta lo que quieras sobre una persona
              ficticia con una MiniMed 780G.
            </p>
          </Reveal>
        </div>
        <Reveal delay={400} className="mt-12">
          <DemoChat
            provider={cfg.name}
            model={cfg.model}
            hasApiKey={cfg.hasKey}
            isAdmin={isAdmin}
            dailyLimit={DAILY_QUESTION_LIMIT}
          />
        </Reveal>
      </div>
    </section>
  );
}
