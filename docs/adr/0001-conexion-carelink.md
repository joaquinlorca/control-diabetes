# ADR-0001 — Conexión a CareLink: Care Partner del servicio primero, refresh token del usuario después

- **Estado:** aceptado (2026-12-10), pendiente de validar en la Etapa 0
- **Contexto:** Medtronic no tiene API pública. El login es Auth0 + reCAPTCHA en un navegador, sin MFA. El refresh token se renueva solo, pero caduca tras ~7 días sin uso. Una cuenta Care Partner puede seguir como máximo 5 pacientes, y cada paciente puede tener como máximo 5 seguidores. El redirect de Auth0 apunta a la app móvil, por lo que una web no puede capturarlo directamente (hipótesis).

## Opciones

1. **A — Cuentas Care Partner del servicio.**
   - El paciente acepta una solicitud de seguimiento y puede revocarla cuando quiera. No comparte contraseñas.
   - El admin resuelve el captcha una vez por cuenta del servicio.
   - Escala en bloques de 5 pacientes por cuenta.
   - Riesgo de ToS.
2. **B — Login del usuario y captura de su refresh token cifrado.**
   - Escala por usuario.
   - Fricción alta en web: copiar y pegar una URL o usar un navegador remoto.
3. **A + B desde el inicio:** el doble de trabajo antes de validar el producto.

## Decisión

**A en la beta, B después.** El modelo de datos referencia una "credencial de fuente" genérica (`source_credentials`) con un `kind` (`carepartner_pool` | `user_token`), para que B se agregue sin migraciones grandes.

## Consecuencias

- Hay que operar un pool de unas 4 cuentas Care Partner, cada una con su propio login y sin MFA. Además, hay un paso manual: enviar la solicitud de seguimiento desde la app (salvo que el spike encuentre cómo automatizarlo).
- Las credenciales almacenadas pertenecen al servicio, no a los usuarios. Aun así van cifradas (ADR-0010).
- Si la cuenta seguidora no puede elegir paciente por API, se usa una cuenta por paciente.
- Revocar desde CareLink corta el acceso. El worker debe detectarlo y marcar la conexión como "revocada".
