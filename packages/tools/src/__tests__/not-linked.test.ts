import { describe, expect, it } from "vitest";
import { baseNotes } from "../format";
import { NOTES } from "../text";
import type { WindowMetrics } from "@cd/analytics";

const NOW = Date.UTC(2026, 11, 17, 12);
const empty = { readings: 0, sufficient_data: false, coverage_pct: 0 } as unknown as WindowMetrics;

describe("baseNotes: CareLink not linked", () => {
  it("pending without readings says to connect at /conectar, not noData", () => {
    const notes = baseNotes({
      metrics: empty,
      latest: null,
      sync: { status: "pending", lastSyncedAt: null },
      now: NOW,
    });
    expect(notes).toContain(NOTES.notLinked);
    expect(NOTES.notLinked).toMatch(/CareLink/);
    expect(NOTES.notLinked).toContain("/conectar");
    expect(NOTES.notLinked).not.toMatch(/https?:/);
    expect(notes).not.toContain(NOTES.noData);
    expect(notes).not.toContain(NOTES.limitedHistory);
    expect(NOTES.notLinked).toMatch(/primera sincronización/);
  });

  it("needs_relogin without readings does not show it", () => {
    const notes = baseNotes({
      metrics: empty,
      latest: null,
      sync: { status: "needs_relogin", lastSyncedAt: null },
      now: NOW,
    });
    expect(notes).not.toContain(NOTES.notLinked);
    expect(notes).toContain(NOTES.needsRelogin);
  });

  it("status ok does not show it", () => {
    const notes = baseNotes({
      metrics: empty,
      latest: null,
      sync: { status: "ok", lastSyncedAt: NOW },
      now: NOW,
    });
    expect(notes).not.toContain(NOTES.notLinked);
    expect(notes).toContain(NOTES.noData);
  });
});
