/** Resolution of the shared period input into a UTC window. */

import {
  DAY_MS,
  addDays,
  dayWindow,
  daysInclusive,
  formatLocal,
  localDate,
  round,
} from "@cd/analytics";
import { MAX_PERIOD_DAYS, type PeriodInput } from "@cd/schemas";

/** Input errors shown to the LLM as a tool error (Spanish, no data). */
export class ToolInputError extends Error {}

export interface Window {
  label: string;
  start: number;
  end: number;
  /** Set when `start` was moved forward to the start of the stored history. */
  requestedStart?: number;
}

/**
 * The service only has data since the account was linked. Counting the time
 * before that as "missing" makes coverage meaningless for long periods, so the
 * window starts at the first stored reading when it falls inside the window.
 */
export function clipToHistory(w: Window, firstReadingAt: number | null): Window {
  if (firstReadingAt === null || firstReadingAt <= w.start || firstReadingAt >= w.end) return w;
  return { ...w, start: firstReadingAt, requestedStart: w.start };
}

type Preset = NonNullable<PeriodInput["period"]>;

export function resolvePeriod(
  input: PeriodInput,
  fallback: Preset,
  now: number,
  tz: string,
): Window {
  if (input.start_date) {
    const startDate = input.start_date;
    const endDate = input.end_date ?? startDate;
    let days: number;
    try {
      days = daysInclusive(startDate, endDate);
    } catch {
      throw new ToolInputError("Fecha inválida: usa el formato YYYY-MM-DD.");
    }
    if (days < 1) throw new ToolInputError("end_date debe ser igual o posterior a start_date.");
    if (days > MAX_PERIOD_DAYS)
      throw new ToolInputError(`El periodo máximo es de ${MAX_PERIOD_DAYS} días.`);
    const start = dayWindow(startDate, tz).start;
    if (start >= now) throw new ToolInputError("El periodo pedido está en el futuro.");
    const end = Math.min(dayWindow(endDate, tz).end, now);
    return { label: startDate === endDate ? startDate : `${startDate}..${endDate}`, start, end };
  }
  if (input.end_date) throw new ToolInputError("end_date requiere start_date.");
  const preset = input.period ?? fallback;
  switch (preset) {
    case "24h":
      return { label: "24h", start: now - DAY_MS, end: now };
    case "today":
      return { label: "today", start: dayWindow(localDate(now, tz), tz).start, end: now };
    case "yesterday": {
      const w = dayWindow(addDays(localDate(now, tz), -1), tz);
      return { label: "yesterday", start: w.start, end: w.end };
    }
    default: {
      const days = Number(preset.replace("d", ""));
      return { label: preset, start: now - days * DAY_MS, end: now };
    }
  }
}

export function periodOut(w: Window, tz: string) {
  return {
    label: w.label,
    start: formatLocal(w.start, tz),
    end: formatLocal(w.end, tz),
    days: round((w.end - w.start) / DAY_MS, 2),
    ...(w.requestedStart === undefined
      ? {}
      : { requested_start: formatLocal(w.requestedStart, tz) }),
  };
}
