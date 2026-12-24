import { describe, expect, it } from "vitest";
import { CONSENT_POINTS, CONSENT_VERSION } from "./consent";

describe("consent text", () => {
  it("uses the catalog version format", () => {
    expect(CONSENT_VERSION).toMatch(/^[0-9]{4}-[0-9]{2}-v[0-9]+$/);
    expect(CONSENT_VERSION).toBe("2026-12-v2");
  });

  it("states the non-negotiable limits of the product", () => {
    const text = CONSENT_POINTS.join(" ");
    expect(text).toContain("solo lectura");
    expect(text).toContain("No recomienda dosis");
    expect(text).toContain("No es un sistema de alertas");
    expect(text).toContain("borrar mi cuenta");
  });

  it("never uses alarm language", () => {
    expect(CONSENT_POINTS.join(" ").toLowerCase()).not.toMatch(/urgente|emergencia/);
  });
});
