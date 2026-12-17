import Link from "next/link";
import { headers } from "next/headers";
import { CopyField } from "@/components/copy-field";
import { DemoSection } from "@/components/demo-section";
import { HeroChat } from "@/components/hero-chat";
import { Reveal, RevealWords } from "@/components/reveal";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { btnGhost, btnPrimary } from "@/components/ui";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: "M4 6h16M4 12h10M4 18h7",
    title: "Pregunta en lenguaje simple",
    text: "«¿Cómo dormí de glucosa?» o «¿qué pasó el martes?». Claude busca en tus datos y te lo explica sin tecnicismos.",
  },
  {
    icon: "M12 3v18M3 12h18",
    title: "Patrones que se te escapan",
    text: "Tiempo en rango, bajas nocturnas, comidas que te suben, uso de SmartGuard. Métricas calculadas con las mismas reglas cada vez.",
  },
  {
    icon: "M8 4h8l4 4v12H4V4h4Zm0 8h8m-8 4h5",
    title: "Lista para tu consulta",
    text: "Arma un resumen y preguntas para tu equipo médico. Analiza y explica: nunca recomienda dosis ni cambios en la bomba.",
  },
  {
    icon: "M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z",
    title: "Solo lectura y privado",
    text: "No toca tu bomba ni CareLink. Tus datos están cifrados, puedes revocar el acceso y borrar tu cuenta cuando quieras.",
  },
];

const STEPS = [
  {
    title: "Agrega el conector",
    text: "En Claude, abre Configuración → Conectores → Agregar conector personalizado.",
  },
  {
    title: "Pega la URL",
    text: "Usa la dirección de abajo. El plan Free de Claude permite un conector personalizado.",
  },
  {
    title: "Entra y autoriza",
    text: "Inicia sesión con tu correo, acepta el consentimiento y autoriza a Claude. Listo: pregúntale.",
  },
];

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { borrada } = await searchParams;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
  return (
    <>
      <SiteHeader />
      <main className="relative overflow-hidden">
        {borrada ? (
          <p
            role="status"
            className="mx-auto mt-6 max-w-xl rounded-xl border border-ok/30 bg-ok/10 px-4 py-3 text-center text-sm text-ok"
          >
            Tu cuenta y todos tus datos fueron borrados.
          </p>
        ) : null}
        {/* Hero */}
        <section className="relative px-4 pb-24 pt-16 sm:px-6 sm:pt-24 lg:pb-32">
          <div className="bg-grid pointer-events-none absolute inset-0 -z-10" />
          <div className="pointer-events-none absolute -top-40 left-1/2 -z-10 h-[36rem] w-[60rem] max-w-[140%] -translate-x-1/2 rounded-full bg-accent-deep/25 blur-[140px]" />
          <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-accent-soft px-3 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-accent animate-fade-up">
                Conector MCP · MiniMed 780G
              </p>
              <h1 className="mt-6 text-balance text-4xl font-semibold leading-[1.05] tracking-tight animate-fade-up [animation-delay:80ms] sm:text-6xl">
                Tus datos de CareLink, explicados en una{" "}
                <span className="text-gradient animate-shimmer">conversación</span>.
              </h1>
              <p className="mt-6 max-w-xl text-pretty text-lg leading-relaxed text-muted animate-fade-up [animation-delay:160ms]">
                Conecta tu bomba con Claude y pregunta por tu glucosa, tus patrones y tu próxima
                consulta, en lenguaje simple. Solo lectura y sin recomendar dosis.
              </p>
              <div className="mt-9 flex flex-wrap gap-3 animate-fade-up [animation-delay:240ms]">
                <Link href="#probar" className={`${btnPrimary} px-5 py-3 text-[15px]`}>
                  Pruébalo aquí
                  <span aria-hidden="true">↓</span>
                </Link>
                <Link href="#conectar" className={`${btnGhost} px-5 py-3 text-[15px]`}>
                  Conectar mi cuenta
                </Link>
              </div>
              <dl className="mt-12 grid max-w-md grid-cols-3 gap-6 border-t border-line pt-6 animate-fade-up [animation-delay:320ms]">
                {[
                  ["0", "cambios en tu bomba"],
                  ["0", "dosis recomendadas"],
                  ["100 %", "código abierto"],
                ].map(([v, l]) => (
                  <div key={l} className="flex flex-col-reverse">
                    <dt className="mt-1 text-xs leading-snug text-faint">{l}</dt>
                    <dd className="font-mono text-2xl font-medium text-fg">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="animate-fade-up [animation-delay:200ms]">
              <HeroChat />
              <p className="mt-4 text-center text-xs text-faint">
                Ejemplo ilustrativo con datos ficticios.
              </p>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="como-funciona" className="scroll-mt-20 px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-6xl">
            <Reveal>
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">
                Cómo funciona
              </p>
            </Reveal>
            <RevealWords
              text="Claude lee tus datos. Tú haces las preguntas."
              accent={["preguntas."]}
              className="mt-4 max-w-3xl text-3xl font-semibold tracking-tight sm:text-5xl"
            />
            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f, i) => (
                <Reveal key={f.title} delay={i * 110}>
                  <div className="group h-full rounded-2xl border border-line bg-surface/70 p-6 transition duration-500 hover:-translate-y-1 hover:border-accent/40 hover:bg-raised">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong bg-accent-soft text-accent transition duration-500 group-hover:scale-110 group-hover:bg-accent-strong group-hover:text-white">
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
                        <path
                          d={f.icon}
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                    <h3 className="mt-5 font-medium">{f.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <DemoSection />

        {/* Connect */}
        <section id="conectar" className="scroll-mt-20 px-4 py-24 sm:px-6 sm:py-32">
          <div className="mx-auto max-w-6xl">
            <div className="grid gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-start">
              <div>
                <Reveal>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">
                    Conectar
                  </p>
                </Reveal>
                <RevealWords
                  text="Tres pasos y le hablas a tus datos."
                  accent={["tus", "datos."]}
                  className="mt-4 text-3xl font-semibold tracking-tight sm:text-5xl"
                />
                <Reveal delay={200}>
                  <p className="mt-5 max-w-md leading-relaxed text-muted">
                    Por ahora está en fase personal: solo pueden entrar cuentas creadas por el
                    administrador.
                  </p>
                </Reveal>
              </div>
              <div className="space-y-4">
                {STEPS.map((s, i) => (
                  <Reveal key={s.title} delay={i * 120}>
                    <div className="flex gap-5 rounded-2xl border border-line bg-surface/70 p-5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-strong font-mono text-sm font-medium text-white shadow-lg shadow-accent-deep/40">
                        {i + 1}
                      </div>
                      <div>
                        <h3 className="font-medium">{s.title}</h3>
                        <p className="mt-1 text-sm leading-relaxed text-muted">{s.text}</p>
                      </div>
                    </div>
                  </Reveal>
                ))}
                <Reveal delay={400}>
                  <CopyField label="URL del conector" value={`${origin}/api/mcp`} />
                </Reveal>
              </div>
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className="px-4 pb-28 sm:px-6">
          <Reveal>
            <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl border border-line-strong bg-gradient-to-br from-accent-deep/40 via-surface to-canvas px-6 py-16 text-center sm:px-12">
              <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
              <h2 className="relative text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                Entiende tu diabetes con menos planillas.
              </h2>
              <p className="relative mx-auto mt-4 max-w-xl text-muted">
                Analiza, explica y prepara preguntas para tu médico. Las decisiones de tratamiento
                las tomas con tu equipo de salud.
              </p>
              <div className="relative mt-8 flex flex-wrap justify-center gap-3">
                <Link href="#probar" className={`${btnPrimary} px-5 py-3`}>
                  Probar la demo
                </Link>
                <Link href="/terminos" className={`${btnGhost} px-5 py-3`}>
                  Términos y privacidad
                </Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
