# ADR-0016 — Acceso del worker a Postgres: rol propio por el pooler

- **Estado:** aceptado (2026-12-13)
- **Contexto:**
  - El worker necesita hacer en una sola transacción el lock por cuenta, el compare-and-swap del refresh token rotado (ADR-0010) y los upserts idempotentes de las lecturas.
  - La versión anterior de `CLAUDE.md` decía que el worker tenía la service role key. Esa llave salta RLS en **todas** las tablas, incluido `auth`, y da acceso a la Admin API de Supabase. Es mucho más poder del que el worker necesita.
  - Vercel no tiene IPv6 y la conexión directa de Supabase Free es solo IPv6. El pooler compartido (Supavisor) es IPv4.

## Opciones

1. **Service role por PostgREST**, con RPCs `security definer` para el CAS y el lock. Hay una llave todopoderosa en Vercel y cada operación compuesta requiere su RPC.
2. **Rol de Postgres propio (`carelink_worker`) por Supavisor en modo transacción (puerto 6543), con psycopg.** El rol tiene solo los permisos que necesita y las transacciones son normales.
3. Conexión directa (IPv6): no es alcanzable desde Vercel sin el add-on de IPv4, que es de pago.

## Decisión

**Opción 2.**

- El rol `carelink_worker` es `LOGIN NOINHERIT`, sin `BYPASSRLS` y sin acceso a `auth`.
  - En `public`, solo `SELECT/INSERT/UPDATE` sobre las tablas que llena el sync. Hay políticas RLS explícitas `TO carelink_worker`, así que salta a la vista en el esquema qué puede tocar.
  - En `private`, `SELECT/INSERT/UPDATE` sobre las credenciales, cuentas, vínculos y `sync_runs`. Nunca `DELETE`, salvo los jobs de retención, que corren como `postgres` en pg_cron.
- La contraseña del rol **no está en las migraciones**. La fija el admin con `ALTER ROLE ... PASSWORD` en el SQL editor de Supabase, y la cadena de conexión (`DATABASE_URL`) vive solo en las variables del proyecto Vercel `worker`.
- psycopg corre con `prepare_threshold=None`, porque el modo transacción de Supavisor no admite prepared statements.
- **Lock por cuenta:** se usa un lease en `private.carepartner_accounts (locked_until, lock_token)`, no `pg_advisory_lock`. En modo transacción, un advisory lock de sesión podría quedar retenido en otra conexión del pool. El lease caduca solo si el worker muere a mitad de camino.
- **"Le toca" en SQL:** la función `private.due_links()` decide qué vínculos sincronizar (ADR-0004). El job de pg_cron solo llama al worker si hay algo pendiente, y el worker usa la misma función para elegir qué sincroniza. Esto evita ~250 arranques en frío al día que no harían nada y ahorra CPU de Hobby. Tiene tests pgTAP.
- El proyecto `mcp` **no** tiene esta cadena de conexión: usa el JWT del usuario con RLS (ADR-0006).
- La service role key no la usa nadie en producción. Solo existe en el dashboard de Supabase.

## Consecuencias

- ✅ **Verificado (2026-12-13):** Supavisor acepta el rol propio con el usuario `carelink_worker.<project_ref>` en modo transacción (puerto 6543), desde Vercel `gru1`. Prueba de punta a punta: pg_net → `/sync` firmado → el worker consulta `private.due_links()` como `carelink_worker` → 200.
- Hay un secreto más que gestionar (`DATABASE_URL` del worker). Rotarlo es un `ALTER ROLE` más un cambio de variable en Vercel.
- `CLAUDE.md` se actualiza para decir "rol `carelink_worker`" en vez de "service role".
