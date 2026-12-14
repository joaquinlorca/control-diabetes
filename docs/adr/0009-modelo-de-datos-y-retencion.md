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

## Actualización (2026-12-13, Etapa 1)

Precisiones del modelo, ya implementadas en las migraciones:

- `consent_records (user_id, version, accepted_at)` es de solo inserción, y `consent_versions` es el catálogo de versiones publicadas. `profiles` ya no guarda el consentimiento.
- `carelink_metric_snapshots (user_id, captured_at, time_in_range_pct, average_sg, below_pct, above_pct, source)` guarda las métricas de 24 h que entrega CareLink en cada sync (ADR-0015). ⚠️ El rango exacto de la ventana de CareLink no está verificado.
- `device_events (user_id, ts, kind[low_glucose_suspend|auto_mode_status|calibration], suspended?)` guarda los marcadores de la bomba que no son insulina ni comida. La forma de `AUTO_MODE_STATUS` sigue pendiente (spike 0000), así que por ahora se guarda solo el evento.
- `insulin_events.kind` ∈ {`auto_basal`, `auto_correction`, `manual_bolus`}.
  - `auto_basal` son los microbolos de `AUTO_BASAL_DELIVERY`.
  - Distinguir `meal_bolus` requiere cruzar con `meal_markers` y es análisis, así que se hace en `packages/analytics`.
- `sync_runs` va en `private` (no en `public`): tiene IDs internos de cuenta y no aporta nada al usuario. `sync_state` sigue en `public`, de solo lectura para el usuario (frescura del dato).
- **Retención de lecturas y eventos crudos de más de 1 año:** solo se borran los días que ya tienen su fila en `daily_summaries`. `daily_summaries` la llena `packages/analytics` (Etapa 2), para no duplicar cálculos en SQL. Mientras no exista la compactación, no se borra nada clínico. `pump_status_snapshots` y `carelink_metric_snapshots` se borran después de 1 año sin condición.
- `debug_payloads` **no se implementa** en esta etapa: no hace falta y evita persistir JSON crudo.
- **Borrado de cuenta:** CareLink es de solo lectura (ADR-0013), así que "dejar de seguir al paciente" queda como tarea manual del admin en `private.pending_unfollows`.

## Actualización (2026-12-13, Etapa 2)

- **`daily_summaries` queda fuera de la Etapa 2**, por decisión del usuario.
  - Las tools calculan las ventanas de varios días al vuelo desde `glucose_readings`, leyendo en páginas de 1.000 filas porque es el `max_rows` de PostgREST; 90 días son ~26.000 lecturas.
  - No bloquea nada: la retención no borra datos clínicos de días sin resumen, y el primer borrado posible es dentro de un año.
- Se retoma cuando haga falta: rendimiento con ventanas largas, varios usuarios, o antes de que se cumpla el primer año de datos. El cálculo seguirá en `packages/analytics` (`ANALYTICS_VERSION`).
