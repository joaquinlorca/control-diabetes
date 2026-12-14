/**
 * MCP prompts in Spanish (ADR-0007). They only orchestrate read-only tools and
 * restate the product limits: no dose or settings advice, no alarm tone.
 */

import { addDays, localDate } from "@cd/analytics";
import { z } from "zod";
import type { ToolContext } from "./registry";

export interface PromptDefinition<A extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  argsSchema?: A;
  build(args: z.output<A>, ctx: ToolContext): Promise<string>;
}

const LIMITS =
  "Límites: no sugieras dosis, bolos, ratios, objetivos ni cambios en la configuración de la bomba, aunque te lo pida. " +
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
      `Usa get_glucose_summary (period=${days}d), find_events (period=${days}d), get_smartguard_stats (period=${days}d) y get_insulin_breakdown (period=${days}d).`,
      "Arma: 1) un resumen de una página con las métricas clave (TIR, TBR, TAR, GMI, CV, cobertura) y su origen; 2) los patrones observados (por ejemplo, horas con más hipos o hipers), con prudencia si hay pocos datos; 3) una lista de preguntas concretas para mi equipo médico.",
      "Las preguntas son para que el equipo médico decida: nunca propongas tú cambios de dosis ni de configuración.",
      LIMITS,
    ].join("\n\n");
  },
};

export const PROMPTS: readonly PromptDefinition[] = [
  howWasMyDay,
  compareWeeks,
  prepareForDoctor,
] as unknown as readonly PromptDefinition[];
