import { describe, expect, it } from "vitest";
import { getHighlights } from "../highlight-tools";
import { setReminderPreferences } from "../preference-tools";
import { executeTool, getCurrentStatus } from "../registry";
import { DISCLAIMER } from "../text";
import { FakeData, MIN, NOW, ctxFor, syntheticDays } from "./fake";

type Out = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ALARM = /urgente|urgencia|emergencia|peligro|cr[ií]tic|inmediatamente|¡|!|grave|alerta/i;
const DOSE =
  /(deber[ií]as|te recomiendo|sube|baja|aumenta|reduce|aplica|ponte|inyecta)\s+(tu\s+)?(dosis|bolo|basal|insulina|ratio|unidades)|unidades de insulina|factor de sensibilidad/i;

/** 40 synthetic days, fresh, with a short dip below 70 at 03:00 every night. */
function month(): FakeData {
  const d = new FakeData();
  d.readingsList = syntheticDays(40);
  return d;
}

async function run(d: FakeData, input: object = {}, now = NOW) {
  return (await executeTool(getHighlights, input, ctxFor(d, now))) as Out;
}

function texts(out: Out): string[] {
  return out.highlights.flatMap((h: Out) => [
    h.title,
    h.detail,
    h.suggested_question_for_doctor ?? "",
  ]);
}

describe("get_highlights", () => {
  it("tells the night and the nightly pattern once, then nothing new", async () => {
    const d = month();
    const first = await run(d);
    const keys = first.highlights.map((h: Out) => h.insight_key);
    expect(keys).toContain("night:2026-12-13");
    expect(keys).toContain("pattern:nocturnal_hypos");
    const night = first.highlights.find((h: Out) => h.category === "night_summary");
    expect(night.priority).toBe("high");
    expect(night.detail).toMatch(/episodio bajo el rango/);
    expect(night.suggested_question_for_doctor).toMatch(/\?$/);
    expect(night.data_ref).toEqual({ tool: "get_day_overview", args: { date: "2026-12-13" } });
    expect(first.disclaimer).toBe(DISCLAIMER);
    expect([...d.insightLog.keys()].sort()).toEqual([...keys].sort());

    // 20 min later: the data is still fresh enough, nothing new happened.
    const second = await run(d, {}, NOW + 20 * MIN);
    expect(second.highlights).toEqual([]);
    expect(second.already_delivered).toBe(keys.length);
    expect(second.notes.join(" ")).toMatch(/No hay novedades nuevas/);

    const again = await run(d, { include_delivered: true }, NOW + 20 * MIN);
    expect(again.highlights.map((h: Out) => h.insight_key)).toEqual(keys);
  });

  it("a pattern comes back after 28 days if it is still there", async () => {
    const d = month();
    d.insightLog.set("pattern:nocturnal_hypos", NOW - 29 * 24 * 60 * MIN);
    d.insightLog.set("night:2026-12-13", NOW - 60 * MIN);
    const out = await run(d);
    expect(out.highlights.map((h: Out) => h.insight_key)).toContain("pattern:nocturnal_hypos");
    expect(out.highlights.map((h: Out) => h.insight_key)).not.toContain("night:2026-12-13");
  });

  it("asks for a sync only when the data is older than 30 min", async () => {
    const fresh = month();
    await run(fresh);
    expect(fresh.touches).toEqual([false]);

    const stale = new FakeData();
    stale.readingsList = syntheticDays(40, NOW - 45 * MIN);
    stale.sync = { status: "ok", lastSyncedAt: NOW - 45 * MIN };
    const out = await run(stale);
    expect(stale.touches).toEqual([true]);
    expect(out.freshness).toMatchObject({ sync_requested: true, refreshed: false });
  });

  it("logistics: no data, sensor, reservoir, battery and CareLink connection, calmly", async () => {
    const d = new FakeData();
    d.readingsList = syntheticDays(40, NOW - 3 * 60 * MIN);
    d.sync = { status: "needs_relogin", lastSyncedAt: NOW - MIN };
    d.status = {
      capturedAt: NOW - 10 * MIN,
      lastSgMgDl: null,
      lastSgAt: null,
      lastSgTrend: null,
      activeInsulinUnits: null,
      shieldState: "AUTO_BASAL",
      readinessState: null,
      sensorState: null,
      sensorRemainingMin: 300,
      reservoirUnits: 20,
      reservoirPct: null,
      pumpBatteryPct: 15,
      pumpSuspended: false,
      pumpCommOk: true,
      conduitBatteryPct: null,
      conduitInRange: null,
    };
    const out = await run(d);
    const logistics = out.highlights.filter((h: Out) => h.category === "logistics");
    expect(logistics.map((h: Out) => h.title)).toEqual([
      "La conexión con CareLink necesita atención",
      "No llegan datos nuevos del sensor",
      "El sensor está por terminar",
      "Queda poco en el reservorio",
    ]);
    expect(out.highlights).toHaveLength(5);
    expect(out.more_available).toBeGreaterThan(0);
    expect(out.notes.join(" ")).toMatch(/próxima revisión/);
    expect(logistics[1].detail).toMatch(/hace unas 3 h/);
    for (const t of texts(out)) {
      expect(t, t).not.toMatch(ALARM);
      expect(t, t).not.toMatch(DOSE);
    }
  });

  it("a night without readings says so without guessing", async () => {
    const d = new FakeData();
    const nightStart = Date.UTC(2026, 11, 13, 3, 0); // 00:00 local
    d.readingsList = syntheticDays(40).filter(
      (r) => r.ts < nightStart || r.ts >= nightStart + 7 * 60 * MIN,
    );
    const out = await run(d);
    const night = out.highlights.find((h: Out) => h.category === "night_summary");
    expect(night.detail).toMatch(/No hay lecturas del sensor entre las 00:00 y las 07:00/);
  });

  it("since limits by date; invalid or future values are input errors", async () => {
    const out = await run(month(), { since: "2026-12-13T10:00" });
    expect(out.highlights.map((h: Out) => h.category)).not.toContain("night_summary");
    expect(out.since).toBe("2026-12-13T10:00:00-03:00");
    await expect(run(month(), { since: "ayer" })).rejects.toThrow(/since inválido/);
    await expect(run(month(), { since: "2026-12-14T10:00" })).rejects.toThrow(/futuro/);
  });

  it("if recording fails it still answers, and says the insights may repeat", async () => {
    const d = month();
    d.markInsightsDelivered = async () => {
      throw new Error("db down");
    };
    const out = await run(d);
    expect(out.highlights.length).toBeGreaterThan(0);
    expect(out.notes.join(" ")).toMatch(/podrían repetirse/);
  });

  it("progress: streaks in a steady synthetic month", async () => {
    const d = new FakeData();
    d.readingsList = syntheticDays(40).map((r) => ({ ...r, mgDl: 120 }));
    const out = await run(d);
    const progress = out.highlights.filter((h: Out) => h.category === "progress");
    // Milestone 30 reached; the streak covers all loaded history, so it may be longer.
    expect(progress.map((h: Out) => h.title).sort()).toEqual([
      "Al menos 34 días seguidos con 70 % o más en rango",
      "Al menos 34 noches seguidas sin bajas",
    ]);
    expect(progress.map((h: Out) => h.insight_key).join(" ")).toMatch(/:30 .*:30$/);
    expect(progress.every((h: Out) => h.priority === "low")).toBe(true);
  });
});

describe("infusion set reminder (ADR-0024)", () => {
  /** Reservoir refilled 3 days ago minus 6 h: with a 3-day interval, due in 6 h. */
  function withRefill(d: FakeData, refillAt: number) {
    for (let t = NOW - 6 * 24 * 60 * MIN; t <= NOW; t += 60 * MIN)
      d.statusList.push({
        capturedAt: t,
        sensorRemainingMin: null,
        reservoirUnits: t < refillAt ? 40 : 200,
      });
  }
  const refill = NOW - 3 * 24 * 60 * MIN + 6 * 60 * MIN;

  it("without the interval it asks to find out, and says nothing about the set", async () => {
    const d = month();
    withRefill(d, refill);
    const out = await run(d);
    expect(out.notes.join(" ")).toMatch(/pregúntaselo y guárdalo con set_reminder_preferences/);
    expect(out.highlights.map((h: Out) => h.title)).not.toContain("Se acerca el cambio de set");
  });

  it("set_reminder_preferences stores it and get_highlights reminds once", async () => {
    const d = month();
    withRefill(d, refill);
    const saved = (await executeTool(
      setReminderPreferences,
      { infusion_set_change_days: 3 },
      ctxFor(d),
    )) as Out;
    expect(saved).toMatchObject({ infusion_set_change_days: 3, saved: true });
    expect(saved.notes.join(" ")).toMatch(/nada se escribe en la bomba/);

    const out = await run(d);
    const set = out.highlights.find((h: Out) => h.title === "Se acerca el cambio de set");
    expect(set.category).toBe("logistics");
    expect(set.detail).toMatch(/cada 3 días, el próximo toca hoy cerca de las 18:00/);
    expect(set.detail).toMatch(/se infiere del último cambio de reservorio/);
    expect(out.notes.join(" ")).not.toMatch(/set_reminder_preferences/);
    for (const t of texts(out)) expect(t, t).not.toMatch(ALARM);

    const again = await run(d, {}, NOW + 20 * MIN);
    expect(again.highlights.map((h: Out) => h.title)).not.toContain("Se acerca el cambio de set");
  });

  it("get_current_status shows the last and next change, even if the pump reported no reservoir mid-change", async () => {
    const d = month();
    withRefill(d, refill);
    // Like the real pump: suspended with no reservoir value while changing it.
    d.statusList.push({
      capturedAt: refill - 30 * MIN,
      sensorRemainingMin: null,
      reservoirUnits: null,
    });
    const before = (await executeTool(getCurrentStatus, {}, ctxFor(d))) as Out;
    expect(before.infusion_set).toEqual({
      interval_days: null,
      last_change_at: null,
      next_change_at: null,
    });
    expect(before.notes.join(" ")).toMatch(/set_reminder_preferences/);

    await d.setInfusionSetChangeDays(3);
    const out = (await executeTool(getCurrentStatus, {}, ctxFor(d))) as Out;
    expect(out.infusion_set).toEqual({
      interval_days: 3,
      last_change_at: "2026-12-10T18:00:00-03:00",
      next_change_at: "2026-12-13T18:00:00-03:00",
    });
    expect(out.notes.join(" ")).toMatch(/se infiere del último cambio de reservorio/);
  });

  it("rejects intervals outside 1-7 days", async () => {
    await expect(
      executeTool(setReminderPreferences, { infusion_set_change_days: 10 }, ctxFor(month())),
    ).rejects.toThrow(/Parámetros inválidos/);
  });
});
