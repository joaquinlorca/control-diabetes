/**
 * Versioned consent (CLAUDE.md principle 6, Ley 21.719). The version must exist
 * in public.consent_versions; record_consent() rejects unknown versions.
 */
export const CONSENT_VERSION = "2026-12-v2";

// TODO(owner): replace before opening sign-up
export const CONTACT_EMAIL = "TODO-contacto@ejemplo.cl";

export const CONSENT_POINTS: readonly string[] = [
  "Autorizo el tratamiento de mis datos de salud de CareLink (glucosa, insulina, comidas registradas y estado de la bomba y el sensor) para análisis personal. Son datos sensibles según la Ley 21.719.",
  "El servicio es de solo lectura sobre la bomba y CareLink. Nunca cambia la configuración de la bomba ni escribe en CareLink.",
  "No recomienda dosis ni cambios de configuración. Analiza, explica y prepara preguntas para mi médico. Las estimaciones de carbohidratos son informativas y nunca una sugerencia de bolo.",
  "No es un sistema de alertas. Para hipoglucemias uso las alarmas de mi bomba.",
  "Mis datos se guardan con datos mínimos: las lecturas y eventos crudos se conservan 1 año; los resúmenes diarios, mientras exista mi cuenta. El JSON crudo de CareLink no se guarda.",
  "Puedo borrar mi cuenta y todos mis datos en cualquier momento desde /cuenta. Las copias de seguridad cifradas se eliminan solas en un máximo de 28 días.",
  `Responsable del tratamiento: el administrador de Glico, una persona natural que opera el proyecto. Para ejercer tus derechos o resolver dudas, escribe a ${CONTACT_EMAIL}.`,
  "Finalidad: solo mostrarte y explicarte tus propios datos de CareLink a través del asistente de IA que tú conectes. No se usan para publicidad, no se venden y no se comparten con terceros para otros fines.",
  "Base de licitud: tu consentimiento expreso para tratar datos de salud, que son datos sensibles. Puedes retirarlo cuando quieras borrando tu cuenta.",
  "Encargados y transferencias internacionales: tus datos se guardan en Supabase, con servidores en São Paulo (Brasil), y el sitio corre en Vercel (EE.UU.). Los correos de acceso los envía un proveedor de correo (actualmente Google, EE.UU.) y no incluyen datos de salud. Además, lo que le pidas al asistente que conectes (por ejemplo Claude, de Anthropic, EE.UU.) viaja a ese asistente y queda sujeto a los términos de su proveedor.",
  `Tus derechos: acceso, rectificación, supresión, oposición, portabilidad y bloqueo de tus datos. Para ejercerlos, escribe a ${CONTACT_EMAIL}; la supresión también puedes hacerla tú desde /cuenta. Por ahora el acceso y la portabilidad se atienden de forma manual por correo.`,
  "Glico es un proyecto experimental y no comercial, que se entrega tal cual y sin garantías de disponibilidad ni exactitud. No tiene relación con Medtronic ni con CareLink.",
];

interface ConsentReader {
  from(table: "consent_records"): {
    select(columns: "version"): {
      order(
        column: "accepted_at",
        opts: { ascending: boolean },
      ): {
        limit(n: number): PromiseLike<{ data: { version: string }[] | null }>;
      };
    };
  };
}

/** Whether the signed-in user accepted the current consent version (RLS: own rows only). */
export async function hasCurrentConsent(supabase: ConsentReader): Promise<boolean> {
  const { data } = await supabase
    .from("consent_records")
    .select("version")
    .order("accepted_at", { ascending: false })
    .limit(1);
  return data?.[0]?.version === CONSENT_VERSION;
}
