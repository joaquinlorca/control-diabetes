import { describe, expect, it } from "vitest";
import { passwordProblem, withError } from "./auth-flow";

describe("passwordProblem", () => {
  it("enforces the Supabase minimum, the bcrypt maximum and the repeat field", () => {
    expect(passwordProblem("1234567", "1234567")).toBe("short");
    expect(passwordProblem("a".repeat(73), "a".repeat(73))).toBe("long");
    expect(passwordProblem("12345678", "12345679")).toBe("mismatch");
    expect(passwordProblem("12345678", "12345678")).toBeNull();
  });
});

describe("withError", () => {
  it("keeps an existing query string", () => {
    expect(withError("/login", "fields")).toBe("/login?e=fields");
    expect(withError("/login?next=%2Fcuenta", "fields")).toBe("/login?next=%2Fcuenta&e=fields");
  });
});
