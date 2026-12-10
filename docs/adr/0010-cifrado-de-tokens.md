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
