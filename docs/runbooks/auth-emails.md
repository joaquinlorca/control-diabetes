# Correos de Supabase Auth (registro con contraseña)

Desde 2026-12-26 la web usa **correo + contraseña** (ADR-0006, actualización
2026-12-26). **Por ahora sin verificación de correo:** el registro deja la cuenta
activa al tiro. Para activarla más adelante, con SMTP propio: poner
`enable_confirmations = true` en `config.toml` y correr el script de abajo.

Supabase manda estos correos (la confirmación solo cuando se active):

| Plantilla | Cuándo | Enlace |
|---|---|---|
| `confirmation` | Registro en `/registro` | `/auth/confirm?token_hash=…&type=signup` → `/consentimiento` |
| `recovery` | `/recuperar` (olvidé mi contraseña) | `…&type=recovery` → `/nueva-clave` |
| `email_change` | Cambio de correo | `…&type=email_change` → `/cuenta` |
| `magic_link` | Ya no se usa en la web; se deja traducida | `…&type=magiclink` |
| `invite` | Invitación desde el dashboard | `…&type=invite` → `/nueva-clave` |
| `reauthentication` | Código para cambios sensibles | Código `{{ .Token }}` |

Las plantillas viven en `packages/db/supabase/templates/*.html` y los asuntos en
`packages/db/supabase/config.toml` (local y producción usan los mismos).

## Requisito: SMTP propio

En el plan Free, Supabase **no permite cambiar las plantillas** con su servidor de
correo por defecto, que además solo envía a miembros de la organización y 2
correos por hora. Primero hay que configurar SMTP propio (por ahora Gmail con
contraseña de aplicación; más adelante Resend con dominio propio):

Dashboard → Authentication → Emails → SMTP Settings:
- Host `smtp.gmail.com`, puerto `465`, usuario = la cuenta de Gmail,
  contraseña = contraseña de aplicación de Google (no la contraseña normal).
- Sender name `Glico`.
- Subir el límite de correos por hora (Authentication → Rate Limits).

Mientras no haya SMTP propio, los correos usan las plantillas por defecto de
Supabase (en inglés). `/auth/confirm` también acepta su formato (`?code=`), pero
ese enlace solo funciona en el mismo navegador donde se pidió.

## Subir plantillas y ajustes a producción

Con un token personal (https://supabase.com/dashboard/account/tokens):

```sh
SUPABASE_ACCESS_TOKEN=... python3 packages/db/scripts/push_auth_emails.py \
  --project jhyevoxzpqtuudrqwwtv --enable-signup
```

Sube todas las plantillas, el mínimo de contraseña (8) y la opción de confirmar
el correo según `enable_confirmations`. `--enable-signup` abre el registro. Sin
SMTP propio, usar `--templates ""` (el plan Free rechaza subir plantillas). Hacerlo **después** de desplegar la
web que tiene `/auth/confirm`; antes, los enlaces nuevos darían 404.
