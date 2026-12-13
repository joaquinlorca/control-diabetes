# ADR-0002 — Dónde corre el worker de ingesta

- **Estado:** aceptado (2026-12-10)
- **Contexto:** hay que consultar CareLink cada 5-30 min. En Vercel Hobby, el cron corre solo una vez al día, así que no sirve. El worker debe estar separado del proyecto `mcp` y es el único que puede tener la llave de cifrado. El cliente es Python (ADR-0003). Las Edge Functions de Supabase solo corren TypeScript/Deno.

## Opciones

1. **pg_cron + pg_net → worker Python en un proyecto Vercel separado** ($0).
2. pg_cron → worker Python en Fly.io (~$2 al mes).
3. Edge Function de Supabase en TypeScript ($0, pero obliga a portar el cliente).
4. cron-job.org o QStash → endpoint dentro del proyecto `mcp` (rompe la separación).
5. GitHub Actions cada 5 min (poco fiable: puede retrasar o descartar ejecuciones).

## Decisión

**Opción 1.**
- pg_cron ejecuta cada 5 min `net.http_post` hacia `https://<worker>/sync`, con un header HMAC basado en un secreto guardado en Supabase Vault.
- `apps/worker` es **otro proyecto de Vercel**, con su propio dominio y variables de entorno: KEK, service role y secreto HMAC. Ninguna de ellas existe en el proyecto `mcp`.
- pg_net no espera la respuesta (fire-and-forget). El worker responde rápido y registra el resultado en `sync_runs`.

## Consecuencias

- Consume CPU activa de Hobby (4 h al mes). Esperar I/O no cuenta como CPU, pero hay que medirlo en la Etapa 1.
- El cron mantiene "activo" el proyecto Supabase (por verificar).
- **Plan B:** si Medtronic bloquea las IPs de Vercel o no alcanza la cuota, se mueve el mismo código a Fly.io sin tocar el disparador.
- El endpoint `/sync` tiene que ser idempotente y tolerar ejecuciones solapadas, con un lock por cuenta (`pg_try_advisory_lock` o una columna `locked_until`).

## Actualización (2026-12-13, Etapa 1)

- **Formato del HMAC de `/sync`:** header `X-Signature: t=<unix>,v1=<hex>`, donde `v1 = HMAC-SHA256(secreto, "<t>.<body>")`.
  - El worker rechaza firmas con `|ahora - t| > 300 s` (contra repeticiones) y compara en tiempo constante.
  - pg_cron calcula la firma con `extensions.hmac()` de pgcrypto y lee el secreto de Supabase Vault (`sync_hmac_secret`). La URL del worker también vive en Vault (`worker_sync_url`).
- **Alta de credenciales:** el endpoint `/admin/link` usa **otro** secreto HMAC (`ADMIN_HMAC_SECRET`), que no está en Supabase. Por él, el script de admin entrega el token recién obtenido y el worker lo cifra en el servidor, así que la KEK nunca sale de Vercel.
- **Llamadas solo cuando toca:** pg_cron llama a `/sync` solo si `private.due_links()` devuelve algo (ADR-0016).
- **Acceso a la base:** el worker usa el rol `carelink_worker` y no la service role (ADR-0016).
- **Región:** el proyecto `worker` corre en `gru1` (São Paulo), cerca de Supabase `sa-east-1`. ⚠️ Falta verificar que CareLink responde desde `gru1` (`/health/carelink`).
