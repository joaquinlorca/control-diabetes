# ADR-0013 — Tools de escritura solo para anotaciones

- **Estado:** aceptado (2026-12-10)
- **Contexto:** para estudiar comidas ("tus últimas 5 pizzas"), ejercicio, estrés o enfermedad hace falta contexto que CareLink no trae. El principio de seguridad exige que la **bomba** sea siempre de solo lectura.

## Decisión

- El MCP expone tools de escritura **solo sobre tablas propias de anotaciones**:
  - `add_context_tag(kind, start, end?, note?)`;
  - `annotate_meal(time, description, carbs_estimate_g?, source: user|claude_vision)`;
  - `delete_annotation(id)`.
- **Ninguna tool escribe hacia CareLink ni hacia la bomba**, ni existe código capaz de hacerlo.
- Las tools de escritura se marcan `readOnlyHint: false` y `destructiveHint` cuando corresponde, para que el cliente pida confirmación.
- `carbs_estimate_g` se guarda y muestra como **estimación informativa**. Las salidas aclaran que no es una sugerencia de bolo.
- Tablas: `context_tags` y `meal_annotations`, con RLS por `user_id`, incluidas en el borrado de cuenta y en la retención.

## Consecuencias

- El principio 9 de `CLAUDE.md` se precisa: el producto es de solo lectura sobre la bomba y CareLink, y permite anotaciones propias del usuario.
- Las anotaciones son datos sensibles (por ejemplo, alcohol o enfermedad) y siguen las mismas reglas de logs y retención.
