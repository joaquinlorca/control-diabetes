# ADR-0001 — Conexión a CareLink: Care Partner del servicio primero, refresh token del usuario después

- **Estado:** aceptado (2026-12-10). Validado en la Etapa 0 (2026-12-13), ver [spike 0000](../spikes/0000-carelink.md).
- **Contexto:** Medtronic no tiene API pública. El login es Auth0 + reCAPTCHA en un navegador, sin MFA. El refresh token se renueva solo; según el upstream caduca tras ~7 días sin uso (no medido: en la Etapa 0 sobrevivió al menos ~49 h sin uso). Una cuenta Care Partner puede seguir como máximo 5 pacientes, y cada paciente puede tener como máximo 5 seguidores. El redirect de Auth0 apunta a la app móvil, por lo que una web no puede capturarlo directamente (hipótesis).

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

## Resultados de la Etapa 0

- **A funciona desde Chile:** una cuenta Care Partner (país CL, sin MFA) lee las últimas 24 h del paciente. El paciente se elige por API con `patientId = username` de `/links/patients`, así que una cuenta puede seguir a varios pacientes.
- **El login se hace con copiar y pegar la URL de redirect, con PKCE.** No hace falta Selenium. El admin lo hace una vez por cuenta del servicio. Esto también confirma que B es técnicamente posible, pero con demasiada fricción para usuarios no técnicos.
- **El refresh token rota en cada renovación** y sobrevivió al menos ~49 h sin uso. El access token dura 3 h.
- **No se sabe si hay un vencimiento absoluto** (por ejemplo, volver a loguearse cada N días aunque se use). El worker lo detecta: si CareLink rechaza la renovación (401/403), marca la conexión como `needs_relogin`, deja de reintentar y avisa al admin.
- Según el upstream, un login nuevo invalida las sesiones anteriores de esa cuenta. Por eso la cuenta del servicio no se abre en ningún celular ni en dos procesos a la vez.

## Actualización 2026-12-17

- **El cuidador inicia la solicitud.** El vínculo lo envía la cuenta Care Partner al usuario CareLink del paciente, y el paciente la aprueba en MiniMed Mobile (observado al vincular `cp-01`). El endpoint para enviar la solicitud sigue sin documentarse: por ahora la envía el admin a mano (ADR-0025).
- **`username` ≠ correo.** El `username` de `/links/patients` es el nombre de usuario de CareLink, no el correo al que se envió la solicitud. Se empareja por igualdad exacta (normalizada) con ese valor.
