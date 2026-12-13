import { describe, expect, it } from "vitest";
import { percentInRange } from "./index";

describe("percentInRange", () => {
  it("returns null without data instead of inventing a number", () => {
    expect(percentInRange([], 70, 180)).toBeNull();
  });

  it("counts inclusive bounds (synthetic values)", () => {
    expect(percentInRange([70, 180, 69, 181], 70, 180)).toBe(50);
  });
});
