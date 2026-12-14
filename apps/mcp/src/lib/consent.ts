/**
 * Versioned consent (CLAUDE.md principle 6, Ley 21.719). The version must exist
 * in public.consent_versions; record_consent() rejects unknown versions.
 */
export const CONSENT_VERSION = "2026-12-v1";

export const CONSENT_POINTS: readonly string[] = [
  "Autorizo el tratamiento de mis datos de salud de CareLink (glucosa, insulina, comidas registradas y estado de la bomba y el sensor) para análisis personal. Son datos sensibles según la Ley 21.719.",
  "El servicio es de solo lectura sobre la bomba y CareLink. Nunca cambia la configuración de la bomba ni escribe en CareLink.",
  "No recomienda dosis ni cambios de configuración. Analiza, explica y prepara preguntas para mi médico. Las estimaciones de carbohidratos son informativas y nunca una sugerencia de bolo.",
  "No es un sistema de alertas. Para hipoglucemias uso las alarmas de mi bomba.",
  "Mis datos se guardan con datos mínimos: las lecturas y eventos crudos se conservan 1 año; los resúmenes diarios, mientras exista mi cuenta. El JSON crudo de CareLink no se guarda.",
  "Puedo borrar mi cuenta y todos mis datos en cualquier momento desde /cuenta. Las copias de seguridad cifradas se eliminan solas en un máximo de 28 días.",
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
