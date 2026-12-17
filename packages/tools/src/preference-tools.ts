/**
 * Reminder preferences (ADR-0024): the person's own settings in this service,
 * used only to time reminders in get_highlights. Never written to the pump or
 * CareLink, and never clinical configuration (target range, doses, ratios).
 */

import { SetReminderPreferencesInput, SetReminderPreferencesOutput } from "@cd/schemas";
import { PREFERENCE_WRITE_ANNOTATIONS, defineTool } from "./kit";
import { DISCLAIMER, NOTES } from "./text";

export const setReminderPreferences = defineTool({
  name: "set_reminder_preferences",
  title: "Guardar cada cuántos días cambias el set",
  description:
    "Guarda cada cuántos días la persona cambia su set de infusión (cánula), para que get_highlights le recuerde cuándo toca el próximo cambio. " +
    "Pregúntaselo antes y usa exactamente lo que diga (por ejemplo, 3 días con sets estándar o 7 con el Extended); no lo supongas. " +
    "Es una preferencia propia de la persona en este servicio: se guarda solo aquí, nunca en la bomba ni en CareLink, y no es una recomendación médica (el intervalo lo definen el tipo de set y su equipo médico). " +
    "El sensor no necesita configuración: su duración viene de CareLink.",
  inputSchema: SetReminderPreferencesInput,
  outputSchema: SetReminderPreferencesOutput,
  annotations: PREFERENCE_WRITE_ANNOTATIONS,
  async run(input, ctx) {
    await ctx.data.setInfusionSetChangeDays(input.infusion_set_change_days);
    return {
      infusion_set_change_days: input.infusion_set_change_days,
      saved: true,
      notes: [NOTES.preferenceOnly, NOTES.setChangeInferred],
      disclaimer: DISCLAIMER,
    };
  },
});
