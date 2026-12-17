/**
 * Time-zone helpers. Timestamps are epoch milliseconds (UTC); "days" are
 * computed in the profile's IANA time zone (CLAUDE.md conventions). Only
 * Intl is used, so DST rules come from the runtime's ICU data.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(ms: number, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year ?? 0,
    month: out.month ?? 0,
    day: out.day ?? 0,
    hour: out.hour ?? 0,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

/** Offset of `tz` from UTC at instant `ms`, in minutes (Chile: -180 or -240). */
export function tzOffsetMinutes(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MINUTE_MS);
}

/** Throws on anything that is not a valid IANA zone. */
export function assertTimeZone(tz: string): void {
  formatter(tz);
}

function pad(n: number, width = 2): string {
  return String(Math.abs(n)).padStart(width, "0");
}

/** Local calendar date (YYYY-MM-DD) of an instant. */
export function localDate(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** ISO 8601 with the local offset, e.g. 2026-12-13T08:15:00-03:00. */
export function formatLocal(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  const off = tzOffsetMinutes(ms, tz);
  const sign = off < 0 ? "-" : "+";
  return (
    `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
  );
}

export function parseDate(date: string): { year: number; month: number; day: number } {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error("invalid_date");
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error("invalid_date");
  }
  return { year, month, day };
}

/** Pure calendar arithmetic on YYYY-MM-DD strings. */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parseDate(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * First instant (UTC ms) whose local wall time in `tz` is >= the given local
 * time. Handles DST gaps (returns the first instant after the gap) and
 * overlaps (returns the earlier instant).
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): number {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const before = tzOffsetMinutes(naive - 14 * HOUR_MS, tz);
  const after = tzOffsetMinutes(naive + 14 * HOUR_MS, tz);
  const candidates = [...new Set([before, after])]
    .map((off) => naive - off * MINUTE_MS)
    .filter((c) => {
      const p = localParts(c, tz);
      return (
        p.year === year &&
        p.month === month &&
        p.day === day &&
        p.hour === hour &&
        p.minute === minute
      );
    })
    .sort((a, b) => a - b);
  if (candidates[0] !== undefined) return candidates[0];
  // Gap (wall time skipped by DST): the transition instant itself.
  return naive - before * MINUTE_MS;
}

/** [start, end) of a local calendar day, in UTC ms (23, 24 or 25 h long). */
export function dayWindow(date: string, tz: string): { start: number; end: number } {
  const a = parseDate(date);
  const b = parseDate(addDays(date, 1));
  return {
    start: zonedTimeToUtc(a.year, a.month, a.day, 0, 0, tz),
    end: zonedTimeToUtc(b.year, b.month, b.day, 0, 0, tz),
  };
}

/** Whole local days between two dates, inclusive of both ends. */
export function daysInclusive(startDate: string, endDate: string): number {
  const a = parseDate(startDate);
  const b = parseDate(endDate);
  return (
    Math.round(
      (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS,
    ) + 1
  );
}

/** Local minute of the day (0-1439) of an instant. */
export function localMinuteOfDay(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return p.hour * 60 + p.minute;
}

/** Local weekday of an instant: 0 = Sunday ... 6 = Saturday. */
export function localWeekday(ms: number, tz: string): number {
  const { year, month, day } = localParts(ms, tz);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Parses "YYYY-MM-DDTHH:MM[:SS]" with an optional offset. Without an offset
 * the wall time is read in `tz`. Throws "invalid_datetime" otherwise.
 */
export function parseLocalDateTime(value: string, tz: string): number {
  const m = DATETIME_RE.exec(value.trim());
  if (!m) throw new Error("invalid_datetime");
  const [, y, mo, d, h, mi, s, off] = m;
  parseDate(`${y}-${mo}-${d}`);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s ?? 0);
  if (hour > 23 || minute > 59 || second > 59) throw new Error("invalid_datetime");
  if (off) {
    const t = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${String(second).padStart(2, "0")}${off}`);
    if (Number.isNaN(t)) throw new Error("invalid_datetime");
    return t;
  }
  return zonedTimeToUtc(Number(y), Number(mo), Number(d), hour, minute, tz) + second * 1000;
}
