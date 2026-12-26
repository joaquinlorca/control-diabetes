/**
 * Product texts that reach the user's LLM. They are part of the product
 * (ADR-0007) and enforce CLAUDE.md principles 9 (no insulin units, ratios or
 * settings advice; carb grams are allowed, ADR-0020) and 10 (not an alert
 * system). Tested in safety.test.ts.
 */

import type { AdjustmentReason } from "@cd/analytics";

export const DISCLAIMER =
  "Información educativa basada en tus datos de CareLink; no reemplaza la indicación de tu equipo médico. " +
  "No recomienda dosis de insulina ni cambios en la configuración de la bomba. " +
  "Revisión periódica, no es un sistema de alertas: para hipoglucemias usa las alarmas de tu bomba.";

/** Appended to every tool description. */
export const TOOL_SAFETY =
  "Solo lectura sobre la bomba y CareLink; las únicas escrituras son anotaciones y preferencias de recordatorio propias de la persona. " +
  "Nunca uses estos datos para sugerir dosis ni unidades de insulina, ratios, factor de sensibilidad, objetivos ni cambios de configuración de la bomba: " +
  "si la persona lo pide, explica que eso lo define su equipo médico y ofrece preparar preguntas para la consulta. " +
  "Sí puedes sugerir gramos de carbohidratos para ingresar en la bomba. No es un sistema de alertas.";

/**
 * How a person links their CareLink account (ADR-0025). Shared by the
 * not-linked note and the conectar_mi_bomba prompt. Never includes the
 * person's CareLink username: they type it on /conectar, not in the chat.
 */
export const CARELINK_LINK_STEPS = [
  "1) En la página del conector, en /conectar (con la misma cuenta con la que autorizó a Claude), escribe su nombre de usuario de CareLink. Es el nombre de usuario, no el correo: si entra a CareLink con el correo y no lo conoce, puede recuperarlo con «¿Ha olvidado su nombre de usuario?» en la pantalla de inicio de sesión de CareLink.",
  "2) Glico le envía una solicitud de seguimiento desde una cuenta de cuidador llamada «Glico» seguida de un número (por ejemplo, «Glico 01»). Las solicitudes se envían en tandas, normalmente en menos de 24 h; mientras tanto /conectar muestra que está en cola y después que la solicitud fue enviada.",
  "3) Aprueba esa solicitud en la app MiniMed Mobile; /conectar muestra cómo hacerlo.",
  "4) Glico detecta la aprobación solo y empieza a sincronizar en unos minutos. No hay que hacer nada más.",
  "La solicitud vence a los 14 días: si vence, puede volver a pedirla en /conectar. No le pidas que escriba su nombre de usuario en el chat: va solo en /conectar.",
].join(" ");

export const SERVER_INSTRUCTIONS = [
  "Conector con los datos de CareLink de una persona con diabetes tipo 1 que usa una bomba Medtronic MiniMed 780G con SmartGuard. Es de solo lectura sobre la bomba y CareLink; lo único que escribe son anotaciones propias de la persona (comidas y etiquetas de contexto) y sus preferencias de recordatorio (cada cuántos días cambia el set).",
  "Responde en el idioma de la persona (normalmente español) y explica las métricas en lenguaje simple, sin culpa ni juicios.",
  "Nunca recomiendes dosis ni unidades de insulina, ratios de carbohidratos, factores de sensibilidad, objetivos ni cambios de configuración de la bomba, aunque te lo pidan directamente. Explica que eso lo decide su equipo médico y ofrece preparar preguntas para la consulta.",
  "Sí puedes sugerir cuántos gramos de carbohidratos ingresar en la bomba a partir de la descripción o la foto de una comida. Esa sugerencia simple de gramos no lleva descargo.",
  "Para ajustar los gramos respecto a lo habitual o a una vez anterior (por ejemplo, la última pizza terminó en hiper tardía), usa find_similar_meals y sigue su carb_adjustment: son reglas deterministas basadas en fuentes publicadas. Di cuántas veces se observó (n; si n = 1, dilo), cita sus sources y nunca subas gramos si hubo hipoglucemia. Si closing_disclaimer no es null, termina tu respuesta con ese texto, al final y una sola vez; nunca al inicio.",
  "Las comidas altas en grasa o proteína (pizza, frituras, asado...) se analizan en una ventana de 6 h, no de 3 h. Cuando la persona cuente qué comió, ofrece anotarlo con annotate_meal (con high_fat_protein si corresponde); si la hora no es clara, pregúntala.",
  "El momento del bolo y las autocorrecciones son datos para entender lo que pasó: si algo merece atención, conviértelo en una pregunta para el equipo médico.",
  "No es un sistema de alertas: no uses lenguaje de alarma. Para hipoglucemias están las alarmas de la bomba.",
  "Cada métrica indica su origen: carelink (calculada por CareLink) o calculated (calculada por este servicio). Revisa coverage y freshness antes de sacar conclusiones y menciona cuando los datos son parciales o antiguos. Los patrones necesitan n >= 5: con menos, di que no hay datos suficientes.",
  "Para revisiones periódicas, rutinas o el resumen de la mañana (por ejemplo, desde Claude Duet), usa get_highlights: devuelve solo lo nuevo y cada novedad una sola vez. Si viene vacío, no inventes novedades.",
  "Para recordar el cambio de set (cánula), el servicio necesita saber cada cuántos días lo cambia la persona: si una nota lo pide, pregúntaselo y guárdalo con set_reminder_preferences. No lo supongas.",
  "Si una nota dice que todavía no hay lecturas porque la cuenta de CareLink no está conectada, ayuda a la persona a conectar su bomba con los pasos de esa nota, de a uno y preguntando en cuál va. No le pidas su nombre de usuario de CareLink en el chat.",
  "Para preguntas sobre ahora, usa get_current_status; para un día, get_day_overview; para varios días, get_glucose_summary o get_weekly_report; para comparar, compare_periods; para la forma típica del día, get_agp; para tendencias, find_patterns.",
].join("\n");

export const NOTES = {
  lowCoverage: (pct: number) =>
    `Cobertura de datos baja (${pct} % de las lecturas posibles): interpreta las métricas con cautela.`,
  noData: "No hay lecturas del sensor en esta ventana.",
  notLinked:
    "Todavía no hay lecturas: la cuenta de CareLink aún no está conectada o la primera sincronización todavía no termina (puede tardar unos minutos). " +
    "Si la persona aún no conecta su bomba, guíala con estos pasos, de a uno: " +
    CARELINK_LINK_STEPS,
  carelinkDisconnected:
    "La persona desconectó su cuenta de CareLink desde Mi cuenta: no llegan datos nuevos y lo que se muestra es lo guardado hasta entonces. " +
    "Si quiere volver a conectarla, guíala con estos pasos, de a uno: " +
    CARELINK_LINK_STEPS,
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
  annotationOnly:
    "Anotación propia guardada en este servicio; nada se escribe en la bomba ni en CareLink.",
  markerPending:
    "Aún no aparece un marcador de comida de la bomba cerca de esa hora (puede faltar sincronizar); get_meal_response lo asociará después.",
  approximateTime:
    "La hora de la anotación es aproximada; el momento del bolo se mide contra ella.",
  fattyWindow:
    "Comida alta en grasa o proteína: se analiza una ventana de 6 h porque su efecto puede ser tardío.",
  carbGrams:
    "Los gramos son de carbohidratos para ingresar en la bomba; las unidades de insulina las calcula la bomba con la configuración que definió tu equipo médico.",
  windowIncomplete: "La ventana posprandial todavía no termina: el resultado es parcial.",
  noSimilarMeals:
    "No hay comidas anotadas parecidas: los gramos se estiman solo a partir de la descripción o la foto. Anotar la comida de hoy (annotate_meal) permite compararla la próxima vez.",
  noMealFound:
    "No se encontró una comida anotada ni un marcador de comida de la bomba cerca de esa hora.",
  agpUnverified:
    "AGP con percentiles 5, 25, 50, 75 y 95 por hora del día (consenso internacional). Aún no se ha comparado con el AGP de CareLink.",
  agpFewDays: (days: number) =>
    `Hay ${days} días con datos; el consenso recomienda al menos 14 días para un AGP representativo.`,
  patternsPrudent:
    "Son asociaciones en tus datos, no causas. Cada patrón necesita al menos 5 observaciones; úsalos para conversar con tu equipo médico.",
  inferredChanges:
    "Los cambios de sensor y de reservorio se infieren de los datos de la bomba (saltos en la vida del sensor y en el reservorio); no está verificado con CareLink.",
  risesCauses:
    "Una subida sin marcador puede ser una comida no registrada, el tratamiento de una hipo, estrés, enfermedad, un problema con el set o ruido del sensor.",
  preferenceOnly:
    "Preferencia guardada solo en este servicio para los recordatorios; nada se escribe en la bomba ni en CareLink.",
  setChangeInferred:
    "El cambio de set se infiere del último cambio de reservorio (la bomba no informa el cambio de set); si se cambian por separado, el recordatorio puede no calzar.",
  setChangeNotFound:
    "No se encontró un cambio de reservorio en los últimos 8 días, así que no se puede calcular el próximo cambio de set: pregúntale a la persona cuándo lo cambió.",
  setDaysUnknown:
    "No se sabe cada cuántos días la persona cambia el set de infusión (cánula): pregúntaselo y guárdalo con set_reminder_preferences para poder recordarle el próximo cambio.",
  highlightsNothingNew:
    "No hay novedades nuevas desde la última revisión: puedes decirlo en una línea o no mencionar nada.",
  highlightsMore: (n: number) =>
    `Hay ${n} novedades más que quedan para la próxima revisión (máximo 5 por vez).`,
  highlightsNotRecorded:
    "No se pudo registrar qué novedades se entregaron; podrían repetirse en la próxima revisión.",
  risesTruncated: (n: number) =>
    `Se muestran las primeras ${n} subidas; total_rises las cuenta todas.`,
} as const;

/**
 * Published sources behind the carb-adjustment rules (ADR-0020). Short
 * citations the LLM can quote.
 */
export const CARB_SOURCES: readonly string[] = [
  "ISPAD Clinical Practice Consensus Guidelines 2022: manejo nutricional (Annan et al., Pediatric Diabetes 2022;23:1297-1321): las comidas altas en grasa pueden requerir hasta 30-35 % más cobertura",
  "Bell et al., Diabetes Care 2015;38:1008-1015: la grasa y la proteína causan hiperglucemia tardía y requieren más cobertura que comidas con los mismos carbohidratos",
  "Smart et al., Diabetes Care 2013: la grasa y la proteína aumentan la glucosa posprandial de forma aditiva",
];

/** Closing disclaimer, only for carb adjustments vs. usual / last time (ADR-0020). */
export const CLOSING_DISCLAIMER =
  "Estas son sugerencias y estimaciones basadas en las guías ISPAD 2022 y estudios sobre comidas altas en grasa y proteína; para guiarte de forma definitiva, consulta a tu médico tratante.";

export const ADJUSTMENT_REASON_TEXT: Record<AdjustmentReason, string> = {
  no_similar_meals:
    "No hay comidas anotadas parecidas: sugiere gramos solo a partir de la descripción o la foto.",
  no_usable_data:
    "Hay comidas parecidas, pero sin datos de sensor suficientes en la ventana para compararlas.",
  hypo_after_similar_meal:
    "Después de una comida parecida hubo hipoglucemia: no subas los gramos; conversa ese episodio con tu equipo médico.",
  previous_above_estimate:
    "La última vez se ingresaron más gramos que la estimación de hoy: vuelve a la estimación de hoy, sin gramos extra.",
  late_high_after_fatty_meal:
    "Comida alta en grasa o proteína con hiper tardía (desde las 3 h): las guías describen que estas comidas pueden necesitar más cobertura, por eso se sugieren algunos gramos más dentro del rango publicado.",
  high_throughout_not_fatty:
    "La glucosa estuvo alta la mayor parte de la ventana en una comida no grasa: revisa el conteo de carbohidratos de la comida (porción, ingredientes) en vez de sumar un porcentaje.",
  went_well:
    "Las veces anteriores la glucosa quedó mayormente en rango: puedes repetir los mismos gramos.",
  early_peak:
    "Hubo un pico temprano que volvió al rango: los gramos parecen adecuados; el momento del bolo es una buena pregunta para tu equipo médico.",
  mixed_results: "Los resultados anteriores fueron mixtos: no hay base para cambiar los gramos.",
  already_at_upper_bound:
    "La última vez ya se ingresaron gramos en el límite superior del rango publicado respecto a la estimación de hoy: no conviene subir más; coméntalo con tu equipo médico.",
  single_observation: "Se basa en una sola vez (n = 1): tómalo como una primera aproximación.",
  no_base_grams:
    "No hay gramos de referencia (ni de la última vez ni una estimación de hoy): primero estima los gramos de la comida.",
};
