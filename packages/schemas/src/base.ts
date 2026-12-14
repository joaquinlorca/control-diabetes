import { z } from "zod";

/**
 * Where a metric in a tool output comes from (ADR-0015): CareLink's own
 * 24 h figure, or our deterministic calculation in packages/analytics.
 */
export const MetricSource = z.enum(["carelink", "calculated"]);
export type MetricSource = z.infer<typeof MetricSource>;

/** Glucose in mg/dL as the sensor reports it (780G range). */
export const MgDl = z.number().int().min(40).max(400);

/** Default target range (CLAUDE.md conventions). */
export const DEFAULT_TARGET_RANGE = { low: 70, high: 180 } as const;
