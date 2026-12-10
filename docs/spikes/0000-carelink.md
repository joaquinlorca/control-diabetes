# Spike 0000 — CareLink (Etapa 0)

> Estado: **en curso**. Se completa con los resultados de `spikes/carelink`.
> Solo forma de los datos; nunca valores reales.

## Verificado el 2026-12-10 (sin credenciales)

- **Chile → región EU.** La entrada `CL` del discovery v13 tiene `region: EU`.
- **Login Auth0 EU:**
  - Host: `carelink-login.minimed.eu`.
  - Cliente público: `client_secret` vacío.
  - Scope: `profile openid offline_access`.
  - Audience: `carepartner.patient.ous`.
  - `redirect_uri`: `com.medtronic.carepartner:/sso`, un esquema de la app móvil.
- **Endpoints:**
  - Datos de usuario y vínculos: `https://carelink.minimed.eu/api/carepartner/v2` (`/users/me`, `/links/patients`).
  - Datos de la bomba: `https://clcloud.minimed.eu/connect/carepartner/v13/display/message` (POST `{username, role, patientId}`).
- **Elegir paciente** (cuenta Care Partner con varios): se hace con `patientId = <username del paciente>` en el body. El upstream usa siempre el primero de `/links/patients`; elegir otro es trivial, porque solo cambia el body.
- **Desde una IP residencial en Chile:** config pública → 200; endpoints protegidos sin token → 401 en JSON, sin WAF ni bloqueo.
- **El upstream** (commit `a627bd9`, 2026-11-27) documenta dos cosas:
  - Un login nuevo de la misma cuenta invalida las sesiones anteriores, y la sesión vieja se entera en su próximo refresh, hasta 3 h después.
  - Si el refresh responde 400/401/403, la sesión murió y hay que hacer login de nuevo.

## Implicancias ya visibles

- **Estrategia B (copiar y pegar la URL):** técnicamente posible porque el cliente es público y el code exchange no tiene secreto. Pero obliga a usar DevTools, así que **no sirve para usuarios no técnicos**. Para ellos quedan la opción A (Care Partner) o una extensión de navegador o app que capture el redirect (evaluar en la Etapa 5).
- **La cuenta Care Partner del servicio no debe usarse en ningún celular,** o las sesiones se invalidarán entre sí.
- **Los seguidores deben ser del mismo país que el paciente** (según notas del upstream; ⚠️ no verificado), así que habría una cuenta de servicio por país.

## Pendiente (requiere una cuenta real)

| Prueba | Resultado |
|---|---|
| Login Auth0 con PKCE vía copiar/pegar | ⏳ |
| `/links/patients` y rol `CARE_PARTNER_OUS` | ⏳ |
| Inventario de campos de `/display/message` | ⏳ |
| TTL del access token y rotación del refresh | ⏳ |
| Supervivencia del refresh a 3–7 días | ⏳ |
| Alcance desde Vercel `gru1` (sin credenciales) | ⏳ |
| (Opcional) ¿Loguear la cuenta de paciente desconecta MiniMed Mobile? | ⏳ |
