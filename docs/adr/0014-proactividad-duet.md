# ADR-0014 — Proactividad vía Claude Duet

- **Estado:** aceptado (2026-12-10). Validado en la Etapa 0 (2026-12-11): Duet usa conectores MCP custom. Validado de nuevo hacia el 2026-12-17: una rutina matutina de Duet usa nuestro conector a diario, sin supervisión y con OAuth. Implementado en la Etapa 4 (2026-12-17, ver "Implementación").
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

## Implementación (2026-12-17, Etapa 4)

- **Plan B archivado.** La rutina diaria de Duet ya funciona con nuestro conector, así que no se construye el resumen por email.
- **Dónde vive cada cosa:**
  - `packages/analytics/src/highlights.ts` decide qué cuenta como novedad, con umbrales que son constantes con nombre, y en qué orden.
  - `packages/tools/src/highlight-tools.ts` redacta los textos en español y registra lo entregado.
- **Salida:** `{insight_key, category, priority, title, detail, suggested_question_for_doctor, data_ref, at}`.
  - El campo `id` del diseño original se llama `insight_key`: los tests de PHI no permiten una clave `id` en las salidas, y no es un ID interno sino una clave legible, por ejemplo `night:2026-12-17`.
  - `priority` es `high | normal | low` y solo indica el orden sugerido; nunca significa urgencia.
  - `data_ref` es `{tool, args}`: qué herramienta usar para ver el detalle.
- **Entradas:**
  - `since` (por defecto, las últimas 24 h) filtra por el momento al que se refiere cada novedad.
  - `include_delivered` repite lo ya contado (por ejemplo, "¿qué me dijiste esta mañana?"). En ese caso no marca nada como entregado.
- **Sin repeticiones:** cada novedad tiene una clave estable. Se entrega si no está en `insight_log`, o si su `repeatAfterDays` ya se cumplió.
  - Noche: `night:<fecha>`. No se repite.
  - Datos que no llegan: `data_gap:<última lectura>`. No se repite.
  - Conexión con CareLink: `sync:<estado>`. Se repite cada día mientras dure.
  - Sensor por terminar: `sensor_ending:<cambio de sensor inferido>`, una vez por sensor.
  - Reservorio bajo: `reservoir_low:<recarga inferida>`, una vez por recarga.
  - Batería baja: `pump_battery_low:<fecha>`.
  - Patrón: `pattern:<clave>`. Puede volver a contarse 28 días después de entregado, si sigue presente.
  - Logros: la clave incluye el hito, por ejemplo `progress:tir_streak:<inicio>:7`, así que cada hito se cuenta una vez.
- **Upsert en `insight_log`:** se hace con el JWT del usuario. `user_id` viene por defecto del llamador (RLS) y `delivered_at` se actualiza.
  - Si el registro falla, la tool igual responde y avisa que la novedad podría repetirse.
  - La tabla ya existía desde la Etapa 1; no hace falta migración. Su test pgTAP está en `packages/db/supabase/tests/09_insight_log.sql`.
- **Categorías y umbrales:**
  - `night_summary`: de 00:00 a 07:00 locales, la última noche ya terminada.
    - Incluye: promedio, TIR, episodios bajo el rango (consenso 2023), el tramo más largo sobre el rango, el hueco de datos más largo (≥ 60 min) y el % en SmartGuard estimado.
    - Sin lecturas, lo dice en vez de calcular.
  - `logistics`:
    - **Datos que no llegan:** la última lectura tiene ≥ 60 min.
    - **Conexión con CareLink:** `needs_relogin`, `error`, `revoked` o `paused`.
    - **Sensor:** quedan ≤ 24 h, según CareLink (⚠️ el significado exacto no está verificado).
    - **Reservorio:** quedan ≤ 30 unidades.
    - **Batería de la bomba:** ≤ 25 %.
    - Los datos del dispositivo solo se usan si tienen menos de 3 h.
  - `new_pattern`: los mismos patrones de `find_patterns` (30 días, n ≥ 5), solo los que tienen `status = pattern`.
  - `progress`, solo en positivo:
    - la última semana completa (lunes a domingo) con ≥ 5 puntos más de TIR que la anterior;
    - rachas de días completos con TIR ≥ 70 % (hitos 3, 7, 14 y 30);
    - noches seguidas sin bajas (hitos 7, 14 y 30).
    - Si la racha llega al inicio de los 35 días cargados, el texto dice "al menos".
- **Fuera de alcance, por falta de datos verificados:** los insumos en general. El recordatorio del cambio de set se agregó con el ADR-0024: usa el intervalo que da la persona y el último cambio de reservorio inferido.
- **Orden:**
  1. conexión con CareLink;
  2. datos que no llegan;
  3. noche con bajas;
  4. noche;
  5. sensor, reservorio y batería;
  6. patrones;
  7. logros.

  Como máximo 5 por llamada; el resto se cuenta en `more_available` y queda para la próxima revisión.
- **Sync previo:** si el dato tiene más de 30 min, la tool pide un sync con la misma RPC `mcp_touch` (ADR-0019) y espera hasta 12 s. La lógica es compartida con `get_current_status` (`touchAndSyncIfStale`).
- **Descargo:** la frase "Revisión periódica, no es un sistema de alertas…" va en el `disclaimer` de todas las salidas.
- **Guía para Duet:** prompt MCP `revision_de_la_manana` y rutinas sugeridas en `docs/duet.md`.
