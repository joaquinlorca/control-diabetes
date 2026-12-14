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
