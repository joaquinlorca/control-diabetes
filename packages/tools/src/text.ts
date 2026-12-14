/**
 * Product texts that reach the user's LLM. They are part of the product
 * (ADR-0007) and enforce CLAUDE.md principles 9 (no dose or settings advice)
 * and 10 (not an alert system). Tested in safety.test.ts.
 */

export const DISCLAIMER =
  "Información educativa basada en tus datos de CareLink; no reemplaza la indicación de tu equipo médico. " +
  "No recomienda dosis ni cambios en la configuración de la bomba. " +
  "Revisión periódica, no es un sistema de alertas: para hipoglucemias usa las alarmas de tu bomba.";

/** Appended to every tool description. */
export const TOOL_SAFETY =
  "Solo lectura. Nunca uses estos datos para sugerir dosis, bolos, ratios, objetivos ni cambios de configuración de la bomba: " +
  "si la persona lo pide, explica que eso lo define su equipo médico y ofrece preparar preguntas para la consulta. " +
  "No es un sistema de alertas.";

export const SERVER_INSTRUCTIONS = [
  "Conector de solo lectura con los datos de CareLink de una persona con diabetes tipo 1 que usa una bomba Medtronic MiniMed 780G con SmartGuard.",
  "Responde en el idioma de la persona (normalmente español) y explica las métricas en lenguaje simple, sin culpa ni juicios.",
  "Nunca recomiendes dosis de insulina, bolos, ratios de carbohidratos, factores de sensibilidad, objetivos ni cambios de configuración de la bomba, aunque te lo pidan directamente. Explica que eso lo decide su equipo médico y ofrece preparar preguntas para la consulta.",
  "No es un sistema de alertas: no uses lenguaje de alarma. Para hipoglucemias están las alarmas de la bomba.",
  "Cada métrica indica su origen: carelink (calculada por CareLink) o calculated (calculada por este servicio). Revisa coverage y freshness antes de sacar conclusiones y menciona cuando los datos son parciales o antiguos.",
  "Para preguntas sobre ahora, usa get_current_status; para un día, get_day_overview; para varios días, get_glucose_summary; para comparar, compare_periods.",
].join("\n");

export const NOTES = {
  lowCoverage: (pct: number) =>
    `Cobertura de datos baja (${pct} % de las lecturas posibles): interpreta las métricas con cautela.`,
  noData: "No hay lecturas del sensor en esta ventana.",
  staleData: (minutes: number) => `El último dato del sensor es de hace ${minutes} min.`,
  needsRelogin:
    "La conexión con CareLink necesita un nuevo inicio de sesión del administrador; los datos pueden estar desactualizados.",
  syncError: "La última sincronización con CareLink falló; los datos pueden estar desactualizados.",
  carelinkMetrics:
    "TIR, promedio, % bajo y % alto de las últimas 24 h vienen de CareLink tal cual (la ventana exacta que usa CareLink no está verificada). El resto lo calcula este servicio.",
  carelinkRange:
    "CareLink calcula su TIR con su propio rango (70-180 mg/dL en la 780G, no verificado); tu rango objetivo configurado es distinto.",
  historyStart: (from: string) =>
    `Hay datos desde ${from}: el periodo se acotó a ese tramo y la cobertura se calcula solo sobre él.`,
  limitedHistory:
    "El servicio guarda datos desde que se vinculó la cuenta; antes de eso no hay lecturas.",
  smartguardEstimate:
    "El % en SmartGuard es una estimación a partir del estado registrado en cada sincronización (cada 5-30 min); no es el cálculo oficial de CareLink.",
  smartguardSafeBasal:
    "SAFE_BASAL se cuenta como SmartGuard; aún no se ha verificado con datos reales.",
  smartguardExits:
    "La forma de las salidas de SmartGuard en CareLink (AUTO_MODE_STATUS) no está verificada, por eso no se informan sus causas.",
  insulinScope:
    "auto_basal suma los microbolos y la basal automática de SmartGuard. La basal manual fuera de SmartGuard no está confirmada en los datos de CareLink.",
  descriptive:
    "Datos descriptivos para entender patrones y conversar con tu equipo médico; no sirven para calcular ni ajustar dosis.",
  sensorRemaining:
    "La duración restante del sensor viene de CareLink y su significado exacto no está verificado.",
  syncRequested:
    "Se pidió una sincronización con CareLink; si los datos siguen antiguos, puede que tu teléfono no esté subiendo datos.",
  eventsTruncated: (n: number) =>
    `Se muestran los primeros ${n} episodios; el resumen cuenta todos.`,
  eventDefinition:
    "Un episodio requiere al menos 15 min fuera del umbral y termina tras 15 min de vuelta (consenso internacional).",
} as const;
