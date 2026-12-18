/**
 * Contracts of the MCP tools (ADR-0007): inputs and outputs, validated with
 * zod. Outputs carry aggregated data only: no names, emails, CareLink
 * usernames or internal IDs (CLAUDE.md principle 7). Timestamps are ISO 8601
 * with the profile's local offset.
 */

import { z } from "zod";
import { MetricSource } from "./base";

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("Fecha local YYYY-MM-DD, en la zona horaria del usuario.");

const LocalDateTime = z.string().describe("Fecha y hora ISO 8601 con el offset local del usuario.");

export const PERIODS = ["24h", "today", "yesterday", "7d", "14d", "30d", "90d"] as const;
export const MAX_PERIOD_DAYS = 90;

export const PeriodInput = z
  .object({
    period: z
      .enum(PERIODS)
      .optional()
      .describe(
        "Ventana relativa a ahora: 24h, today (hoy hasta ahora), yesterday (ayer completo), 7d, 14d, 30d o 90d (días móviles). Se ignora si se da start_date.",
      ),
    start_date: LocalDate.optional().describe(
      "Primer día local (incluido). Úsalo para fechas concretas, por ejemplo 2026-12-01.",
    ),
    end_date: LocalDate.optional().describe(
      "Último día local (incluido). Si falta, es igual a start_date. Máximo 90 días en total.",
    ),
  })
  .strict();
export type PeriodInput = z.infer<typeof PeriodInput>;

export const Period = z.object({
  label: z.string(),
  start: LocalDateTime,
  end: LocalDateTime,
  days: z.number(),
  requested_start: LocalDateTime.optional().describe(
    "Solo si el periodo pedido empezaba antes de que existieran datos: inicio pedido. start es entonces el inicio de la historia guardada, y las métricas y la cobertura se calculan desde ahí.",
  ),
});

export const Metric = z.object({
  value: z.number().nullable(),
  source: MetricSource,
});
export type Metric = z.infer<typeof Metric>;

export const GlucoseMetrics = z.object({
  tir_pct: Metric.describe("% del tiempo en el rango objetivo (incluye los límites)."),
  tbr_pct: Metric.describe("% del tiempo bajo el límite inferior del rango."),
  tbr_severe_pct: Metric.describe("% del tiempo bajo 54 mg/dL."),
  tar_pct: Metric.describe("% del tiempo sobre el límite superior del rango."),
  tar_severe_pct: Metric.describe("% del tiempo sobre 250 mg/dL."),
  mean_mg_dl: Metric,
  sd_mg_dl: Metric,
  cv_pct: Metric.describe("Coeficiente de variación."),
  gmi_pct: Metric.describe(
    "Glucose Management Indicator (estimación de HbA1c a partir del sensor).",
  ),
});

export const Coverage = z.object({
  readings: z.number().int(),
  expected_readings: z.number().int(),
  coverage_pct: z.number(),
  sufficient_data: z.boolean().describe("true si hay al menos 70 % de las lecturas posibles."),
});

export const TargetRange = z.object({ low: z.number().int(), high: z.number().int() });

export const Freshness = z.object({
  last_reading_at: LocalDateTime.nullable(),
  minutes_since_last_reading: z.number().int().nullable(),
  last_sync_at: LocalDateTime.nullable(),
  sync_status: z.enum(["pending", "ok", "error", "needs_relogin", "revoked", "paused", "unknown"]),
});

export const EventSummary = z.object({
  count: z.number().int(),
  total_minutes: z.number().int(),
  severe_count: z.number().int(),
  longest_min: z.number().int().nullable(),
});

export const GlucoseEvent = z.object({
  type: z.enum(["hypo", "hyper"]),
  start: LocalDateTime,
  end: LocalDateTime,
  duration_min: z.number().int(),
  extreme_mg_dl: z.number().int().describe("Mínimo (hipo) o máximo (hiper) del episodio."),
  reached_severe_level: z.boolean().describe("Hipo: bajó de 54. Hiper: superó 250."),
  open_ended: z.boolean().describe("Seguía en curso al final de los datos disponibles."),
});

const InsulinKindStats = z.object({
  units: z.number(),
  count: z.number().int(),
  pct_of_total: z.number().nullable(),
  units_per_day: z.number(),
});

export const InsulinBreakdown = z.object({
  total_units: z.number(),
  total_units_per_day: z.number(),
  days: z.number(),
  by_kind: z.object({
    auto_basal: InsulinKindStats.describe("Microbolos y basal automática de SmartGuard."),
    auto_correction: InsulinKindStats.describe("Autocorrecciones de SmartGuard."),
    manual_bolus: InsulinKindStats.describe("Bolos ingresados por la persona."),
  }),
});

export const SmartGuardStats = z.object({
  smartguard_pct: z
    .number()
    .nullable()
    .describe("% del tiempo observado en SmartGuard (estimado)."),
  observed_pct: z.number().describe("% de la ventana con muestras de estado."),
  states: z.array(z.object({ state: z.string(), pct_of_observed: z.number() })),
  low_glucose_suspend_count: z.number().int(),
  auto_mode_status_events: z.number().int(),
  auto_corrections: z.number().int(),
  calibrations: z.number().int(),
});

/** Every output closes with these two fields (CLAUDE.md principles 9 and 10). */
const Closing = {
  notes: z.array(z.string()),
  disclaimer: z.string(),
};

// ---------------------------------------------------------------------------
// Tool outputs
// ---------------------------------------------------------------------------

export const CurrentStatusOutput = z.object({
  timezone: z.string(),
  now: LocalDateTime,
  glucose: z.object({
    mg_dl: z.number().int().nullable(),
    at: LocalDateTime.nullable(),
    minutes_ago: z.number().int().nullable(),
    trend: z.string().nullable(),
  }),
  active_insulin_units: z.number().nullable(),
  smartguard: z.object({
    shield_state: z.string().nullable(),
    in_smartguard: z.boolean().nullable(),
    readiness_state: z.string().nullable(),
  }),
  sensor: z.object({
    state: z.string().nullable(),
    remaining_hours: z.number().nullable(),
  }),
  pump: z.object({
    reservoir_units: z.number().nullable(),
    reservoir_pct: z.number().nullable(),
    battery_pct: z.number().nullable(),
    suspended: z.boolean().nullable(),
    comm_ok: z.boolean().nullable(),
  }),
  uploader: z
    .object({
      battery_pct: z.number().nullable(),
      in_range: z.boolean().nullable(),
    })
    .describe("Teléfono con MiniMed Mobile que sube los datos a CareLink."),
  infusion_set: z
    .object({
      interval_days: z.number().int().nullable(),
      last_change_at: LocalDateTime.nullable(),
      next_change_at: LocalDateTime.nullable(),
    })
    .describe(
      "Cambio de set (cánula). last_change_at se infiere del último cambio de reservorio de los últimos 8 días; next_change_at = last_change_at + interval_days. Null si no se sabe el intervalo o no se encontró el cambio.",
    ),
  freshness: Freshness.extend({
    sync_requested: z.boolean(),
    refreshed: z.boolean(),
  }),
  ...Closing,
});

export const GlucoseSummaryOutput = z.object({
  timezone: z.string(),
  period: Period,
  target_range: TargetRange,
  metrics: GlucoseMetrics,
  coverage: Coverage,
  hypo_events: EventSummary,
  hyper_events: EventSummary,
  freshness: Freshness,
  ...Closing,
});

export const DayOverviewOutput = z.object({
  timezone: z.string(),
  date: LocalDate,
  period: Period,
  target_range: TargetRange,
  metrics: GlucoseMetrics,
  coverage: Coverage,
  events: z.array(GlucoseEvent),
  insulin: InsulinBreakdown,
  carbs: z.object({ entries: z.number().int(), total_g: z.number().int() }),
  smartguard: SmartGuardStats,
  freshness: Freshness,
  ...Closing,
});

export const GlucoseSeriesOutput = z.object({
  timezone: z.string(),
  period: Period,
  bucket_minutes: z.number().nullable().describe("null si son lecturas individuales cada 5 min."),
  source_readings: z.number().int(),
  points: z.array(
    z.object({
      t: LocalDateTime,
      mg_dl: z.number().int(),
      min_mg_dl: z.number().int().optional(),
      max_mg_dl: z.number().int().optional(),
    }),
  ),
  ...Closing,
});

export const FindEventsOutput = z.object({
  timezone: z.string(),
  period: Period,
  thresholds: z.object({ hypo_mg_dl: z.number().int(), hyper_mg_dl: z.number().int() }),
  events: z.array(GlucoseEvent),
  summary: z.object({ hypo: EventSummary, hyper: EventSummary }),
  truncated: z.boolean(),
  ...Closing,
});

const PeriodMetrics = z.object({ period: Period, metrics: GlucoseMetrics, coverage: Coverage });
const Change = z.object({
  a: z.number().nullable(),
  b: z.number().nullable(),
  delta: z.number().nullable(),
});

export const ComparePeriodsOutput = z.object({
  timezone: z.string(),
  target_range: TargetRange,
  a: PeriodMetrics,
  b: PeriodMetrics,
  changes: z.object({
    tir_pct: Change,
    tbr_pct: Change,
    tbr_severe_pct: Change,
    tar_pct: Change,
    tar_severe_pct: Change,
    mean_mg_dl: Change,
    gmi_pct: Change,
    cv_pct: Change,
    coverage_pct: Change,
  }),
  ...Closing,
});

export const SmartGuardStatsOutput = z.object({
  timezone: z.string(),
  period: Period,
  stats: SmartGuardStats,
  ...Closing,
});

export const InsulinBreakdownOutput = z.object({
  timezone: z.string(),
  period: Period,
  insulin: InsulinBreakdown,
  ...Closing,
});

// ---------------------------------------------------------------------------
// Tool inputs
// ---------------------------------------------------------------------------

export const NoInput = z.object({}).strict();

export const DayInput = z
  .object({
    date: LocalDate.optional().describe("Día local a revisar. Si falta, es hoy."),
  })
  .strict();

export const SeriesInput = PeriodInput.extend({
  max_points: z
    .number()
    .int()
    .min(12)
    .max(300)
    .optional()
    .describe("Máximo de puntos a devolver (12-300, por defecto 288)."),
}).strict();

export const FindEventsInput = PeriodInput.extend({
  type: z
    .enum(["hypo", "hyper", "both"])
    .optional()
    .describe("Tipo de episodio. Por defecto, both."),
  hyper_threshold: z
    .union([z.literal(180), z.literal(250)])
    .optional()
    .describe("Umbral de hiperglucemia en mg/dL: 250 (por defecto) o 180."),
}).strict();

export const ComparePeriodsInput = z
  .object({
    a: PeriodInput.describe("Periodo base (por ejemplo, la semana anterior)."),
    b: PeriodInput.describe("Periodo a comparar con el base (por ejemplo, esta semana)."),
  })
  .strict();

// ---------------------------------------------------------------------------
// Stage 3 — annotations (ADR-0013), meals (ADR-0020) and analysis (ADR-0021)
// ---------------------------------------------------------------------------

const DateTimeInput = z
  .string()
  .min(16)
  .max(40)
  .describe(
    "Fecha y hora: YYYY-MM-DDTHH:MM en la hora local del usuario, o ISO 8601 con offset. Si falta, es ahora.",
  );

export const AnnotationRef = z
  .string()
  .regex(/^[mt]-[0-9a-f]{8}$/)
  .describe(
    "Referencia corta de una anotación propia (m-... comida, t-... etiqueta de contexto), tal como la devuelven las tools.",
  );

export const CONTEXT_TAG_KINDS = [
  "exercise",
  "illness",
  "stress",
  "alcohol",
  "sleep",
  "travel",
  "other",
] as const;

export const AnnotateMealInput = z
  .object({
    description: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .describe(
        'Qué comió, en palabras de la persona (por ejemplo, "5 pedazos de pizza"). Sin nombres de otras personas.',
      ),
    at: DateTimeInput.optional().describe(
      "Hora en que comió (local YYYY-MM-DDTHH:MM o ISO con offset). Si falta, es ahora.",
    ),
    carbs_estimate_g: z
      .number()
      .int()
      .min(0)
      .max(500)
      .optional()
      .describe(
        "Estimación de carbohidratos en gramos (tuya a partir de la foto o descripción, o de la persona).",
      ),
    high_fat_protein: z
      .boolean()
      .optional()
      .describe(
        "true si la comida es alta en grasa y/o proteína (pizza, frituras, asado, hamburguesa...). Si no lo sabes, omítelo.",
      ),
    source: z
      .enum(["user", "claude_vision"])
      .optional()
      .describe(
        "claude_vision si la estimación sale de una foto; user en otro caso (por defecto).",
      ),
  })
  .strict();

export const AddContextTagInput = z
  .object({
    kind: z
      .enum(CONTEXT_TAG_KINDS)
      .describe(
        "exercise (ejercicio), illness (enfermedad), stress (estrés), alcohol, sleep (sueño), travel (viaje) u other.",
      ),
    start: DateTimeInput.optional().describe(
      "Inicio (local o ISO con offset). Si falta, es ahora.",
    ),
    end: DateTimeInput.optional().describe("Fin, si se conoce."),
    note: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("Nota breve opcional, sin nombres de terceros."),
  })
  .strict();

export const DeleteAnnotationInput = z.object({ annotation_ref: AnnotationRef }).strict();

export const ListAnnotationsInput = PeriodInput.extend({
  type: z.enum(["meal", "context_tag", "both"]).optional().describe("Por defecto, both."),
}).strict();

export const MealResponseInput = z
  .object({
    annotation_ref: AnnotationRef.optional().describe("Comida anotada a analizar."),
    at: DateTimeInput.optional().describe(
      "Si no hay referencia: hora aproximada de la comida; se usa el marcador de comida de la bomba más cercano (±60 min).",
    ),
    window_hours: z
      .union([z.literal(3), z.literal(6)])
      .optional()
      .describe("Ventana posprandial. Por defecto, 6 h si la comida es grasa y 3 h si no."),
  })
  .strict();

export const FindSimilarMealsInput = z
  .object({
    query: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .describe('Comida a buscar entre las anotaciones, por ejemplo "pizza" o "sushi".'),
    planned_carbs_g: z
      .number()
      .int()
      .min(0)
      .max(500)
      .optional()
      .describe("Tu estimación de gramos de carbohidratos para la comida de hoy, si la tienes."),
    high_fat_protein: z
      .boolean()
      .optional()
      .describe(
        "Si la comida de hoy es alta en grasa/proteína. Si falta, se infiere de la búsqueda.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .describe("Máximo de veces a devolver (por defecto 5)."),
  })
  .strict();

export const AgpInput = PeriodInput.extend({
  bin_minutes: z
    .union([z.literal(15), z.literal(30), z.literal(60)])
    .optional()
    .describe("Tamaño del intervalo horario: 15, 30 (por defecto) o 60 min."),
}).strict();

export const WeeklyReportInput = z
  .object({
    end_date: LocalDate.optional().describe(
      "Último día (incluido) de la semana de 7 días. Por defecto, hoy.",
    ),
  })
  .strict();

const PumpLink = z.object({
  marker_at: LocalDateTime.nullable().describe(
    "Marcador de comida de la bomba asociado (±60 min).",
  ),
  carbs_entered_g: z.number().int().nullable().describe("Gramos ingresados en la bomba."),
  bolus_at: LocalDateTime.nullable(),
  bolus_delivered_units: z
    .number()
    .nullable()
    .describe("Bolo manual entregado (dato histórico de la bomba; no es una sugerencia)."),
  bolus_minutes_from_meal: z
    .number()
    .int()
    .nullable()
    .describe("Minutos entre la comida anotada y el bolo (negativo = bolo antes de comer)."),
});

const FatClassification = z
  .enum(["annotation", "keywords", "default", "no_annotation"])
  .describe(
    "Cómo se decidió si es grasa: annotation (lo dijo la anotación), keywords (por la descripción), default (no grasa) o no_annotation (solo marcador de la bomba).",
  );

export const MealInfo = z.object({
  annotation_ref: AnnotationRef.nullable(),
  eaten_at: LocalDateTime,
  description: z.string().nullable(),
  carbs_estimate_g: z.number().int().nullable(),
  high_fat_protein: z.boolean(),
  fat_classification: FatClassification,
  pump: PumpLink,
});

export const MEAL_OUTCOMES = [
  "in_target",
  "early_high",
  "late_high",
  "high_throughout",
  "hypo",
  "insufficient_data",
] as const;

export const MealResponse = z.object({
  window_hours: z.number(),
  window_complete: z.boolean(),
  coverage_pct: z.number(),
  baseline_mg_dl: z.number().int().nullable(),
  peak_mg_dl: z.number().int().nullable(),
  peak_at: LocalDateTime.nullable(),
  peak_minutes_after: z.number().int().nullable(),
  rise_mg_dl: z.number().int().nullable(),
  min_mg_dl: z.number().int().nullable(),
  end_mg_dl: z.number().int().nullable(),
  went_above_range: z.boolean(),
  back_in_range_minutes_after: z
    .number()
    .int()
    .nullable()
    .describe(
      "Minutos desde la comida hasta volver al rango (15 min seguidos) tras el pico; null si no volvió en la ventana.",
    ),
  minutes_above_range: z.number().int(),
  late_minutes_above_range: z.number().int().describe("Minutos sobre el rango desde las 3 h."),
  late_max_mg_dl: z.number().int().nullable(),
  hypo_events: z.number().int(),
  hypo_nadir_mg_dl: z.number().int().nullable(),
  auto_corrections: z.object({
    count: z.number().int(),
    units: z.number(),
    late_count: z.number().int().describe("Autocorrecciones desde las 3 h."),
  }),
  extra_manual_boluses: z.number().int(),
  outcome: z
    .enum(MEAL_OUTCOMES)
    .describe(
      "in_target (en rango), early_high (pico temprano y vuelve), late_high (hiper tardía desde las 3 h), high_throughout (alta la mayor parte), hypo (hubo hipoglucemia), insufficient_data.",
    ),
  curve: z.array(z.object({ minutes_after: z.number().int(), mg_dl: z.number().int().nullable() })),
});

export const AnnotationOutput = z.object({
  timezone: z.string(),
  annotation_ref: AnnotationRef,
  meal: MealInfo.optional(),
  context_tag: z
    .object({
      kind: z.enum(CONTEXT_TAG_KINDS),
      start: LocalDateTime,
      end: LocalDateTime.nullable(),
      note: z.string().nullable(),
    })
    .optional(),
  window_hours: z.number().optional(),
  ...Closing,
});

export const DeleteAnnotationOutput = z.object({
  annotation_ref: AnnotationRef,
  deleted: z.boolean(),
  ...Closing,
});

export const ListAnnotationsOutput = z.object({
  timezone: z.string(),
  period: Period,
  meals: z.array(
    z.object({
      annotation_ref: AnnotationRef,
      at: LocalDateTime,
      description: z.string(),
      carbs_estimate_g: z.number().int().nullable(),
      high_fat_protein: z.boolean().nullable(),
      source: z.enum(["user", "claude_vision"]),
    }),
  ),
  context_tags: z.array(
    z.object({
      annotation_ref: AnnotationRef,
      kind: z.enum(CONTEXT_TAG_KINDS),
      start: LocalDateTime,
      end: LocalDateTime.nullable(),
      note: z.string().nullable(),
    }),
  ),
  ...Closing,
});

export const MealResponseOutput = z.object({
  timezone: z.string(),
  target_range: TargetRange,
  meal: MealInfo,
  response: MealResponse,
  ...Closing,
});

export const ADJUSTMENT_KINDS = [
  "no_history",
  "insufficient_data",
  "keep",
  "increase",
  "do_not_increase",
  "review_estimate",
] as const;

export const CarbAdjustment = z.object({
  kind: z
    .enum(ADJUSTMENT_KINDS)
    .describe(
      "keep (mismos gramos), increase (subir gramos dentro del rango publicado), do_not_increase (hubo hipo: no subir), review_estimate (revisar el conteo), no_history o insufficient_data.",
    ),
  n: z.number().int().describe("Veces similares con datos suficientes que se consideraron."),
  single_observation: z.boolean().describe("true si n = 1: dilo explícitamente."),
  outcomes: z.record(z.enum(MEAL_OUTCOMES), z.number().int()),
  base_carbs_g: z.number().int().nullable(),
  base_source: z.enum(["last_entered", "planned"]).nullable(),
  extra_pct: z.object({ min: z.number(), max: z.number() }).nullable(),
  suggested_carbs_g: z
    .object({ min: z.number().int(), max: z.number().int() })
    .nullable()
    .describe(
      "Gramos de carbohidratos sugeridos para ingresar en la bomba. Nunca unidades de insulina.",
    ),
  reasons: z.array(z.object({ code: z.string(), text: z.string() })),
  sources: z.array(z.string()).describe("Fuentes publicadas en que se basa la regla; cítalas."),
});

export const FindSimilarMealsOutput = z.object({
  timezone: z.string(),
  target_range: TargetRange,
  query: z.string(),
  today: z.object({
    high_fat_protein: z.boolean(),
    window_hours: z.number(),
    planned_carbs_g: z.number().int().nullable(),
  }),
  matches: z.array(z.object({ meal: MealInfo, response: MealResponse })),
  carb_adjustment: CarbAdjustment,
  closing_disclaimer: z
    .string()
    .nullable()
    .describe(
      "Solo si hay un ajuste respecto a lo habitual o a la vez anterior: termina tu respuesta con este texto, al final y una sola vez. Si es null, no agregues descargo.",
    ),
  ...Closing,
});

const AgpBin = z.object({
  time: z.string().describe("Inicio del intervalo, hora local HH:MM."),
  n: z.number().int(),
  p5: z.number().int().nullable(),
  p25: z.number().int().nullable(),
  p50: z.number().int().nullable(),
  p75: z.number().int().nullable(),
  p95: z.number().int().nullable(),
});

export const AgpOutput = z.object({
  timezone: z.string(),
  period: Period,
  target_range: TargetRange,
  bin_minutes: z.number().int(),
  days_with_data: z.number().int(),
  bins: z.array(AgpBin),
  metrics: GlucoseMetrics,
  coverage: Coverage,
  ...Closing,
});

const DayRow = z.object({
  date: LocalDate,
  weekday: z.string(),
  tir_pct: z.number().nullable(),
  mean_mg_dl: z.number().int().nullable(),
  coverage_pct: z.number(),
  hypo_events: z.number().int(),
  hyper_events: z.number().int(),
});

export const WeeklyReportOutput = z.object({
  timezone: z.string(),
  target_range: TargetRange,
  week: PeriodMetrics,
  previous_week: PeriodMetrics,
  changes: ComparePeriodsOutput.shape.changes,
  days: z.array(DayRow),
  events: z.object({ hypo: EventSummary, hyper: EventSummary }),
  smartguard: SmartGuardStats,
  insulin: InsulinBreakdown,
  carbs: z.object({ entries: z.number().int(), total_g: z.number().int(), g_per_day: z.number() }),
  annotations: z.object({ meals: z.number().int(), context_tags: z.number().int() }),
  unannounced_rises: z.number().int(),
  highlights: z.array(z.string()),
  ...Closing,
});

export const PatternOut = z.object({
  key: z.string(),
  status: z
    .enum(["pattern", "no_pattern", "insufficient_data"])
    .describe("pattern solo con n >= min_n; insufficient_data si faltan observaciones."),
  n: z.number().int(),
  min_n: z.number().int(),
  details: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
  summary: z.string(),
});

export const FindPatternsOutput = z.object({
  timezone: z.string(),
  period: Period,
  target_range: TargetRange,
  patterns: z.array(PatternOut),
  ...Closing,
});

export const UnannouncedRisesOutput = z.object({
  timezone: z.string(),
  period: Period,
  target_range: TargetRange,
  total_rises: z.number().int(),
  rises: z.array(
    z.object({
      start: LocalDateTime,
      nadir_mg_dl: z.number().int(),
      peak_at: LocalDateTime,
      peak_mg_dl: z.number().int(),
      rise_mg_dl: z.number().int(),
      minutes_to_peak: z.number().int(),
      after_low: z
        .boolean()
        .describe("Empezó bajo el rango: posible tratamiento de hipo o rebote."),
      auto_corrections: z.number().int(),
    }),
  ),
  truncated: z.boolean(),
  ...Closing,
});

// ---------------------------------------------------------------------------
// Proactive highlights for Claude Duet (ADR-0014, Stage 4)
// ---------------------------------------------------------------------------

export const HIGHLIGHT_CATEGORIES = [
  "night_summary",
  "new_pattern",
  "progress",
  "logistics",
] as const;

export const HighlightsInput = z
  .object({
    since: z
      .string()
      .optional()
      .describe(
        "Solo insights que se refieren a este momento o después (YYYY-MM-DDTHH:MM, hora local, u otro ISO 8601 con offset). Por defecto, las últimas 24 h.",
      ),
    include_delivered: z
      .boolean()
      .optional()
      .describe(
        "true para repetir también lo que ya se entregó (por ejemplo, si la persona pregunta qué le contaste esta mañana). Por defecto false: cada insight se entrega una sola vez.",
      ),
  })
  .strict();

export const Highlight = z.object({
  insight_key: z
    .string()
    .describe("Clave estable de la novedad (tipo y fecha); no identifica a la persona."),
  category: z.enum(HIGHLIGHT_CATEGORIES),
  priority: z
    .enum(["high", "normal", "low"])
    .describe("Solo el orden sugerido para contarlo. Nunca significa urgencia."),
  title: z.string(),
  detail: z.string(),
  suggested_question_for_doctor: z.string().nullable(),
  data_ref: z
    .object({
      tool: z.string(),
      args: z.record(z.string(), z.string()),
    })
    .describe("Herramienta y parámetros para ver el detalle si la persona lo pide."),
  at: LocalDateTime.describe("Momento al que se refiere el insight."),
});

export const HighlightsOutput = z.object({
  timezone: z.string(),
  generated_at: LocalDateTime,
  since: LocalDateTime,
  highlights: z.array(Highlight).max(5),
  more_available: z
    .number()
    .int()
    .describe(
      "Insights nuevos que no entraron por el máximo de 5; quedan para la próxima revisión.",
    ),
  already_delivered: z.number().int().describe("Insights omitidos porque ya se contaron antes."),
  freshness: Freshness.extend({ sync_requested: z.boolean(), refreshed: z.boolean() }),
  ...Closing,
});

// ---------------------------------------------------------------------------
// Reminder preferences (ADR-0024)
// ---------------------------------------------------------------------------

export const SetReminderPreferencesInput = z
  .object({
    infusion_set_change_days: z
      .number()
      .int()
      .min(1)
      .max(7)
      .nullable()
      .describe(
        "Cada cuántos días la persona cambia el set de infusión (cánula), según lo que ella diga: por ejemplo 3 (sets estándar) o 7 (Extended). null para borrarlo.",
      ),
  })
  .strict();

export const SetReminderPreferencesOutput = z.object({
  infusion_set_change_days: z.number().int().nullable(),
  saved: z.boolean(),
  ...Closing,
});
