# ADR-0026 — Desconectar CareLink sin borrar la cuenta

- **Estado:** aceptado (2026-12-26). Complementa el ADR-0025 (onboarding automático).
- **Contexto:** hasta ahora, la única forma de cortar la conexión con CareLink era borrar la cuenta completa. Además, una solicitud ya enviada (`request_sent`) no se podía cancelar desde la web: había que escribir al contacto o esperar los 14 días. Queremos que la persona pueda desconectar su CareLink desde Mi cuenta → Conexión con CareLink y volver a conectarse cuando quiera.

## Opciones

1. **Marcar el vínculo como `revoked`.** Es simple, pero el nombre de usuario de CareLink queda guardado sin uso, lo que va contra los datos mínimos (ADR-0009).
2. **Borrar el vínculo y la solicitud, y encolar el unfollow.** Funciona igual que `delete_my_account`, pero conserva la cuenta y los datos ya sincronizados.
3. **Borrar también los datos sincronizados.** Eso ya lo hace "borrar mi cuenta". Duplicarlo confunde.

## Decisión

**Opción 2.** Nueva RPC `public.disconnect_my_carelink()`: `security definer`, solo para la web (rechaza tokens OAuth con `web_only`) y con el JWT del usuario.

- Borra la fila de `private.user_source_links` del usuario y su `private.onboarding_requests`, en cualquier estado. Así también se puede cancelar una solicitud ya enviada.
- Encola en `private.pending_unfollows` el vínculo con la cuenta del pool, o la solicitud enviada que el paciente todavía podría aprobar.
- Si la credencial es propia del usuario (`user_token`), la borra: sin vínculo, esos tokens no sirven.
- Deja `public.sync_state` en `revoked`. Un vínculo nuevo lo devuelve a `pending`, como ya hace el worker.
- **Conserva los datos sincronizados**, sujetos a la política de retención. Para borrarlos está "borrar mi cuenta y todos mis datos".
- Las tools agregan la nota `carelinkDisconnected` cuando `sync_state` está en `revoked`, con los pasos para volver a conectarse. Nunca incluyen el nombre de usuario.

## Consecuencias

- El admin deja de seguir al paciente en CareLink Connect a mano. El aviso `unmatched_patients` del worker ya lo detecta, porque el paciente deja de coincidir con cualquier vínculo o solicitud.
- Si el paciente aprueba una solicitud cancelada, el worker no crea vínculo porque ya no hay solicitud. Ese paciente aparece como `unmatched_patients`.
- Test pgTAP: `packages/db/supabase/tests/12_disconnect_carelink.sql`.
