/**
 * packages/analytics — the ONLY implementation of the metrics we calculate
 * ourselves (CLAUDE.md, ADR-0015). Pure, deterministic functions.
 * Stage 1 only ships the skeleton; metrics arrive in Stage 2.
 */

/** Share of readings inside [low, high], as a percentage with one decimal. */
export function percentInRange(
  values: readonly number[],
  low: number,
  high: number,
): number | null {
  if (values.length === 0) return null;
  const inside = values.filter((v) => v >= low && v <= high).length;
  return Math.round((inside / values.length) * 1000) / 10;
}
