# ADR-0019 — Sync bajo demanda desde el MCP: una RPC y pg_net, sin secretos en `apps/mcp`

- **Estado:** aceptado (2026-12-13, Etapa 2)
- **Contexto:**
  - El ADR-0004 pide dos cosas al MCP: registrar actividad (`sync_state.last_seen_at`, que acelera el sync a cada 5 min) y forzar un sync cuando `get_current_status` encuentra datos de más de 5 min.
  - El ADR-0004 decía que, para forzar el sync, `apps/mcp` llamaría al worker "con un secreto propio".
  - En la Etapa 1, el rol `authenticated` quedó solo con `SELECT` sobre `sync_state`, así que el MCP no puede escribir `last_seen_at`.
  - `/sync` del worker procesa todos los vínculos que devuelve `private.due_links()`. No hay sync por usuario.
  - La base ya tiene la URL del worker y el secreto HMAC en Vault, y `private.trigger_sync()` ya firma y envía la llamada por pg_net (ADR-0002).

## Opciones

1. **Secreto MCP→worker:** `apps/mcp` firma una llamada a un endpoint nuevo del worker. Suma un secreto en el proyecto `mcp`, un endpoint nuevo y un límite de frecuencia que habría que guardar en algún lado.
2. **Una RPC `security definer` que llama el MCP con el JWT del usuario:** marca el vínculo como pendiente y despierta al worker con `private.trigger_sync()`. El límite de frecuencia vive en SQL.
3. Que el MCP solo registre actividad y esperar al siguiente disparo de pg_cron (hasta 5 min).

## Decisión

**Opción 2.**

- Columna nueva `public.sync_state.sync_requested_at`, que solo escribe la RPC. El rol `authenticated` sigue sin permiso de escritura directa sobre `sync_state`.
- `public.mcp_touch(p_request_sync boolean)`, ejecutable solo por `authenticated`:
  - siempre actualiza `last_seen_at` del usuario que llama (`app.current_user_id()`);
  - si `p_request_sync` es verdadero, marca `sync_requested_at = now()` y llama a `private.trigger_sync()`, solo si se cumple todo esto:
    - el estado no es `needs_relogin`, `revoked` ni `paused`;
    - el usuario tiene un vínculo activo;
    - no hubo otra solicitud en los últimos 2 minutos.
  - Devuelve solo metadatos del sync (`requested`, `status`, `last_synced_at`), nunca datos clínicos.
- `private.due_links()` considera pendiente un vínculo si `sync_requested_at > last_attempt_at`. Sigue respetando el lease por cuenta y los estados excluidos.
- pg_net envía la llamada después del commit, así que cuando el worker consulta `due_links()` ya ve la solicitud.
- `get_current_status`:
  - pide el sync si el último dato tiene más de 5 min y no hubo un sync en los últimos 2 min;
  - después consulta `sync_state.last_synced_at` cada 1,5 s, durante 12 s como máximo;
  - si no hay dato nuevo, responde con el que tiene e indica su antigüedad, sin lenguaje de alarma.
- Todas las tools llaman `mcp_touch(false)` para registrar actividad. Si la llamada falla, la tool igual responde.

## Consecuencias

- `apps/mcp` sigue sin ningún secreto del worker ni de la base: solo tiene el JWT del usuario y la publishable key (ADR-0016).
- El límite de frecuencia es por usuario y vive en la base. Con un único usuario de prueba, la carga sobre CareLink queda acotada a 1 sync forzado cada 2 min como máximo.
- Si el lease de la cuenta está tomado, el sync forzado queda pendiente y lo toma el siguiente disparo de pg_cron.
- Tests: pgTAP en `packages/db/supabase/tests/07_mcp_touch.sql` (permisos, límite de frecuencia, aislamiento entre usuarios, `due_links()` y `needs_relogin`) y tests unitarios de `get_current_status` en `packages/tools`.
- ⚠️ No verificado: cuánto tarda un sync real de punta a punta. Si suele tardar más de 12 s, el usuario verá el dato anterior con su antigüedad y el nuevo aparecerá en la siguiente consulta.
- `get_highlights` (Etapa 4) reutilizará la misma RPC con un umbral de 30 min.
