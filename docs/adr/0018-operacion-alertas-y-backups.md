# ADR-0018 — Operación: alertas al admin y backups

- **Estado:** aceptado (2026-12-13)
- **Contexto:**
  - El plan pide una alerta al admin tras 3 fallos seguidos de sync y un backup semanal cifrado (ADR-0009).
  - Supabase Free no tiene backups.
  - El repo es público, así que los artifacts de GitHub Actions no sirven para guardar backups.
  - Esto **no** es un sistema de alertas clínicas (ADR-0014). Solo avisa al admin de problemas técnicos.

## Opciones (alertas)

1. **Resend desde el worker** (API HTTP, plan gratis).
2. Una GitHub Action horaria que revisa la frescura del dato y deja que GitHub avise por email cuando falla.
3. SMTP de Supabase Auth: solo sirve para emails de autenticación.

## Opciones (backups)

1. **Cloudflare R2** (10 GB gratis, regla de ciclo de vida).
2. Un repo privado de GitHub.
3. Artifacts del repo público: descartado, porque cualquiera los ve aunque vayan cifrados.

## Decisión

**Alertas: opción 1 (Resend).**

- El worker manda el email cuando una cuenta llega a **3 fallos seguidos**, y cuando pasa a `needs_relogin`. Se manda una sola vez por episodio (`last_alerted_at`), y el contador vuelve a 0 al primer sync exitoso.
- **El contenido no tiene PHI:** solo la etiqueta de la cuenta (por ejemplo `cp-01`), el código de error y la hora. Nada de glucosas, nombres ni emails de pacientes.
- `RESEND_API_KEY` y `ADMIN_EMAIL` viven solo en el proyecto Vercel `worker`. Se envía desde `onboarding@resend.dev`.
- ⚠️ **No verificado:** que sin dominio propio Resend solo permita enviar al email dueño de la cuenta, y su límite exacto de envíos gratis. Para avisar solo al admin basta.

**Backups: opción 1 (Cloudflare R2).**

- La GitHub Action semanal `backup.yml`:
  1. corre `pg_dump` 17 con un rol de solo lectura (`backup_reader`) por el pooler en modo sesión;
  2. cifra con `age` usando la **llave pública** (`ops/backup/age-recipient.txt`, en el repo);
  3. sube el archivo a un bucket R2 privado.
- La llave privada `age` nunca está en GitHub ni en Vercel: la guarda el admin fuera de línea.
- La retención de 28 días la hace una regla de ciclo de vida del bucket.
- Secretos en GitHub Actions: `BACKUP_DATABASE_URL` (rol de solo lectura), `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` y `R2_BUCKET`. El token de R2 se limita a escribir en ese bucket.
- El volcado incluye los esquemas `public` y `private`. Las credenciales de `private` ya van cifradas con la KEK, que no está en el backup.

## Consecuencias

- Si el worker entero no corre (despliegue roto), nadie manda la alerta. Queda pendiente un "dead man's switch", por ejemplo un chequeo de frescura en la misma Action semanal.
- Un borrado de cuenta sigue presente en los backups hasta 28 días (ADR-0009).
- Restaurar requiere la llave privada `age`. Sin ella, el backup no sirve: el admin debe guardarla en dos lugares.
