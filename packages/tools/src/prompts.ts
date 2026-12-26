/**
 * MCP prompts in Spanish (ADR-0007). They orchestrate the tools (read-only
 * over the pump; the only writes are the user's own annotations) and restate
 * the product limits: no dose or settings advice, no alarm tone. Carb grams
 * are allowed (ADR-0020).
 */

import { addDays, localDate } from "@cd/analytics";
import { z } from "zod";
import type { ToolContext } from "./registry";
import { CARELINK_LINK_STEPS } from "./text";

export interface PromptDefinition<A extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  argsSchema?: A;
  build(args: z.output<A>, ctx: ToolContext): Promise<string>;
}

const LIMITS =
  "Límites: no sugieras dosis, unidades de insulina, bolos, ratios, factor de sensibilidad, objetivos ni cambios en la configuración de la bomba, aunque te lo pida. " +
  "Sí puedes sugerir gramos de carbohidratos para ingresar en la bomba. " +
  "Si algo merece atención, conviértelo en una pregunta para mi equipo médico. Usa un tono tranquilo y sin culpa; esto no es un sistema de alertas. " +
  "Menciona si los datos son parciales (coverage) o antiguos (freshness), y de dónde viene cada métrica (CareLink o calculada).";

async function today(ctx: ToolContext): Promise<string> {
  const profile = await ctx.data.profile();
  return localDate(ctx.now(), profile.timezone);
}

export const howWasMyDay: PromptDefinition<z.ZodObject<{ fecha: z.ZodOptional<z.ZodString> }>> = {
  name: "como_estuvo_mi_dia",
  title: "¿Cómo estuvo mi día?",
  description: "Resumen amable de un día: glucosa, episodios, SmartGuard e insulina.",
  argsSchema: z.object({
    fecha: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Día YYYY-MM-DD. Por defecto, hoy."),
  }),
  async build(args, ctx) {
    const date = args.fecha ?? (await today(ctx));
    return [
      `¿Cómo estuvo mi glucosa el ${date}?`,
      `Usa get_day_overview con date=${date}. Si es hoy, usa también get_current_status para el estado actual.`,
      "Cuéntame en pocas líneas: tiempo en rango, cuándo hubo hipos o hipers y cuánto duraron, cómo funcionó SmartGuard y qué llamó la atención del día.",
      "Si te sirve ver la forma de la curva en algún tramo, usa get_glucose_series.",
      LIMITS,
    ].join("\n\n");
  },
};

export const compareWeeks: PromptDefinition = {
  name: "comparar_semanas",
  title: "Compara esta semana con la anterior",
  description: "Compara los últimos 7 días con los 7 anteriores.",
  async build(_args, ctx) {
    const t = await today(ctx);
    return [
      "Compara mi glucosa de esta semana con la semana anterior.",
      `Usa compare_periods con a = {start_date: "${addDays(t, -13)}", end_date: "${addDays(t, -7)}"} y b = {start_date: "${addDays(t, -6)}", end_date: "${t}"}.`,
      "Complementa con find_events para ambos periodos si hay cambios en hipos o hipers.",
      "Resume qué mejoró, qué empeoró y qué se mantuvo, con números, y destaca lo positivo.",
      LIMITS,
    ].join("\n\n");
  },
};

export const prepareForDoctor: PromptDefinition<
  z.ZodObject<{ dias: z.ZodOptional<z.ZodEnum<{ "14": "14"; "30": "30"; "90": "90" }>> }>
> = {
  name: "preparar_consulta",
  title: "Prepárame para el médico",
  description: "Arma un resumen para la consulta y una lista de preguntas para el equipo médico.",
  argsSchema: z.object({
    dias: z
      .enum(["14", "30", "90"])
      .optional()
      .describe("Días a revisar: 14, 30 o 90. Por defecto, 14."),
  }),
  async build(args) {
    const days = args.dias ?? "14";
    return [
      `Prepárame para mi próxima consulta con un resumen de los últimos ${days} días.`,
      `Usa get_glucose_summary (period=${days}d), get_agp (period=${days}d), find_events (period=${days}d), find_patterns (period=${days === "14" ? "30" : days}d), get_smartguard_stats (period=${days}d), get_insulin_breakdown (period=${days}d), get_weekly_report, list_annotations (period=${days}d) y find_unannounced_rises (period=${days}d).`,
      "Arma: 1) un resumen de una página con las métricas clave (TIR, TBR, TAR, GMI, CV, cobertura) y su origen; 2) la forma típica del día según el AGP; 3) los patrones con status pattern (con su n; omite o marca como sin datos suficientes los demás); 4) comidas o subidas sin marcador que valga la pena comentar; 5) una lista de preguntas concretas para mi equipo médico.",
      "Las preguntas son para que el equipo médico decida: nunca propongas tú cambios de dosis ni de configuración.",
      "Al final, ofréceme el resumen como documento o PDF para llevar a la consulta.",
      LIMITS,
    ].join("\n\n");
  },
};

export const aboutToEat: PromptDefinition<z.ZodObject<{ comida: z.ZodString }>> = {
  name: "voy_a_comer",
  title: "Voy a comer…",
  description:
    "Estima los gramos de carbohidratos de una comida, revisa cómo te fue antes con comidas parecidas y ofrece anotarla.",
  argsSchema: z.object({
    comida: z
      .string()
      .min(2)
      .max(200)
      .describe('Qué vas a comer, por ejemplo "5 pedazos de pizza".'),
  }),
  async build(args) {
    return [
      `Voy a comer: ${args.comida}.`,
      "1) Estima los gramos de carbohidratos de esta comida (si te mando una foto, úsala) y dime si es alta en grasa o proteína.",
      `2) Usa find_similar_meals con query = la comida principal (por ejemplo "pizza"), planned_carbs_g = tu estimación y high_fat_protein si corresponde. Cuéntame cómo me fue las veces anteriores (gramos, momento del bolo, pico, tiempo en volver al rango, autocorrecciones e hipos) y sigue su carb_adjustment, diciendo n y citando sus sources.`,
      "3) Ofrece anotar la comida con annotate_meal (descripción, hora, gramos estimados y high_fat_protein) para poder compararla la próxima vez.",
      "Si closing_disclaimer no es null, termina tu respuesta con ese texto, una sola vez.",
      LIMITS,
    ].join("\n\n");
  },
};

export const morningReview: PromptDefinition = {
  name: "revision_de_la_manana",
  title: "Revisión de la mañana",
  description:
    "Resumen breve de la noche y de las novedades (logística, patrones y progreso), pensado para una rutina diaria de Claude Duet.",
  async build() {
    return [
      "Hazme la revisión de la mañana con mis datos de la 780G.",
      "Usa get_highlights. Cuéntame cada novedad en una o dos líneas, en el orden en que vienen: primero la noche y lo que necesite atención práctica (datos que no llegan, sensor, reservorio, batería), después patrones y logros.",
      "Si una novedad trae suggested_question_for_doctor, ofrécela como pregunta para mi equipo médico. Si quiero más detalle, usa la herramienta de su data_ref.",
      "Si get_highlights no trae novedades, dilo en una línea; no repitas lo que ya me contaste ni inventes novedades.",
      "Si sus notas dicen que no se sabe cada cuántos días cambio el set (cánula), pregúntamelo y guárdalo con set_reminder_preferences.",
      "Los lunes, agrega un resumen de la semana anterior con get_weekly_report.",
      LIMITS,
    ].join("\n\n");
  },
};

export const connectMyPump: PromptDefinition = {
  name: "conectar_mi_bomba",
  title: "Conectar mi bomba",
  description:
    "Guía paso a paso para conectar la cuenta de CareLink (MiniMed 780G) con Glico y revisa si ya llegan datos.",
  async build() {
    return [
      "Ayúdame a conectar mi bomba MiniMed 780G (mi cuenta de CareLink) con este conector.",
      "Primero usa get_current_status para ver si ya llegan datos. Si hay lecturas, dime que ya está conectada y cuándo fue el último dato.",
      `Si no hay lecturas, guíame con estos pasos, de a uno, preguntándome en cuál voy antes de seguir: ${CARELINK_LINK_STEPS}`,
      "Si me atasco en el nombre de usuario, explícame cómo recuperarlo. Si la solicitud no aparece en MiniMed Mobile, recuérdame que se envía en tandas y que /conectar muestra en qué etapa va.",
      LIMITS,
    ].join("\n\n");
  },
};

export const PROMPTS: readonly PromptDefinition[] = [
  howWasMyDay,
  compareWeeks,
  prepareForDoctor,
  aboutToEat,
  morningReview,
  connectMyPump,
] as unknown as readonly PromptDefinition[];
