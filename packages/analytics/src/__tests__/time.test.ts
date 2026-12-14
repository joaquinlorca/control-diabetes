import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  addDays,
  dayWindow,
  daysInclusive,
  formatLocal,
  localDate,
  parseDate,
  tzOffsetMinutes,
} from "../time";

const TZ = "America/Santiago";

describe("time zone helpers (Chile)", () => {
  it("uses -03 in summer and -04 in winter", () => {
    expect(tzOffsetMinutes(Date.UTC(2026, 11, 13, 12), TZ)).toBe(-180);
    expect(tzOffsetMinutes(Date.UTC(2026, 6, 13, 12), TZ)).toBe(-240);
  });

  it("formats local ISO with offset", () => {
    expect(formatLocal(Date.UTC(2026, 11, 13, 11, 15), TZ)).toBe("2026-12-13T08:15:00-03:00");
    expect(formatLocal(Date.UTC(2026, 6, 13, 11, 15), TZ)).toBe("2026-07-13T07:15:00-04:00");
  });

  it("computes the local date near midnight", () => {
    expect(localDate(Date.UTC(2026, 11, 14, 2, 59), TZ)).toBe("2026-12-13");
    expect(localDate(Date.UTC(2026, 11, 14, 3, 0), TZ)).toBe("2026-12-14");
  });

  it("gives a normal day 24 h", () => {
    const w = dayWindow("2026-12-13", TZ);
    expect(w.start).toBe(Date.UTC(2026, 11, 13, 3));
    expect(w.end - w.start).toBe(24 * HOUR_MS);
  });

  it("handles both Chilean DST transitions of 2026 (23 h and 25 h days)", () => {
    const lengths = [];
    for (let d = "2026-01-01"; d < "2027-01-01"; d = addDays(d, 1)) {
      const w = dayWindow(d, TZ);
      const h = (w.end - w.start) / HOUR_MS;
      if (h !== 24) lengths.push([d, h]);
      // The window starts at local midnight (or at the first instant after a gap).
      expect(localDate(w.start, TZ)).toBe(d);
      expect(localDate(w.end - 1, TZ)).toBe(d);
    }
    expect(lengths.map(([, h]) => h).sort()).toEqual([23, 25]);
  });

  it("validates dates strictly", () => {
    expect(() => parseDate("2026-02-30")).toThrow();
    expect(() => parseDate("2026-2-3")).toThrow();
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysInclusive("2026-12-01", "2026-12-07")).toBe(7);
  });
});
