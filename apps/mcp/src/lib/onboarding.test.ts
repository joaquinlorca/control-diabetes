import { describe, expect, it } from "vitest";
import { parseStatus, rpcErrorCode, validateUsername } from "./onboarding";

describe("validateUsername", () => {
  it("trims and keeps the case", () => {
    expect(validateUsername(" Ana.Perez ")).toEqual({ ok: true, value: "Ana.Perez" });
  });

  it("rejects emails and too-short or invalid names", () => {
    expect(validateUsername("a@b.cl")).toEqual({ ok: false, code: "looks_like_email" });
    expect(validateUsername("ab")).toEqual({ ok: false, code: "invalid_username" });
    expect(validateUsername("hola mundo")).toEqual({ ok: false, code: "invalid_username" });
    expect(validateUsername("a".repeat(65))).toEqual({ ok: false, code: "invalid_username" });
  });
});

describe("parseStatus", () => {
  it("parses a valid status", () => {
    expect(
      parseStatus({
        status: "queued",
        display_name: "Ana",
        requested_at: "2026-12-17T10:00:00Z",
        sent_at: null,
        linked_at: null,
      }),
    ).toEqual({
      status: "queued",
      displayName: "Ana",
      requestedAt: "2026-12-17T10:00:00Z",
      sentAt: null,
    });
  });

  it("falls back to none for unknown or malformed input", () => {
    expect(parseStatus({ status: "weird" }).status).toBe("none");
    expect(parseStatus(null).status).toBe("none");
    expect(parseStatus("x").status).toBe("none");
  });
});

describe("rpcErrorCode", () => {
  it("keeps known codes and never passes raw error text through", () => {
    expect(rpcErrorCode("username_taken")).toBe("username_taken");
    expect(rpcErrorCode("web_only")).toBe("web_only");
    expect(rpcErrorCode('duplicate key value violates unique constraint "x" (Ana.Perez)')).toBe(
      "unknown",
    );
    expect(rpcErrorCode(undefined)).toBe("unknown");
  });
});
