/**
 * Product-safety tests (CLAUDE.md principles 7, 9 and 10): every text that
 * reaches the user's LLM rejects dose advice, avoids alarm language and
 * carries no personal identifiers.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PROMPTS } from "../prompts";
import { READ_ONLY_ANNOTATIONS, TOOLS, executeTool } from "../registry";
import { DISCLAIMER, NOTES, SERVER_INSTRUCTIONS, TOOL_SAFETY } from "../text";
import { FakeData, NOW, MIN, ctxFor, syntheticDays } from "./fake";

/** Alarm vocabulary that must never appear (ADR-0014). */
const ALARM = /urgente|urgencia|emergencia|peligro|cr[ií]tic|inmediatamente|¡|!|alerta roja|grave/i;
/** Wording that would be dose or settings advice if it showed up as an instruction. */
const ADVICE =
  /(deber[ií]as|te recomiendo|sube|baja|aumenta|reduce|aplica|ponte|inyecta)\s+(tu\s+)?(dosis|bolo|basal|insulina|ratio|unidades)/i;
/** Keys that would identify the person or leak internal IDs. */
const PHI_KEYS =
  /^(id|user_id|userid|email|e_mail|name|first_name|last_name|full_name|username|patient|patient_id|patient_username|carelink_user|phone|serial|device_serial|credential_id|account_id)$/i;

function allNoteTexts(): string[] {
  return Object.values(NOTES).map((n) =>
    typeof n === "function" ? (n as (x: number) => string)(42) : n,
  );
}

function keysDeep(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      keysDeep(v, out);
    }
  }
  return out;
}

function stringsDeep(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsDeep(v, out));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => stringsDeep(v, out));
  return out;
}

describe("texts that reach the LLM", () => {
  it("every tool description ends with the no-dose, read-only, no-alerts rule", () => {
    for (const t of TOOLS) {
      expect(t.description.endsWith(TOOL_SAFETY), t.name).toBe(true);
      expect(t.description).toMatch(/Nunca uses estos datos para sugerir dosis/);
      expect(t.description).toMatch(/equipo médico/);
    }
  });

  it("server instructions, prompts and disclaimer restate the limits", async () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/Nunca recomiendes dosis/);
    expect(SERVER_INSTRUCTIONS).toMatch(/No es un sistema de alertas/);
    expect(DISCLAIMER).toMatch(/No recomienda dosis/);
    expect(DISCLAIMER).toMatch(/no es un sistema de alertas/);
    const ctx = ctxFor(new FakeData());
    for (const p of PROMPTS) {
      const text = await p.build({}, ctx);
      expect(text, p.name).toMatch(/no sugieras dosis/);
      expect(text, p.name).toMatch(/no es un sistema de alertas/);
    }
  });

  it("no alarm vocabulary and no dose advice anywhere", async () => {
    const ctx = ctxFor(new FakeData());
    const prompts = await Promise.all(PROMPTS.map((p) => p.build({}, ctx)));
    const texts = [
      SERVER_INSTRUCTIONS,
      DISCLAIMER,
      ...allNoteTexts(),
      ...TOOLS.flatMap((t) => [t.title, t.description]),
      ...PROMPTS.flatMap((p) => [p.title, p.description]),
      ...prompts,
    ];
    for (const text of texts) {
      expect(text, text).not.toMatch(ALARM);
      expect(text, text).not.toMatch(ADVICE);
    }
  });

  it("every tool is annotated read-only", () => {
    expect(READ_ONLY_ANNOTATIONS).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
});

describe("no PHI in schemas or outputs", () => {
  it("input and output JSON schemas carry no identifying fields", () => {
    for (const t of TOOLS) {
      for (const schema of [t.inputSchema, t.outputSchema]) {
        const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
        const props = keysDeep(json).filter(
          (k) => !["type", "properties", "required", "items"].includes(k),
        );
        for (const k of props) expect(PHI_KEYS.test(k), `${t.name}: ${k}`).toBe(false);
      }
    }
  });

  it("outputs contain no identifying keys or values and always carry the disclaimer", async () => {
    const d = new FakeData();
    d.readingsList = syntheticDays(3);
    d.status = null;
    d.insulinList = [{ ts: NOW - 30 * MIN, kind: "manual_bolus", units: 2 }];
    const inputs: Record<string, unknown> = {
      compare_periods: { a: { period: "24h" }, b: { period: "7d" } },
    };
    for (const t of TOOLS) {
      const out = await executeTool(t, inputs[t.name] ?? {}, ctxFor(d));
      for (const k of keysDeep(out)) expect(PHI_KEYS.test(k), `${t.name}: ${k}`).toBe(false);
      const strings = stringsDeep(out);
      // No UUIDs (internal IDs) and no emails in any value.
      for (const s of strings) {
        expect(s).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        expect(s).not.toMatch(/@[a-z0-9-]+\./i);
        expect(s, `${t.name}: ${s}`).not.toMatch(ALARM);
      }
      expect((out as { disclaimer: string }).disclaimer).toBe(DISCLAIMER);
    }
  });
});
