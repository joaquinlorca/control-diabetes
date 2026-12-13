# Backups cifrados (ADR-0018)

- `age-recipient.txt`: **llave pública** `age` (empieza con `age1…`). Se puede publicar.
- La llave **privada** nunca entra al repo, ni a GitHub, ni a Vercel. Guárdala fuera de línea en dos lugares.

## Restaurar

```bash
aws s3 cp s3://$R2_BUCKET/<archivo>.dump.age . --endpoint-url https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com
age --decrypt -i <llave-privada> <archivo>.dump.age > restore.dump
pg_restore --no-owner --dbname "$DESTINO" restore.dump
shred -u restore.dump
```

El volcado trae los esquemas `public` y `private`. Las credenciales de CareLink van cifradas con la KEK, que no está en el backup. Para usarlas hay que tener la KEK del proyecto Vercel `worker`.

## Limitación conocida

El backup no incluye `auth.users`, porque el rol de solo lectura no tiene acceso a `auth`. Para restaurar en un proyecto nuevo, primero se recrean los usuarios de Auth con **los mismos IDs** (la Admin API de Supabase permite indicar el `id`) y después se corre `pg_restore`.
