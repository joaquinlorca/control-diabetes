import { describe, expect, it } from "vitest";
import { DEFAULT_TARGET_RANGE, MetricSource, MgDl } from "./index";

describe("schemas", () => {
  it("only accepts known metric sources", () => {
    expect(MetricSource.parse("carelink")).toBe("carelink");
    expect(() => MetricSource.parse("guess")).toThrow();
  });

  it("bounds glucose to the sensor range", () => {
    expect(MgDl.safeParse(39).success).toBe(false);
    expect(MgDl.safeParse(401).success).toBe(false);
    expect(MgDl.safeParse(120).success).toBe(true);
  });

  it("keeps the default target range at 70-180", () => {
    expect(DEFAULT_TARGET_RANGE).toEqual({ low: 70, high: 180 });
  });
});
