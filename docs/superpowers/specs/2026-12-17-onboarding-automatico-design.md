# Diseño — Onboarding automático (registro abierto + vínculo CareLink guiado)

> Estado: borrador (2026-12-17). Corresponde a la Etapa 5 del plan ("onboarding mínimo").
> Requiere un ADR nuevo (ADR-0025) antes de implementar (CLAUDE.md).

## 1. Intención

Que una persona con 780G pueda conectarse **sola y rápido**: se registra con su correo, escribe su usuario de CareLink, aprueba una solicitud en MiniMed Mobile (guiada con capturas) y conecta Claude. El admin no crea cuentas ni corre `link_account.py` por usuario.

**Por qué:** hoy todo es manual y pensado para un único usuario (cuenta creada por el admin, `login.py` + `link_account.py` por persona). Eso no escala ni a un grupo pequeño de amigos.

## 2. Hechos de partida

- El vínculo en CareLink lo **inicia el cuidador** (Care Partner): envía una solicitud al usuario CareLink del paciente y el paciente la **aprueba en MiniMed Mobile** (observado por el usuario al vincular `cp-01`, 2026-12-17).
- El endpoint de API para **enviar** esa solicitud no está documentado (upstream y xDrip solo usan `GET /links/patients`). Por eso, en esta versión la solicitud la envía el admin a mano.
- Según el upstream, un login nuevo de una cuenta invalida sus sesiones anteriores. Si el admin abre una cuenta del pool en el celular para enviar solicitudes, el worker pierde la sesión y hay que repetir `login.py` (con captcha) para esa cuenta. ⚠️ No verificado si es por cliente o por cuenta; se asume lo peor.
- Límites (guía oficial de EE.UU., ⚠️ sin verificar en EU/CL): 5 pacientes por Care Partner y 5 seguidores por paciente. Seguidor y paciente deben ser del mismo país (⚠️ según notas del upstream).
- `private.user_source_links` ya guarda `patient_username` en claro. `link_account` hoy elige al paciente por `patient_index`.
- **El `username` de `/links/patients` es el nombre de usuario de CareLink, no el correo** (verificado 2026-12-17 con el vínculo de `cp-01`: alias de 12 caracteres, distinto del correo al que se envió la solicitud). El login de CareLink acepta "nombre de usuario o correo" y ofrece "¿Ha olvidado su nombre de usuario?", así que cada paciente tiene uno y puede recuperarlo.
- El login usa magic link con `shouldCreateUser: false` (`apps/mcp/src/app/login/page.tsx`).
- El SMTP por defecto de Supabase solo envía a miembros del equipo y con un límite bajo. Hace falta un SMTP propio para magic links a terceros.

## 3. Objetivos, no objetivos y anti-objetivos

**Objetivos**
- Registro abierto con magic link, sin que el admin cree usuarios.
- Un flujo web guiado: consentimiento → usuario CareLink → espera → aprobar en MiniMed Mobile (capturas) → listo → conectar Claude (capturas).
- Asignación automática de una cuenta del pool con cupo.
- Detección y vínculo automáticos cuando el paciente aprueba: el worker encuentra el `username` en `/links/patients` de la cuenta asignada.
- Trabajo del admin reducido a: enviar las solicitudes pendientes en tanda, repetir el login de esa cuenta y crear cuentas del pool nuevas cuando se acerque el límite.

**No objetivos (por ahora)**
- Enviar la solicitud por API (opción 1, con spike posterior). El diseño deja el estado `request_sent` como punto de cambio.
- Otros países que no sean Chile. Pool solo `CL`.
- Login del usuario con su propia cuenta CareLink (opción B).

**Anti-objetivos**
- Pedir o tocar contraseñas de CareLink.
- Mostrar el usuario de CareLink, emails o nombres en logs, correos al admin, salidas de tools o el panel web.
- Dejar al usuario sin saber en qué paso está.
- Lenguaje de alarma.

## 4. Enfoques considerados

1. **Semiautomático (elegido).** Registro, formulario, asignación, detección y vínculo automáticos. El envío de la solicitud lo hace el admin en tandas. No requiere spike. Todo lo construido sirve para la opción 1.
2. **Totalmente automático (opción 1).** Igual, pero el worker envía la solicitud por API. Requiere un spike para descubrir el endpoint (mitmproxy sobre CareLink Connect; riesgo de certificate pinning). Queda para después.
3. **Cuenta cuidador propia por usuario.** Descartado: exige que la persona haga el login de Auth0 y rescate el `code` con DevTools, el re-login le toca a ella y abrir esa cuenta en su celular corta el worker.

## 5. Diseño

### 5.1 Estados del onboarding (por usuario)

```
sin_solicitud → queued → request_sent → linked
                  │           │
                  └→ no_capacity (sin cupo en el pool; vuelve a queued cuando hay cupo)
                              └→ expired (no aprobó en N días; puede reintentar)
```

- `queued`: el usuario dejó su usuario CareLink y se le asignó una cuenta del pool. Espera que el admin envíe la solicitud.
- `request_sent`: el admin marcó la tanda como enviada (y re-logueó la cuenta). El usuario ve las capturas de cómo aprobar.
- `linked`: el worker encontró al paciente en `/links/patients`, creó `user_source_links` y lanzó el primer sync.

### 5.2 Datos (migración nueva)

- `private.onboarding_requests`:
  - `user_id` (PK, FK `auth.users`, `on delete cascade`).
  - `carepartner_account_id` (FK, puede ser null en `no_capacity`).
  - `patient_username` (texto en claro, igual que `user_source_links`; nunca se loguea).
  - `status`, `requested_at`, `sent_at`, `linked_at`, `updated_at`.
- `private.carepartner_accounts`: agregar `display_name` (lo que el paciente ve en la solicitud, por ejemplo "Glico 02") y `capacity` (default 5).
- Cupo de una cuenta = `capacity` − (links activos + onboardings en `queued`/`request_sent`).
- RPCs `security definer` para el usuario autenticado (JWT, sin service role):
  - `request_carelink_link(p_username text)`: valida el formato, exige consentimiento vigente, asigna una cuenta con cupo (la que tenga menos ocupación, con lock para evitar carreras) y deja `queued` o `no_capacity`. Si el usuario ya tiene un link activo, falla.
  - `my_onboarding_status()`: devuelve solo `status`, `display_name` de la cuenta asignada y fechas. Nunca IDs internos ni el username.
  - `cancel_my_onboarding()`: permite corregir un username mal escrito.
- `delete_my_account` también borra la fila de onboarding (cascade). Si estaba en `request_sent`, agrega `pending_unfollows` como hoy.
- Tests de RLS y de las RPCs (CLAUDE.md principio 3).

### 5.3 Web (`apps/mcp`)

- `/login`: `shouldCreateUser: true`. Texto: "Si no tienes cuenta, se crea al entrar". Registro abierto desde el inicio (decisión del usuario); proyecto experimental, no comercial y sin promoción.
- Captcha anti-abuso en Auth de Supabase (Turnstile) en el formulario de login/registro.
- Rate limits de Auth revisados en el dashboard.
- Nueva página `/conectar` (destino tras el consentimiento si no hay link):
  1. Formulario "Tu **nombre de usuario** de CareLink (no el correo)". Ayuda: "es el que puedes usar para entrar a CareLink; si no lo recuerdas, usa '¿Ha olvidado su nombre de usuario?' en carelink.minimed.eu". Se empareja por igualdad exacta (normalizada) con `/links/patients`.
  2. Estado `queued`: "Te enviaremos la solicitud pronto (normalmente en menos de 24 h)". Botón para corregir el usuario.
  3. Estado `request_sent`: paso a paso con capturas para aprobar la solicitud de "Glico 0X" en MiniMed Mobile. "En cuanto la apruebes, esta página cambia sola" (refresco periódico simple).
  4. Estado `linked`: "Listo" + cómo agregar el conector en Claude (URL del MCP y capturas).
  5. Estado `no_capacity`: "Estamos habilitando más cupos; te avisaremos".
- `/cuenta` muestra el estado de la conexión con CareLink y enlaza a `/conectar`.
- Las capturas se toman de MiniMed Mobile y Claude (sin datos reales visibles) y se guardan en `apps/mcp/public/onboarding/`.

### 5.4 Worker (`apps/worker`)

- Nuevo paso de **descubrimiento**: para cada cuenta del pool con onboardings en `request_sent`, llama a `/links/patients`, compara cada `username` (normalizado: minúsculas y sin espacios) con los pendientes de esa cuenta y, si coincide, crea el `user_source_links` en la misma transacción, marca `linked` y deja el usuario listo para su primer sync.
- pg_cron (`private.trigger_sync`) también dispara el worker cuando existen onboardings en `request_sent`, con una frecuencia menor (por ejemplo, cada 10 min) para no gastar CPU de Vercel.
- `expired`: si pasan 14 días en `request_sent` sin coincidencia, se marca expirado.
- Logs: solo conteos (`pending`, `matched`) y la etiqueta de la cuenta.

### 5.5 Herramientas del admin

Siguen el patrón actual: scripts en `apps/worker/scripts/` que llaman al worker con HMAC, en la terminal del admin y nunca a través de un agente.

- `pending.py`: lista por cuenta del pool los usernames en `queued` (para escribirlos en la app). Endpoint nuevo `/admin/pending` (HMAC).
- `mark_sent.py --account cp-02`: pasa los `queued` de esa cuenta a `request_sent`. Endpoint `/admin/mark-sent`.
- `link_account.py`: agregar el modo `--relogin-only` (sin `user_id`), que solo reemplaza el token cifrado de la cuenta del pool.
- Aviso por correo al admin (Resend, ADR-0018) cuando hay onboardings en `queued` (como máximo uno al día) y cuando el cupo libre del pool baja de un umbral. El aviso trae solo conteos y etiquetas, sin usernames.
- `docs/runbooks/onboarding.md`: tanda diaria (pending → enviar desde la app → mark_sent → login.py → link_account --relogin-only) y cómo crear una cuenta nueva del pool.

### 5.6 Correo

- El SMTP por defecto de Supabase solo envía a miembros de la organización: no sirve para terceros (ni para el hermano del usuario).
- **Ahora (pruebas):** SMTP de Gmail con contraseña de aplicación de una cuenta dedicada, configurado en Supabase Auth. Gratis, sin dominio, suficiente para pocos usuarios. ⚠️ Límite diario de Gmail no verificado para este uso.
- **Después:** Resend con dominio propio (pendiente de que el usuario consiga dominio). Plantillas del magic link en español en ambos casos.

### 5.7 Cumplimiento (Ley 21.719)

No ser comercial no exime: el servicio trata datos sensibles de terceros. Antes de abrir:
- Consentimiento **versión 2** (`2026-12-v2`, nueva fila en `consent_versions`): agrega responsable del tratamiento y contacto, finalidad, base de licitud (consentimiento expreso para datos sensibles), encargados y **transferencias internacionales** (Supabase en Brasil, Vercel y el correo en EE.UU.), derechos (acceso, rectificación, supresión, oposición, portabilidad, bloqueo) y cómo ejercerlos, y que es un proyecto experimental sin garantías. Los usuarios actuales lo vuelven a aceptar al entrar.
- `/terminos` reescrito con lo mismo en detalle.
- Derecho de acceso/portabilidad: por ahora por correo al responsable (manual); exportación automática queda fuera de alcance.
- Esto no es asesoría legal: el texto lo revisa el usuario.

## 6. Restricciones

- Principios de CLAUDE.md: sin contraseñas, KEK solo en el worker, RLS en todo, sin PHI en logs, consentimiento versionado y borrado de cuenta probado.
- Vercel Hobby y Supabase Free: el descubrimiento no debe disparar el worker si no hay pendientes.
- El onboarding de terceros activa obligaciones de la Ley 21.719 (ver §8).

## 7. Lo que queda al builder

- Formato exacto de validación del username de CareLink (se acepta un correo o un alias; validar largo y caracteres, sin intentar verificarlo).
- Intervalo del refresco de `/conectar` y del disparo de descubrimiento.
- Texto final de las pantallas (en español, tono cálido, sin culpa).

## 8. Decisiones y riesgos aceptados

- **Suplantación de vínculo (riesgo aceptado, se revisa después):** alguien podría escribir el nombre de usuario de otra persona; si esa persona aprueba la solicitud de "Glico", sus datos quedarían en la cuenta equivocada. Mitigaciones mínimas: un mismo `patient_username` no puede estar en dos onboardings ni vínculos a la vez (el segundo intento falla con `username_taken` (sin aviso automático al admin; ver ADR-0025)), y la persona solo aprueba solicitudes que espera. Queda escrito en el ADR-0025.
- **Corte de sync en cada tanda (aceptado):** enviar solicitudes desde el celular cierra la sesión del worker en esa cuenta; los vinculados a ella quedan sin datos hasta el re-login. `mark_sent` deja la cuenta en estado `relogin_expected`, que no dispara la alerta de ADR-0018 ni se muestra como error.
- **Envío por nombre de usuario (por verificar en la primera tanda):** se asume que la app CareLink Connect permite enviar la solicitud con el nombre de usuario. Si exige correo, se agrega un campo "correo de tu cuenta CareLink" al formulario.
