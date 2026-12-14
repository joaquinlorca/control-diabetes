/**
 * packages/analytics — the ONLY implementation of the metrics we calculate
 * ourselves (CLAUDE.md, ADR-0015). Pure, deterministic functions over epoch-ms
 * timestamps; no I/O. Bump ANALYTICS_VERSION when a definition changes.
 */

export const ANALYTICS_VERSION = "2026-12-a";

export * from "./time";
export * from "./glucose";
export * from "./events";
export * from "./series";
export * from "./compare";
export * from "./pump";
