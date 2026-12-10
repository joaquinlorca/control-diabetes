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
