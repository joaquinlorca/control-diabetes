# ADR-0014 — Proactividad vía Claude Duet

- **Estado:** aceptado (2026-12-10). Validado en la Etapa 0 (2026-12-11): Duet usa conectores MCP custom.
- **Contexto:**
  - Claude Duet (fuera de preview desde el 10-12-2026; disponible en Chile en Pro/Max/Ultra/Team) revisa las apps conectadas "cada algunas horas", entrega un brief matutino y ejecuta rutinas definidas por el usuario.
  - **No tiene API de push ni webhooks.** El spike 0001 confirmó que usa conectores custom.
  - Se quieren cuatro tipos de aviso: resumen de la noche o la mañana, patrones nuevos, progreso y logros, y logística.

## Opciones

1. **Modelo "pull":** el MCP expone `get_highlights` y Duet lo consulta en sus revisiones y rutinas.
2. Push propio (email, Telegram o Web Push) generado por nuestro backend.
3. Ambos.

## Decisión

**Opción 1. La opción 2 queda como plan B**, solo con plantillas y sin LLM, por si Duet no admite conectores custom.

- `get_highlights(since?: timestamp)` devuelve como máximo 5 insights. Cada uno trae `{id, category, priority, title, detail, suggested_question_for_doctor?, data_ref}`.
- Categorías: `night_summary`, `new_pattern`, `progress`, `logistics`.
- **Cálculo determinista** en `packages/analytics`, con umbrales y mínimos estadísticos. El LLM solo redacta.
- `insight_log (user_id, insight_key, first_seen_at, delivered_at)` evita repeticiones. Un insight se marca como entregado cuando lo devuelve `get_highlights`.
- **Nunca hay prioridad "urgente".** Ninguna salida usa lenguaje de alarma.
- Cada salida incluye: "Revisión periódica, no es un sistema de alertas. Para hipoglucemias usa las alarmas de tu bomba".
- Se documentan rutinas sugeridas para que el usuario las pegue en Duet. Si Duet lo soporta, también se publican skills o instrucciones.

## Consecuencias

- El sync en segundo plano cada 30 min (ADR-0004) basta, porque Duet revisa cada varias horas.
- `get_highlights` fuerza un sync si el dato tiene más de 30 min.
- Hay que probar el tono con casos reales: una noche mala, una buena semana, un sensor que vence.
