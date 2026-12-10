# ADR-0009 — Modelo de datos, histórico y retención

- **Estado:** aceptado (2026-12-10)
- **Contexto:** la API da ~24 h, así que el historial se construye guardando. Son ~105k lecturas de glucosa por persona al año. Supabase Free da 500 MB y no tiene backups. La Ley 21.719 exige minimización.

## Decisión

**Modelo normalizado** (`public`, con RLS por `user_id`):
- `profiles`: zona horaria, rango objetivo y consentimientos versionados.
- `glucose_readings (user_id, ts, mg_dl smallint, trend)`, con PK `(user_id, ts)`.
- `insulin_events (user_id, ts, kind[auto_correction|manual_bolus|meal_bolus|basal], units)`.
- `meal_markers`, `pump_status_snapshots` (insulina activa, modo SmartGuard, salidas, edad del sensor y del set) y `daily_summaries`.
- `sync_state` (por usuario: `last_seen_at`, `last_synced_at` y estado) y `sync_runs` (sin datos clínicos).

**Esquema `private`** (no expuesto por PostgREST, solo accesible con service role):
- `source_credentials` (cifrado, ADR-0010).
- `carepartner_accounts`.
- `user_source_links` (usuario ↔ paciente CareLink).

**Retención:**
- Lecturas y eventos crudos: **1 año**. Antes de borrarlos se compactan en `daily_summaries`, que se conservan mientras exista la cuenta.
- **El JSON crudo de CareLink no se guarda.** Como excepción, `debug_payloads` puede conservarlo 48 h, apagado por defecto.
- `sync_runs`: 30 días.
- La retención la ejecutan jobs de pg_cron.

**Borrado:** "Borrar mi cuenta" elimina en cascada todas las filas, las credenciales y el usuario de Auth, y pide dejar de seguir al paciente en CareLink.

**Backups:** una GitHub Action semanal hace `pg_dump`, lo cifra con `age` (llave pública en el repo, privada fuera) y lo sube a almacenamiento externo con retención de 4 semanas.

**Zona horaria:** todo se guarda en UTC (`timestamptz`). Los "días" se calculan con la zona del perfil.

## Consecuencias

- Estimado: ~10 MB por usuario al año. Con 20 usuarios caben varios años en Free.
- Los backups también contienen datos sensibles. Se tratan como producción y el borrado de cuenta queda pendiente en backups hasta que expiren (máx. 4 semanas); el aviso de privacidad lo informa.
