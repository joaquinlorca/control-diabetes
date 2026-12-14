/** Synthetic glucose data for tests. Never real data (CLAUDE.md). */

import type { Reading } from "../glucose";

export const T0 = Date.UTC(2026, 11, 1, 3, 0); // 2026-12-01 00:00 in Santiago (-03)
export const FIVE_MIN = 5 * 60_000;

/** One reading every 5 min starting at `start`, from a list of values. */
export function series(start: number, values: readonly number[]): Reading[] {
  return values.map((mgDl, i) => ({ ts: start + i * FIVE_MIN, mgDl }));
}

/** `count` readings with the same value. */
export function flat(start: number, count: number, mgDl: number): Reading[] {
  return series(
    start,
    Array.from({ length: count }, () => mgDl),
  );
}
