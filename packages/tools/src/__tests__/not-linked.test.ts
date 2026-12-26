import { describe, expect, it } from "vitest";
import { baseNotes } from "../format";
import { connectMyPump, PROMPTS } from "../prompts";
import { CARELINK_LINK_STEPS, NOTES, SERVER_INSTRUCTIONS } from "../text";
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

describe("baseNotes: CareLink disconnected by the user (ADR-0026)", () => {
  it("revoked says it was disconnected and how to reconnect", () => {
    const notes = baseNotes({
      latest: { ts: NOW - 3_600_000, mgDl: 120 } as never,
      sync: { status: "revoked", lastSyncedAt: NOW - 3_600_000 },
      now: NOW,
    });
    expect(notes).toContain(NOTES.carelinkDisconnected);
    expect(NOTES.carelinkDisconnected).toContain(CARELINK_LINK_STEPS);
    expect(notes).not.toContain(NOTES.notLinked);
  });
});

describe("guided CareLink linking (ADR-0025)", () => {
  it("the not-linked note carries the concrete steps", () => {
    expect(NOTES.notLinked).toContain(CARELINK_LINK_STEPS);
    expect(CARELINK_LINK_STEPS).toMatch(/nombre de usuario de CareLink/);
    expect(CARELINK_LINK_STEPS).toMatch(/no el correo/);
    expect(CARELINK_LINK_STEPS).toMatch(/¿Ha olvidado su nombre de usuario\?/);
    expect(CARELINK_LINK_STEPS).toMatch(/MiniMed Mobile/);
    expect(CARELINK_LINK_STEPS).toMatch(/14 días/);
    // Principle 7: the username goes on /conectar, never through the chat.
    expect(CARELINK_LINK_STEPS).toMatch(/No le pidas que escriba su nombre de usuario en el chat/);
    expect(CARELINK_LINK_STEPS).not.toMatch(/https?:/);
  });

  it("the conectar_mi_bomba prompt checks status and walks the same steps", async () => {
    const text = await connectMyPump.build({}, {} as never);
    expect(PROMPTS.map((p) => p.name)).toContain("conectar_mi_bomba");
    expect(text).toMatch(/get_current_status/);
    expect(text).toContain(CARELINK_LINK_STEPS);
  });

  it("the server instructions tell the agent to guide linking", () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/ayuda a la persona a conectar su bomba/);
    expect(SERVER_INSTRUCTIONS).toMatch(/No le pidas su nombre de usuario de CareLink en el chat/);
  });
});
