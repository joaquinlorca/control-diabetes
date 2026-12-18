# Usar Glico con Claude Duet

Claude Duet revisa las apps conectadas cada algunas horas, hace un brief matutino y ejecuta las rutinas que le pidas. No recibe avisos: es Duet el que consulta el conector (ADR-0014). Por eso **no es un sistema de alertas**. Para hipoglucemias están las alarmas de la bomba.

## Requisitos

- El conector de Glico agregado en Claude (Configuración → Conectores) y autorizado. En las rutinas, usa el nombre con que lo agregaste (abajo dice "Glico").
- Duet activo (planes Pro, Max, Ultra o Team).

## La herramienta para Duet: `get_highlights`

Devuelve hasta 5 novedades, cada una **una sola vez**:

| Categoría | Qué cuenta |
|---|---|
| `night_summary` | La noche de 00:00 a 07:00: promedio, tiempo en rango, bajas, el tramo más alto, huecos de datos y SmartGuard |
| `logistics` | Datos que no llegan, sensor por terminar, cambio de set (cánula), reservorio o batería bajos, conexión con CareLink |
| `new_pattern` | Patrones de los últimos 30 días con al menos 5 observaciones (vuelven a contarse a los 28 días si siguen) |
| `progress` | Rachas de días en rango, noches sin bajas y semanas que mejoraron |

Si no hay nada nuevo, la lista viene vacía, y Duet debería decirlo en una línea o no decir nada.

## Sensor y cambio de set

- **Sensor:** CareLink informa cuánto le queda. Cuando faltan 24 h o menos, `get_highlights` lo avisa una vez por sensor. No hay que configurar nada.
- **Set (cánula):** la bomba no informa el cambio de set, así que se infiere del último cambio de reservorio. Para saber cuándo toca, el servicio necesita saber cada cuántos días lo cambias (por ejemplo, 3 con sets estándar o 7 con el Extended).
  - La primera vez, Claude te lo pregunta y lo guarda con `set_reminder_preferences`. Es una preferencia tuya en este servicio: nunca se escribe en la bomba.
  - Después, el aviso llega desde unas 12 h antes del cambio y una sola vez por cambio.
  - Si cambias el reservorio y el set por separado, el aviso puede no calzar.
  - Si preguntas "¿cuándo me toca cambiar el set?", `get_current_status` muestra el último cambio (inferido) y el próximo.

## Rutinas sugeridas

Pégalas en Duet tal cual o ajústalas.

**Cada mañana**

> Cada día a las 8:00, usa el conector Glico con la herramienta get_highlights y cuéntame en pocas líneas, sin tono de alarma, cómo estuvo mi noche y las novedades: primero lo práctico (datos que no llegan, sensor, cambio de set, reservorio, batería), después patrones y logros. Si una novedad trae una pregunta para el médico, ofrécemela. Si no hay novedades, dímelo en una línea. Nunca me sugieras dosis ni cambios en la bomba.

También sirve el prompt del conector **"Revisión de la mañana"** (`revision_de_la_manana`).

**Cada lunes**

> Cada lunes a las 8:30, usa get_weekly_report del conector Glico y resume mi semana anterior comparada con la previa: qué mejoró, qué no y una pregunta para mi equipo médico si algo lo merece.

**Revisiones durante el día** (opcional)

> En tus revisiones de la tarde, si get_highlights trae algo de logística (datos que no llegan, sensor por terminar), cuéntamelo brevemente.

## Si quiero volver a ver lo que me contó

Pídele "¿qué me contaste esta mañana?". Duet puede llamar `get_highlights` con `include_delivered: true`, que repite las novedades sin marcarlas de nuevo.

## Límites

- Nunca recomienda dosis, unidades, ratios, factor de sensibilidad, objetivos ni cambios en la configuración de la bomba.
- Los textos de sensor, reservorio y batería son logística, no indicaciones médicas. La duración restante del sensor viene de CareLink y su significado exacto no está verificado.
- El cambio de set es inferido del reservorio (ADR-0024).
