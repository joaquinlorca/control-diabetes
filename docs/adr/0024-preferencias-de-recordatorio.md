# ADR-0024 — Preferencias de recordatorio: cada cuántos días se cambia el set

- **Estado:** aceptado (2026-12-17)
- **Contexto:**
  - La persona quiere que Duet le recuerde cuándo toca cambiar el set de infusión (cánula) y el sensor (Etapa 4, ADR-0014).
  - **Sensor:** CareLink entrega su vida restante (`sensorDurationHours`, spike 0000), así que no hace falta configurar nada.
  - **Set:** CareLink no tiene un marcador de cambio de set (spike 0000). Solo se puede inferir de los saltos del reservorio. Además, el intervalo depende del set y de cada persona: 2 a 3 días con los estándar y 7 con el Extended.
  - Hoy las únicas escrituras que hacen las tools son anotaciones (ADR-0013, principio 9 de CLAUDE.md). Ninguna tool cambia el perfil, aunque desde la Etapa 1 la base ya le permite a cada persona actualizar su zona horaria y su rango objetivo.

## Opciones

1. Que la rutina de Duet pase el intervalo como parámetro de `get_highlights`. No guarda nada, pero cada persona tiene que editar su rutina.
2. **Guardarlo en el perfil, con una tool para que la persona lo configure.** Cuando falta, el MCP pide preguntárselo.
3. Que la persona anote cada cambio a mano. Es más exacto, pero depende de que se acuerde.

## Decisión

**Opción 2.**

- Nueva columna `profiles.infusion_set_change_days smallint null`, con `check (between 1 and 7)`. `null` significa "no lo sabemos".
- La persona puede actualizar solo esa columna de su propio perfil (`grant update (infusion_set_change_days)`, más la política de update existente).
- Nueva tool `set_reminder_preferences(infusion_set_change_days)`, de escritura no destructiva e idempotente.
  - Su descripción exige preguntarle a la persona y no suponer el valor.
  - Aclara que es una preferencia en este servicio: **nunca toca la bomba ni CareLink, y no es una recomendación médica**. El intervalo lo definen el tipo de set y el equipo médico.
- `get_highlights`:
  - Con intervalo y un cambio de reservorio inferido, avisa desde 12 h antes del cambio que corresponde. Lo hace una vez por cambio (`set_change_due:<cambio inferido>`).
  - Deja de avisar si pasaron más de 2 días desde la fecha, porque probablemente la inferencia perdió un cambio.
  - Sin intervalo, agrega una nota que pide preguntarle a la persona cada cuántos días cambia el set y guardarlo.
- **Se amplía el ADR-0013:** las escrituras permitidas son las anotaciones propias **y las preferencias de recordatorio propias**. Siguen prohibidas las escrituras sobre la bomba y sobre CareLink, y ninguna tool cambia la configuración clínica (rango objetivo, dosis, ratios).

## Consecuencias

- Una migración nueva, con su test pgTAP, y la regeneración de tipos.
- **La inferencia puede fallar:**
  - si se cambia el reservorio sin cambiar el set, o al revés;
  - si el reservorio se rellena sin subir 20 unidades o más.

  El texto dice "inferido" y nunca usa tono de alarma.
- **Pendiente de verificar con datos reales:** que los saltos del reservorio coincidan con los cambios de set de la persona.
- Si la persona cambia de tipo de set, se lo dice a Claude y se actualiza con la misma tool.
