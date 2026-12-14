import { describe, expect, it } from "vitest";
import { safeNext, withNext } from "./next-path";

describe("safeNext (no open redirects)", () => {
  it("keeps allowed same-site paths with their query", () => {
    expect(safeNext("/oauth/consent?authorization_id=abc")).toBe(
      "/oauth/consent?authorization_id=abc",
    );
    expect(safeNext("/conexiones")).toBe("/conexiones");
  });

  it("rejects external, protocol-relative and unlisted targets", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example/oauth/consent",
      "/\\evil.example",
      "javascript:alert(1)",
      "/api/mcp",
      "/oauth/consentX",
      "",
      null,
      undefined,
      `/conexiones?${"a".repeat(600)}`,
    ]) {
      expect(safeNext(bad), String(bad)).toBeNull();
    }
  });

  it("encodes next in query strings", () => {
    expect(withNext("/login", "/oauth/consent?authorization_id=a")).toBe(
      "/login?next=%2Foauth%2Fconsent%3Fauthorization_id%3Da",
    );
    expect(withNext("/login", null)).toBe("/login");
  });
});
