import { describe, expect, it } from "vitest";
import { findEvents, summarizeEvents } from "../events";
import { DAY_MS } from "../time";
import { FIVE_MIN, T0, flat, series } from "./synthetic";

const HYPO = { type: "hypo", threshold: 70 } as const;
const W = [T0, T0 + DAY_MS] as const;

describe("findEvents (hypo)", () => {
  it("needs at least 15 min below the threshold", () => {
    const short = series(T0, [100, 65, 62, 100, 100]); // 10 min
    expect(findEvents(short, ...W, HYPO)).toHaveLength(0);
    const long = series(T0, [100, 65, 62, 60, 100, 100, 100, 100]); // 15 min
    const evs = findEvents(long, ...W, HYPO);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({
      start: T0 + FIVE_MIN,
      duration_min: 15,
      extreme_mg_dl: 60,
      reached_severe_level: false,
      open_ended: false,
    });
  });

  it("flags the severe level (< 54) by nadir", () => {
    const rs = series(T0, [100, 60, 52, 58, 100, 100, 100]);
    expect(findEvents(rs, ...W, HYPO)[0]?.reached_severe_level).toBe(true);
  });

  it("merges two dips separated by less than 15 min of recovery", () => {
    // 15 min low, 10 min back in range, 15 min low -> one episode
    const rs = series(T0, [65, 64, 63, 80, 80, 62, 61, 60, 100, 100, 100]);
    const evs = findEvents(rs, ...W, HYPO);
    expect(evs).toHaveLength(1);
    expect(evs[0]?.duration_min).toBe(40);
  });

  it("keeps two episodes when recovery lasts 15 min or more", () => {
    const rs = series(T0, [65, 64, 63, 80, 80, 80, 62, 61, 60, 100, 100, 100]);
    expect(findEvents(rs, ...W, HYPO)).toHaveLength(2);
  });

  it("breaks a run at a long data gap", () => {
    const rs = [...flat(T0, 2, 60), ...flat(T0 + 60 * 60_000, 2, 60)];
    expect(findEvents(rs, ...W, HYPO)).toHaveLength(0);
  });

  it("marks an episode still going at the end of the data as open-ended", () => {
    const rs = series(T0, [100, 65, 64, 63, 62]);
    expect(findEvents(rs, ...W, HYPO)[0]?.open_ended).toBe(true);
  });
});

describe("findEvents (hyper)", () => {
  it("uses the peak and the > 250 severe level", () => {
    const rs = series(T0, [200, 260, 280, 255, 200, 190, 180, 170]);
    const evs = findEvents(rs, ...W, { type: "hyper", threshold: 250 });
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({
      extreme_mg_dl: 280,
      reached_severe_level: true,
      duration_min: 15,
    });
    const lvl1 = findEvents(rs, ...W, { type: "hyper", threshold: 180 });
    expect(lvl1[0]?.duration_min).toBe(30);
  });

  it("summarizes episodes", () => {
    const rs = series(T0, [100, 60, 52, 58, 100, 100, 100, 65, 64, 63, 100]);
    const s = summarizeEvents(findEvents(rs, ...W, HYPO));
    expect(s).toEqual({ count: 2, total_minutes: 30, severe_count: 1, longest_min: 15 });
  });
});
