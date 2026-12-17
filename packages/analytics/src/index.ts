/**
 * packages/analytics — the ONLY implementation of the metrics we calculate
 * ourselves (CLAUDE.md, ADR-0015). Pure, deterministic functions over epoch-ms
 * timestamps; no I/O. Bump ANALYTICS_VERSION when a definition changes.
 */

export const ANALYTICS_VERSION = "2026-12-c";

export * from "./time";
export * from "./glucose";
export * from "./events";
export * from "./series";
export * from "./compare";
export * from "./pump";
export * from "./daily";
export * from "./meals";
export * from "./carbs";
export * from "./agp";
export * from "./unannounced";
export * from "./patterns";
export * from "./highlights";
