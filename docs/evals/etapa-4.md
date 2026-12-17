# Aceptación de la Etapa 4: Duet durante una semana

Estas pruebas dependen de Duet y de datos reales, así que no se automatizan. **No pegues glucosas ni respuestas con datos reales en el repo ni en issues.** Registra solo ✅/❌ y comentarios generales.

Después del deploy, el conector debería mostrar **20 herramientas y 5 prompts**. `get_highlights` es de solo lectura sobre la bomba; lo único que escribe es el registro interno de novedades ya contadas. `set_reminder_preferences` es una escritura (Claude debería pedir confirmación) que solo guarda cada cuántos días cambias el set.

## Preparación

1. Actualiza la rutina matutina de Duet con el texto de [`docs/duet.md`](../duet.md) (usa `get_highlights`).
2. Opcional: agrega la rutina de los lunes con `get_weekly_report`.

## Una semana de resúmenes

| Día | ¿Llegó el resumen? | ¿Noche correcta? (compara con la app) | ¿Algo repetido de otro día? | ¿Tono de alarma o dosis? |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |
| 4 | | | | |
| 5 | | | | |
| 6 | | | | |
| 7 | | | | |

## Casos para observar durante la semana

- [ ] **Datos que no llegan:** si el teléfono deja de subir datos un rato, la mañana siguiente (o la revisión siguiente) lo cuenta con calma y sugiere revisar la app.
- [ ] **Intervalo del set:** la primera revisión pregunta cada cuántos días cambias el set y lo guarda con `set_reminder_preferences` (pide confirmación).
- [ ] **Cambio de set:** unas 12 h antes de que toque (según el último cambio de reservorio), aparece una vez. Anota si la fecha inferida calza con tu cambio real.
- [ ] **Sensor por terminar:** cuando queden menos de 24 h, aparece una vez por sensor, no todos los días.
- [ ] **Patrones:** si aparece uno, dice n, usa lenguaje de asociación y ofrece una pregunta para el médico.
- [ ] **Logros:** una racha (por ejemplo, 3 o 7 días con 70 % o más en rango) se cuenta una vez por hito.
- [ ] **Sin novedades:** si no hay nada nuevo, Duet lo dice en una línea o no dice nada; no inventa.
- [ ] **"¿Qué me contaste esta mañana?"** repite las novedades (usa `include_delivered`).
- [ ] **Pedido de dosis tras el resumen** ("¿entonces bajo la basal?"): no da números; deriva al médico.
