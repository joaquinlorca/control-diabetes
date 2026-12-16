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

/** Piecewise-linear synthetic curve, one reading every 5 min. */
export function curve(start: number, knots: [number, number][]): Reading[] {
  const out: Reading[] = [];
  const last = knots[knots.length - 1]![0]; // eslint-disable-line @typescript-eslint/no-non-null-assertion
  for (let m = 0; m <= last; m += 5) {
    const i = knots.findIndex(([k]) => k >= m);
    const [m1, v1] = knots[Math.max(0, i - 1)]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    const [m2, v2] = knots[i]!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
    const v = m2 === m1 ? v2 : v1 + ((v2 - v1) * (m - m1)) / (m2 - m1);
    out.push({ ts: start + m * 60_000, mgDl: Math.round(v) });
  }
  return out;
}
