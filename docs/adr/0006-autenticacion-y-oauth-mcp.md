# ADR-0006 — Identidad y OAuth del MCP: Supabase Auth + Supabase OAuth 2.1 Server

- **Estado:** aceptado (2026-12-10)
- **Contexto:** el MCP necesita OAuth 2.1 con PKCE y registro de clientes. La spec MCP 2026-07-28 prefiere **CIMD** y deja DCR deprecado pero vigente. Claude.ai acepta CIMD, DCR o un client ID propio. Queremos que RLS proteja las consultas del MCP con el JWT del usuario.

## Opciones

1. **Supabase OAuth 2.1 Server (beta, todos los planes):** PKCE + DCR, consentimiento propio y tokens JWT de Supabase, así que RLS funciona de forma nativa. No consta que soporte CIMD.
2. WorkOS AuthKit en web y MCP, con Supabase third-party auth: tiene CIMD y DCR, pero suma un segundo proveedor y ~$0,003 por MAU en Supabase.
3. Supabase Auth en la web y AuthKit Standalone Connect para el MCP: el MCP quedaría fuera de RLS.
4. Better Auth: habría que reemplazar Supabase Auth.

## Decisión

**Opción 1.**
- Login en la mini web de `apps/mcp` (ADR-0012): magic link por email, con Google opcional. Se usa desde la fase personal.
- MCP: el OAuth Server con DCR activado y una página `/oauth/consent` en español dentro de `apps/mcp`.
- El MCP valida el JWT con JWKS (`withMcpAuth` de mcp-handler) y consulta Supabase **con ese mismo JWT**, así que RLS aplica.

## Consecuencias

- Es la dependencia de una feature en beta.
- **Plan B documentado:** la opción 2 si aparecen bugs bloqueantes o si un cliente clave exige CIMD. El esquema usa `auth.uid()` en RLS mediante una función envoltorio `app.current_user_id()` para facilitar ese cambio.
- La revocación de conexiones MCP se muestra en "Conexiones activas".
- Si Supabase añade CIMD, se activa.

## Implementación (2026-12-13, Etapa 2)

Verificado en la documentación de Supabase (OAuth 2.1 Server, beta) y en `@supabase/auth-js` 2.120:

- **Endpoints:** autorización `/auth/v1/oauth/authorize`, token `/auth/v1/oauth/token`, JWKS `/auth/v1/.well-known/jwks.json` y discovery RFC 8414 en `/.well-known/oauth-authorization-server/auth/v1`. El issuer es `https://<ref>.supabase.co/auth/v1`.
- **Access token:** es un JWT normal de Supabase (`aud = authenticated`, `role = authenticated`, `sub` = usuario) con un claim extra, `client_id`. Tiene el mismo acceso que una sesión: RLS es lo que limita.
- **Llaves de firma:** el proyecto ya firma con ES256 (JWKS público verificado). El MCP valida localmente con `jose`, sin el secreto JWT.
- **API de la página de consentimiento:** `supabase.auth.oauth.getAuthorizationDetails / approveAuthorization / denyAuthorization`. Para `/conexiones`: `listGrants / revokeGrant`. Como el access token es un JWT que sigue siendo válido hasta que expira, `/api/mcp` además consulta `GET /auth/v1/user` en cada llamada: tras revocar, la sesión ya no existe y la siguiente llamada recibe 401 (actualización 2026-12-26).
- **Scopes:** solo `openid`, `email`, `profile` y `phone`. No hay scopes propios, así que el permiso efectivo lo dan RLS y las tools de solo lectura.

Decisiones de implementación:

- `/api/mcp` solo acepta tokens con `client_id` (emitidos a un cliente OAuth), firmados con el JWKS del proyecto, del issuer correcto, `aud = authenticated`, `role = authenticated` y usuario no anónimo. Un token de sesión de la mini web no sirve en el MCP. Hay tests con llaves sintéticas.
- `withMcpAuth` responde 401 con `resource_metadata` apuntando a `/.well-known/oauth-protected-resource/api/mcp` (RFC 9728). También se publican `/.well-known/oauth-protected-resource` y una copia de la metadata del servidor de autorización en `/.well-known/oauth-authorization-server`, para clientes de la época 2025-03.
- Flujo de `/oauth/consent`:
  1. si no hay sesión, envía a `/login` y guarda el destino en una cookie `httpOnly` de 15 min, para no agregar query strings a la lista de redirect URLs de Supabase;
  2. si falta el consentimiento versionado, envía a `/consentimiento`;
  3. después muestra la pantalla de autorización en español.
- `/conexiones` lista y revoca autorizaciones.
- **DCR:** se activa en el panel de Supabase (Authentication → OAuth Server), con la ruta de autorización `/oauth/consent` y el Site URL apuntando al proyecto `mcp`. Es una acción manual del admin.
- ⚠️ No verificado todavía: que Claude.ai complete el flujo con DCR contra el OAuth Server de Supabase. Se prueba al conectar el conector (aceptación de la Etapa 2).
- **Endurecimiento:** como el token OAuth tiene los mismos derechos que una sesión, `delete_my_account()` y `record_consent()` rechazan llamadas con `client_id` (función `app.is_oauth_client()`, migración `20261214004141`). Así, ni un conector ni quien obtenga su token puede borrar la cuenta ni aceptar el consentimiento en nombre de la persona: ambas acciones son solo web. Hay tests pgTAP. Las escrituras de anotaciones (Etapa 3) sí se permitirán desde el conector (ADR-0013).

## Actualización 2026-12-26: correo + contraseña

La web deja el enlace mágico y pasa a **correo + contraseña** (`/registro`, `/login`, `/recuperar`, `/nueva-clave`). Motivo: el enlace mágico obliga a abrir el correo en cada inicio de sesión y falla si se abre en otro navegador. Contraseña mínima de 8 caracteres (Supabase Auth la guarda con bcrypt; nosotros nunca la vemos ni la registramos). Todos los correos aterrizan en `/auth/confirm`, que verifica `token_hash` + `type` (funciona en cualquier navegador) y también acepta el `code` PKCE de las plantillas por defecto. Las plantillas en español están en `packages/db/supabase/templates`; en el plan Free solo se pueden subir con SMTP propio (`docs/runbooks/auth-emails.md`). Los usuarios que entraban con enlace crean su contraseña desde "¿Olvidaste tu contraseña?".

**Por ahora sin verificación de correo** (decisión del 2026-12-26): al registrarse la cuenta queda activa y con sesión iniciada (`mailer_autoconfirm = true`), porque sin SMTP propio Supabase no envía correos a personas de fuera de la organización. Riesgo aceptado: alguien puede registrarse con un correo ajeno (no obtiene datos de nadie: solo vincula el CareLink cuyo usuario escriba, ADR-0025) y `/registro` revela si un correo ya tiene cuenta. La verificación se activa más adelante con SMTP propio, cambiando `enable_confirmations` y subiendo la configuración con `push_auth_emails.py`; la web ya maneja ambos casos. "¿Olvidaste tu contraseña?" depende del correo, así que tampoco llega a personas de fuera hasta tener SMTP.

