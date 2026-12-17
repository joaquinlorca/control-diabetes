# ADR-0013 — Tools de escritura solo para anotaciones

- **Estado:** aceptado (2026-12-10)
- **Contexto:** para estudiar comidas ("tus últimas 5 pizzas"), ejercicio, estrés o enfermedad hace falta contexto que CareLink no trae. El principio de seguridad exige que la **bomba** sea siempre de solo lectura.

## Decisión

- El MCP expone tools de escritura **solo sobre tablas propias de anotaciones**:
  - `add_context_tag(kind, start, end?, note?)`;
  - `annotate_meal(time, description, carbs_estimate_g?, source: user|claude_vision)`;
  - `delete_annotation(annotation_ref)`;
  - `list_annotations(period?, type?)` (lectura, para encontrar la referencia).
- **Ninguna tool escribe hacia CareLink ni hacia la bomba**, ni existe código capaz de hacerlo.
- Las tools de escritura se marcan `readOnlyHint: false` y `destructiveHint` cuando corresponde, para que el cliente pida confirmación.
- `carbs_estimate_g` se guarda y muestra como **estimación informativa**. Las salidas aclaran que no es una sugerencia de bolo.
- Tablas: `context_tags` y `meal_annotations`, con RLS por `user_id`, incluidas en el borrado de cuenta y en la retención.

## Consecuencias

- El principio 9 de `CLAUDE.md` se precisa: el producto es de solo lectura sobre la bomba y CareLink, y permite anotaciones propias del usuario.
- Las anotaciones son datos sensibles (por ejemplo, alcohol o enfermedad) y siguen las mismas reglas de logs y retención.

## Actualización (2026-12-15, Etapa 3)

- **Referencias cortas en vez de IDs:** las salidas nunca exponen el UUID (principio 7). Cada anotación se identifica con `annotation_ref` = `m-` (comida) o `t-` (etiqueta) + los primeros 8 dígitos hex del UUID. `delete_annotation` busca por rango de UUID (`prefix-0000…` a `prefix-ffff…`) con RLS. Si la referencia coincidiera con más de una fila propia (improbable: 2³² combinaciones por usuario), no borra nada y pide usar `list_annotations`.
- **Columna nueva `meal_annotations.high_fat_protein boolean`** (nullable; migración `20261216045956_meal_fat_protein.sql`). Cuando es null, la clasificación grasa se infiere por palabras clave (ADR-0020).
- **Hora:** se acepta hora local `YYYY-MM-DDTHH:MM` (zona del perfil) o ISO con offset; como máximo 15 min en el futuro y un año en el pasado. El fin de una etiqueta puede estar en el futuro.
- **Asociación con la bomba:** al anotar una comida se busca el marcador MEAL más cercano (±60 min) y el bolo manual entre 30 min antes y 60 min después; la salida muestra gramos ingresados, bolo entregado y minutos entre comida y bolo. No se guarda el vínculo: se recalcula en cada lectura, así funciona aunque el marcador llegue en una sincronización posterior.
- **Anotaciones MCP:** `annotate_meal` y `add_context_tag` con `readOnlyHint: false`; `delete_annotation` además con `destructiveHint: true`. Todas con `openWorldHint: false`. Tests en `safety.test.ts` y `mcp-server.test.ts`; RLS en `08_annotations.sql` (pgTAP).

## Ampliación (2026-12-17)

- El ADR-0024 suma una segunda escritura propia: las **preferencias de recordatorio** (`set_reminder_preferences`, cada cuántos días la persona cambia el set). Sigue sin haber escrituras sobre la bomba ni sobre CareLink.
