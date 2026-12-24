# ADR-0025 — Onboarding automático (registro abierto y vínculo CareLink guiado)

- **Estado:** aceptado (2026-12-17). Abre la Etapa 5 del plan ("onboarding mínimo"). Complementa el ADR-0001 (conexión con CareLink) y cambia la fase del proyecto: de personal a experimental abierta, no comercial.
- **Contexto:** hoy todo es manual y pensado para un único usuario: el admin crea la cuenta y corre `login.py` y `link_account.py` por persona. Eso no escala ni a un grupo pequeño de amigos. Queremos que una persona con 780G se conecte sola: se registra con su correo, escribe su usuario de CareLink, aprueba una solicitud en MiniMed Mobile (guiada con capturas) y conecta Claude. Detalle en `docs/superpowers/specs/2026-12-17-onboarding-automatico-design.md`.

## Hechos de partida

- ✅ El vínculo en CareLink lo **inicia el cuidador** (Care Partner): envía una solicitud al usuario CareLink del paciente y el paciente la **aprueba en MiniMed Mobile** (observado al vincular `cp-01`, 2026-12-17).
- ✅ El `username` de `/links/patients` es el **nombre de usuario de CareLink, no el correo** (verificado el 2026-12-17: alias distinto del correo al que se envió la solicitud). El login de CareLink acepta usuario o correo y ofrece recuperar el usuario.
- ⚠️ El endpoint para **enviar** la solicitud no está documentado (upstream y xDrip solo usan `GET /links/patients`).
- ⚠️ Según el upstream, un login nuevo de una cuenta invalida sus sesiones anteriores. No se sabe si es por cliente o por cuenta; se asume lo peor.
- ⚠️ Límites de la guía oficial de EE.UU. (5 pacientes por Care Partner, 5 seguidores por paciente) sin verificar en EU/CL. Seguidor y paciente deben ser del mismo país (según notas del upstream, sin verificar).

## Opciones

1. **Semiautomático.** Registro, formulario, asignación de una cuenta del pool, detección y vínculo automáticos. El envío de la solicitud lo hace el admin a mano, en tandas. No requiere spike y todo lo construido sirve para la opción 2.
2. **Totalmente automático.** Igual, pero el worker envía la solicitud por API. Exige un spike para descubrir el endpoint (mitmproxy sobre CareLink Connect; riesgo de certificate pinning).
3. **Cuenta cuidador propia por usuario.** La persona haría el login de Auth0 y rescataría el `code` con DevTools; el re-login le tocaría a ella y abrir esa cuenta en su celular cortaría el worker.

## Decisión

**Opción 1, semiautomático.** La opción 2 queda para después, con un spike; el estado `request_sent` es el punto de cambio. La opción 3 se descarta.

- **Registro abierto** con magic link (`shouldCreateUser: true`), captcha anti-abuso (Turnstile) y rate limits de Auth revisados. Proyecto experimental, no comercial y sin promoción.
- **Flujo web guiado** en `/conectar`: consentimiento, usuario de CareLink, espera, aprobar en MiniMed Mobile (capturas) y conectar Claude (capturas).
- **Estados por usuario:** `queued`, `request_sent`, `linked`, `no_capacity` y `expired`, en `private.onboarding_requests`, con RPCs `security definer` que usan el JWT del usuario (sin service role).
- **Pool de cuentas Care Partner** con `display_name` y `capacity` (5 por defecto). La asignación elige la cuenta con cupo y menos ocupación.
- **Descubrimiento en el worker:** compara los `username` de `/links/patients` (normalizados) con los pendientes de esa cuenta y, si coinciden, crea el vínculo y lanza el primer sync. pg_cron lo dispara solo si hay onboardings en `request_sent`.
- **Admin:** scripts HMAC (`pending.py`, `mark_sent.py`, `link_account.py --relogin-only`) y un runbook. Nada de esto pasa por un agente.
- **Consentimiento v2** (`2026-12-v2`) con responsable, finalidad, base de licitud, transferencias internacionales y derechos (Ley 21.719), y `/terminos` reescrito. No es asesoría legal: el texto lo revisa el usuario.
- **Correo temporal:** SMTP de Gmail con contraseña de aplicación de una cuenta dedicada, configurado en Supabase Auth, porque el SMTP por defecto de Supabase solo envía a miembros del equipo. ⚠️ El límite diario de Gmail para este uso no está verificado. Después, Resend con dominio propio (ADR-0018).
- Sin cambios en los principios: sin contraseñas de CareLink, KEK solo en el worker, RLS en todo, sin PHI en logs ni en correos al admin, solo lectura sobre la bomba.

## Consecuencias

Riesgos aceptados (se revisan después):

- **Suplantación de vínculo.** Alguien podría escribir el nombre de usuario de otra persona; si esa persona aprueba la solicitud de "Glico", sus datos quedarían en la cuenta equivocada. Mitigaciones mínimas: un mismo `patient_username` no puede estar en dos onboardings ni vínculos a la vez (el segundo intento falla con `username_taken` y la persona ve un mensaje que la invita a escribir al contacto; no hay aviso automático al admin), y la persona solo aprueba solicitudes que espera.
- **`username_taken` como oráculo.** Una persona con sesión puede probar nombres de usuario de CareLink y saber si alguno ya es usuario de Glico (está en un onboarding o vínculo activo). Saber que alguien usa Glico es una inferencia sensible (tiene diabetes). Se acepta en la fase actual por el bajo volumen; el registro exige captcha y consentimiento. Mitigación futura posible: límite de intentos por usuario.
- **Acaparamiento (squatting).** Alguien puede reservar el nombre de usuario de otra persona y bloquearla (`username_taken`). Recuperación: la persona afectada escribe al contacto y el admin cancela la solicitud ajena a mano.
- **Corte de sync en cada tanda.** Enviar solicitudes desde el celular cierra la sesión del worker en esa cuenta: los vinculados a ella quedan sin datos hasta repetir el login (con captcha). `mark_sent` deja la cuenta en `relogin_expected`, que no dispara la alerta del ADR-0018 ni se muestra como error.
- **Envío por nombre de usuario por verificar** en la primera tanda. ⚠️ Se asume que CareLink Connect permite enviar la solicitud con el usuario; si exige correo, se agrega un campo "correo de tu cuenta CareLink" al formulario.
- **Trabajo manual del admin:** enviar las solicitudes pendientes en tanda, re-loguear la cuenta y crear cuentas nuevas del pool cuando se acerque el límite. Aviso por correo (solo conteos y etiquetas, sin usernames).
- **Obligaciones legales:** abrir a terceros activa la Ley 21.719 aunque no sea comercial. El derecho de acceso y portabilidad es manual por correo; la exportación automática queda fuera de alcance.
- **Alcance:** pool solo `CL`; el login con cuenta CareLink propia del usuario (opción B del ADR-0001) sigue pendiente.
- Tabla nueva con su test de RLS y de las RPCs; `delete_my_account` borra también la fila de onboarding (y agrega `pending_unfollows` si estaba en `request_sent`).

## Orden de despliegue

Aplica las migraciones **antes** de desplegar la web: `record_consent('2026-12-v2')` necesita que exista la fila de esa versión de consentimiento, y `/conectar` llama a RPCs nuevas. Si la web sale primero, el consentimiento v2 falla y nadie puede llegar a `/conectar`. Después despliega el worker y por último la web.
