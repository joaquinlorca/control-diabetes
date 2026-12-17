import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = {
  title: "Términos y privacidad · control-diabetes",
  description: "Términos de uso, privacidad y condiciones de la demo pública.",
};

const TOC = [
  { id: "terminos", label: "Términos de uso" },
  { id: "privacidad", label: "Privacidad" },
  { id: "demo", label: "Demo pública" },
  { id: "contacto", label: "Contacto" },
];

export default function Terms() {
  return (
    <>
      <SiteHeader />
      <div className="relative overflow-hidden">
        <div className="bg-grid pointer-events-none absolute inset-0 -z-10" />
        <div className="pointer-events-none absolute left-1/2 top-[-14rem] -z-10 h-[30rem] w-[50rem] -translate-x-1/2 rounded-full bg-accent-deep/25 blur-[130px]" />
        <main className="mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[14rem_1fr]">
          <aside className="lg:sticky lg:top-28 lg:self-start">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">Legal</p>
            <nav aria-label="Secciones" className="mt-4 flex flex-wrap gap-2 lg:flex-col lg:gap-1">
              {TOC.map((t) => (
                <a
                  key={t.id}
                  href={`#${t.id}`}
                  className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition hover:border-accent/40 hover:text-fg lg:border-transparent"
                >
                  {t.label}
                </a>
              ))}
            </nav>
          </aside>

          <article className="doc max-w-3xl animate-fade-up">
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
              Términos y privacidad
            </h1>
            <p>Última actualización: 16 de diciembre de 2026.</p>
            <p>
              control-diabetes es un proyecto independiente y de código abierto, en fase personal.
              No tiene relación con Medtronic, CareLink, Anthropic ni Google.
            </p>

            <h2 id="terminos" className="scroll-mt-28">
              Términos de uso
            </h2>
            <h3>Qué es</h3>
            <p>
              Un conector MCP que permite que Claude lea tus datos de CareLink (MiniMed 780G) y te
              los explique. Es <strong>solo lectura</strong>: nunca cambia la configuración de tu
              bomba ni escribe en CareLink.
            </p>
            <h3>Qué no es</h3>
            <ul>
              <li>
                <strong>No es consejo médico.</strong> No recomienda dosis de insulina, bolos,
                ratios, factores de sensibilidad, objetivos ni cambios de configuración. Las
                decisiones de tratamiento las tomas con tu equipo de salud.
              </li>
              <li>
                <strong>No es un sistema de alertas.</strong> Los datos pueden llegar con atraso.
                Para hipoglucemias, usa las alarmas de tu bomba y tu sensor.
              </li>
              <li>
                Las estimaciones de carbohidratos son informativas y nunca una sugerencia de bolo.
              </li>
            </ul>
            <h3>Uso y responsabilidad</h3>
            <ul>
              <li>
                Se entrega «tal cual», sin garantías de disponibilidad, exactitud ni continuidad.
                Revisa siempre la información con tu equipo médico.
              </li>
              <li>
                Las respuestas las escribe el modelo de IA que uses (por ejemplo, Claude), que puede
                equivocarse. Sus condiciones las fija su proveedor.
              </li>
              <li>En la fase actual, solo pueden entrar cuentas creadas por el administrador.</li>
            </ul>

            <h2 id="privacidad" className="scroll-mt-28">
              Privacidad
            </h2>
            <p>
              Tus datos de salud son datos sensibles según la Ley 21.719 de Chile. Solo se tratan
              con tu consentimiento explícito y versionado, que aceptas al conectar tu cuenta.
            </p>
            <h3>Qué datos se guardan</h3>
            <ul>
              <li>
                Lecturas de glucosa, insulina, comidas registradas y estado de la bomba y el sensor,
                con datos mínimos. El JSON crudo de CareLink no se guarda.
              </li>
              <li>
                Las lecturas y eventos crudos se conservan 1 año; los resúmenes diarios, mientras
                exista tu cuenta.
              </li>
              <li>
                Nunca se guarda tu contraseña de CareLink. Los tokens de acceso se guardan cifrados
                y la llave para descifrarlos vive fuera de la base de datos.
              </li>
            </ul>
            <h3>Quién los ve</h3>
            <ul>
              <li>
                Cada persona solo puede leer sus propios datos (reglas de acceso en la base de
                datos).
              </li>
              <li>
                Claude recibe solo resúmenes y series reducidas, sin tu nombre, correo ni usuario de
                CareLink.
              </li>
              <li>
                Los registros técnicos nunca incluyen tokens, valores de glucosa o insulina, correos
                ni nombres.
              </li>
              <li>
                Infraestructura: Supabase (base de datos, región São Paulo) y Vercel (servidor).
              </li>
            </ul>
            <h3>Tus derechos</h3>
            <ul>
              <li>
                Revocar el acceso de Claude cuando quieras en{" "}
                <Link href="/conexiones">Conexiones activas</Link>.
              </li>
              <li>
                Borrar tu cuenta y todos tus datos desde <Link href="/cuenta">Mi cuenta</Link>. Se
                borran de inmediato; las copias de seguridad cifradas se eliminan solas en un máximo
                de 28 días.
              </li>
            </ul>

            <h2 id="demo" className="scroll-mt-28">
              Demo pública
            </h2>
            <p>
              El chat de <Link href="/#probar">Pruébalo aquí</Link> muestra cómo funciona el
              conector con <strong>datos ficticios</strong> de una persona inventada con una MiniMed
              780G. Nunca se conecta a una cuenta real ni analiza tus datos.
            </p>
            <ul>
              <li>
                <strong>Solo para mayores de 18 años.</strong>
              </li>
              <li>
                <strong>No escribas datos personales ni de salud.</strong> Las preguntas las procesa
                Google Gemini en su nivel gratuito, que puede guardarlas, revisarlas con personas y
                usarlas para mejorar sus productos.
              </li>
              <li>
                No guardamos la conversación: vive solo en tu navegador y se borra al cerrar o
                reiniciar.
              </li>
              <li>
                Límite de 10 preguntas al día por conexión y un total diario para toda la demo. Para
                contarlas guardamos una huella cifrada de tu IP que cambia cada día; nunca la IP.
              </li>
              <li>
                Por las condiciones del nivel gratuito de Gemini, la demo no está disponible en la
                Unión Europea, el EEE, Suiza ni el Reino Unido.
              </li>
              <li>
                Las respuestas usan las mismas herramientas que el conector real, pero las escribe
                otro modelo. En Claude, la redacción puede ser distinta.
              </li>
            </ul>

            <h2 id="contacto" className="scroll-mt-28">
              Contacto
            </h2>
            <p>
              Para dudas generales, abre un issue en el repositorio público del proyecto en GitHub.
              Para tus datos, no publiques nada personal ahí: usa{" "}
              <Link href="/cuenta">Mi cuenta</Link> o escribe directamente al administrador que creó
              tu cuenta.
            </p>
          </article>
        </main>
      </div>
      <SiteFooter />
    </>
  );
}
