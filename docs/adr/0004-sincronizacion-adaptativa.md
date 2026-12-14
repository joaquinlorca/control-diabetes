# ADR-0004 — Frecuencia de sincronización adaptativa

- **Estado:** aceptado (2026-12-10)
- **Contexto:** MiniMed Mobile sube datos cada ~5 min y la API devuelve ~24 h por llamada. Más llamadas implican más riesgo de rate limit o de llamar la atención de Medtronic, y más CPU de Hobby.

## Decisión

- pg_cron dispara cada 5 min. El worker sincroniza a un paciente solo si **le toca**:
  - **activo**: hubo una llamada al MCP en los últimos 20 min (columna `last_seen_at`, actualizada por el MCP) → cada 5 min;
  - **en segundo plano** → cada 30 min.
- Además, se fuerza una sincronización inmediata al llamar a `get_current_status` si el dato tiene más de 5 min, o a `get_highlights` si tiene más de 30 min (ADR-0014). Para esto, el proyecto `mcp` hace una llamada al worker con un secreto propio y limitada en frecuencia.
- Como cada llamada trae 24 h, sincronizar cada 30 min no pierde historial.
- El refresh token se renueva siempre, como máximo cada 30 min, así que nunca llega a caducar por los 7 días.

## Consecuencias

- Con 20 usuarios mayormente en segundo plano son ~1.000 llamadas al día.
- La lógica de "le toca" vive en el worker y se prueba con tests unitarios.
- La frescura del dato se muestra siempre en la UI ("hace 12 min").

## Actualización (2026-12-13, Etapa 1)

- La lógica de "le toca" vive en SQL (`private.due_links()`) y no en Python, para que pg_cron no despierte al worker cuando no hay nada que hacer (ADR-0016). Se prueba con pgTAP.
  - Margen de 30 s, para que un sync que terminó hace 4 min 45 s cuente como pendiente en el siguiente disparo.
  - Se excluyen los vínculos en estado `needs_relogin`, `revoked` o `paused`, y las cuentas con un lease vigente.
- El sync forzado desde el MCP (`get_current_status`, `get_highlights`) queda para la Etapa 2.

## Actualización (2026-12-13, Etapa 2)

- El sync forzado desde el MCP **no** usa un secreto MCP→worker. `apps/mcp` llama la RPC `public.mcp_touch()` con el JWT del usuario: registra `last_seen_at` y, si corresponde, marca el vínculo como pendiente y despierta al worker por pg_net. Detalle en el ADR-0019.
- `get_current_status` fuerza el sync si el último dato tiene más de 5 min, como máximo una vez cada 2 min por usuario.
