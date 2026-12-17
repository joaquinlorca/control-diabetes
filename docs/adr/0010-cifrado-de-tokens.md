# ADR-0010 — Cifrado de tokens de CareLink

- **Estado:** aceptado (2026-12-10), decidido por el arquitecto (corregible)

## Opciones

1. **Envelope AES-256-GCM con la KEK en las variables de entorno del proyecto worker:** $0.
2. AWS KMS (~$1 al mes) o GCP KMS (<$0,10 al mes): mejor rotación y auditoría.
3. Supabase Vault: la clave raíz la custodia Supabase y queda en el mismo proveedor que los datos, lo que no cumple el principio de que "la llave no esté donde está la base".

## Decisión

**Opción 1 en la beta, con migración a la opción 2 antes de abrir la beta a más usuarios.**
- Cada credencial tiene su propia DEK aleatoria. La DEK se cifra con la KEK (que lleva `kek_version`) y el token con la DEK. Se guarda `{ciphertext, nonce, wrapped_dek, kek_version}` en `private.source_credentials`.
- La KEK **solo** existe en el proyecto Vercel `worker`. Ni el proyecto `mcp` ni Supabase la tienen.
- La interfaz `KeyProvider` permite cambiar a KMS sin tocar el esquema.

## Consecuencias

- Para rotar se agrega una nueva `kek_version` y se re-envuelven las DEKs con un script.
- Ni los tokens ni los payloads se registran en logs. El logger del worker tiene una lista de campos permitidos y elimina todo lo demás.
- **El refresh token rota en cada renovación** (verificado en la Etapa 0). Por eso:
  - después de cada renovación, el worker re-cifra y guarda el token nuevo **antes** de seguir con el sync; si no lo guarda, la próxima renovación falla;
  - la escritura es condicional sobre una columna `version` (compare-and-swap), y un lock por cuenta impide que dos syncs renueven a la vez;
  - si la renovación es rechazada, la credencial pasa a `needs_relogin` y no se reintenta.

## Operación: secretos del worker

Los secretos se generan y se cargan **en la terminal del admin**, nunca a través de un agente ni en el repo, y sin imprimir valores (por ejemplo, `openssl rand` redirigido a un archivo `chmod 600` fuera del repo y `vercel env add <NOMBRE> production --sensitive < archivo`).

| Secreto | Dónde vive |
|---|---|
| `KEK_V1` (32 bytes en base64) y `KEK_CURRENT_VERSION` | Proyecto Vercel `worker`, más una copia fuera de línea en el gestor de contraseñas: sin ella no se pueden descifrar los tokens guardados. |
| `SYNC_HMAC_SECRET` | Proyecto Vercel `worker` y Supabase Vault (`sync_hmac_secret`, lo usa pg_cron para firmar `/sync`). |
| `ADMIN_HMAC_SECRET` | Proyecto Vercel `worker`. Lo pide `apps/worker/scripts/link_account.py` (desde el entorno o en un prompt oculto). |
| `DATABASE_URL` | Proyecto Vercel `worker`: rol `carelink_worker` por el pooler de transacciones (ADR-0016). La contraseña se fija con `alter role carelink_worker with password …` en el SQL Editor. |
| Contraseña de `backup_reader` | `alter role backup_reader …` en Supabase y el secreto `BACKUP_DATABASE_URL` del entorno `backup` de GitHub (ADR-0018). |

Para rotar un secreto se genera uno nuevo, se carga en los mismos lugares y se redespliega el worker. Para rotar la KEK, ver las consecuencias de arriba.
