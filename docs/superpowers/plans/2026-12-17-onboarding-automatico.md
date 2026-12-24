# Onboarding automático — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para implementar este plan tarea por tarea. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** registro abierto + flujo web guiado para vincular CareLink: el usuario deja su nombre de usuario de CareLink, el admin envía la solicitud en tanda y el worker detecta la aprobación y vincula solo.

**Arquitectura:** una tabla `private.onboarding_requests` con RPCs `security definer` para el usuario (JWT + RLS, sin service role). Un paso de descubrimiento en el worker compara `/links/patients` de cada cuenta del pool con las solicitudes enviadas. Las herramientas de admin son scripts de terminal que llaman al worker con HMAC. La web agrega `/conectar` y abre el registro con Turnstile.

**Stack:** Postgres/Supabase (migraciones + pgTAP), Python 3 (FastAPI, psycopg, pytest), Next.js + Tailwind v4 (Vitest).

**Spec:** `docs/superpowers/specs/2026-12-17-onboarding-automatico-design.md`

## Restricciones globales

- Código, identificadores y commits en inglés. UI y documentación en español.
- **Nunca** registrar en logs, correos al admin ni salidas de tools: `patient_username`, emails, nombres ni valores clínicos. Los loggers usan la lista de campos permitidos (`worker/logs.py`, `apps/mcp/src/lib/log.ts`).
- Toda tabla nueva lleva RLS y su test pgTAP. Los cambios de esquema van solo como migraciones en `packages/db/supabase/migrations`.
- El MCP nunca recibe la KEK ni la cadena de conexión del worker. El usuario solo usa RPCs con su JWT.
- Normalización del username: `lower(btrim(x))`. Validación: 3 a 64 caracteres, regex `^[A-Za-z0-9._-]{3,64}$`. Si contiene `@`, se rechaza con el código `looks_like_email`.
- Capacidad por defecto de una cuenta del pool: `5`. Expiración de `request_sent`: `14 days`. Intervalo mínimo de descubrimiento por cuenta: `10 minutes`. Avisos al admin: como máximo `1` por tipo cada `24 hours`. Umbral de cupo bajo: cupo libre total `< 2`.
- Versión nueva del consentimiento: `2026-12-v2`.
- Datos de prueba solo sintéticos.
- **Commits:** no se hace commit por tarea. El usuario decide cuándo commitear. Sin trailer `Co-Authored-By` ni "Generated with Claude Code" (CLAUDE.md).

## Foco de revisión

1. **Dos usuarios escriben el mismo username de CareLink.** Esperado: el segundo recibe `username_taken`, ningún dato cruza de cuenta. → test en la Tarea 2.
2. **Pool sin cupo, o dos registros simultáneos que compiten por el último cupo.** Esperado: uno queda `queued` y el otro `no_capacity`; nunca más de `capacity` por cuenta. → test en la Tarea 2 (cupo lleno) y lock `for update` en la RPC.
3. **El paciente aprueba, pero el username de `/links/patients` difiere en mayúsculas o espacios.** Esperado: igual coincide. → test en la Tarea 3.
4. **Un usuario borra su cuenta con la solicitud ya enviada.** Esperado: se borra la fila y se agrega `pending_unfollows` para que el admin deje de seguir. → test en la Tarea 2.
5. **Un usuario con cuenta pero sin vínculo usa el conector de Claude.** Esperado: las tools dicen que falta conectar CareLink y dónde hacerlo, sin errores ni datos vacíos confusos. → test en la Tarea 6.

---

### Task 1: ADR-0025 y documentación de la fase

**Archivos:**
- Crear: `docs/adr/0025-onboarding-automatico.md`
- Modificar: `docs/adr/0001-conexion-carelink.md` (agregar sección "Actualización 2026-12-17": el cuidador inicia la solicitud y `username` ≠ correo)
- Modificar: `docs/PLAN.md` (tabla de decisiones: fila 24; Etapa 5: onboarding mínimo en curso)
- Modificar: `CLAUDE.md` ("Fase actual: personal" → "Fase actual: experimental abierta, no comercial (ADR-0025)")

- [ ] **Paso 1:** Escribir el ADR-0025 con contexto, las 3 opciones del spec §4, la decisión (semiautomático) y como consecuencias los riesgos aceptados del spec §8 (suplantación, corte de sync en tanda, envío por username por verificar) y el SMTP de Gmail como medida temporal.
- [ ] **Paso 2:** Actualizar ADR-0001, PLAN.md y CLAUDE.md como se indica.

### Task 2: Esquema y RPCs del onboarding

**Archivos:**
- Crear: `packages/db/supabase/migrations/<timestamp>_onboarding.sql` (timestamp con `supabase migration new onboarding`)
- Crear: `packages/db/supabase/tests/09_onboarding.sql`
- Modificar: `packages/db/src` (tipos regenerados con `pnpm --filter @cd/db gen`)

**Interfaces producidas:**
- Tabla `private.onboarding_requests(user_id uuid pk → auth.users on delete cascade, carepartner_account_id uuid null → private.carepartner_accounts on delete set null, patient_username text not null, status text check in ('queued','no_capacity','request_sent','linked','expired'), requested_at, sent_at, linked_at, updated_at timestamptz)`. Índice único parcial sobre `lower(btrim(patient_username))` donde `status in ('queued','no_capacity','request_sent')`.
- `private.carepartner_accounts`: columnas nuevas `display_name text not null default 'Glico'`, `capacity int not null default 5 check (capacity between 1 and 5)`, `last_discovery_at timestamptz`. El check de `status` agrega `'relogin_expected'`.
- Tabla `private.ops_alerts(kind text pk, last_sent_at timestamptz)` para limitar avisos al admin.
- `private.account_free_slots(p_account uuid) returns int`: `capacity − links activos − onboardings en queued/request_sent`.
- `public.request_carelink_link(p_username text) returns jsonb`: devuelve `{status, display_name}`. Errores (con `raise exception` y `errcode 'P0001'`, mensaje = código): `not_authenticated`, `consent_required` (sin consentimiento vigente: la última versión de `consent_records` debe ser `2026-12-v2`), `invalid_username`, `looks_like_email`, `already_linked`, `username_taken` (si choca con otro usuario, o con un `user_source_links.patient_username` de otro usuario). Bloquea las cuentas con `for update`, elige la `active` del país `CL` con más cupo libre (`> 0`), desempata por `label`. Si no hay cupo, queda `no_capacity` con `carepartner_account_id` null. Si el usuario ya tenía una fila `queued`/`no_capacity`/`expired`, la reemplaza. Si estaba en `request_sent`, falla con `request_in_progress`.
- `public.my_onboarding_status() returns jsonb`: `{status, display_name, requested_at, sent_at, linked_at}`. `status = 'linked'` si existe un `user_source_links` activo aunque no haya fila (usuarios ya vinculados como el admin). `'none'` si no hay nada. Nunca devuelve el username ni IDs.
- `public.cancel_my_onboarding() returns void`: borra la fila propia si está en `queued`/`no_capacity`/`expired`.
- Las tres RPCs: `revoke` de `public` y `anon`, `grant` a `authenticated`, y rechazo de tokens de cliente OAuth (`app.is_oauth_client()`, igual que `record_consent`): solo web.
- `public.delete_my_account()` (redefinida): además, si la fila del usuario está en `request_sent`, inserta en `private.pending_unfollows` antes del borrado.
- Grants a `carelink_worker`: `select, update` sobre `private.onboarding_requests` y `private.ops_alerts`, `insert` sobre `private.ops_alerts`, y `insert` sobre `private.user_source_links` (ya lo tiene).
- Fila `2026-12-v2` en `public.consent_versions`.

- [ ] **Paso 1: Escribir `09_onboarding.sql` (pgTAP) con estos casos** (usuarios y cuentas sintéticos, como en `07_mcp_touch.sql`):
  - `anon` no puede ejecutar ninguna de las 3 RPCs; `authenticated` sí.
  - sin consentimiento v2 → `throws_ok(..., 'P0001', 'consent_required')`.
  - `'ab'` → `invalid_username`; `'x@y.cl'` → `looks_like_email`.
  - Usuario A con `' Synthetic-A '` → `status = 'queued'`, `display_name = 'Glico 01'`, username guardado normalizado o comparable con `lower(btrim())`.
  - Usuario B con `'synthetic-a'` → `username_taken`.
  - Cuenta con `capacity = 1` y un link activo → el siguiente usuario queda `no_capacity`.
  - Con 2 cuentas (una con 4 ocupados y otra con 1), se asigna la de 1.
  - Un token con `client_id` en los claims → la RPC falla (solo web).
  - `my_onboarding_status()` de un usuario con `user_source_links` y sin fila → `'linked'`. De un usuario sin nada → `'none'`.
  - `cancel_my_onboarding()` en `queued` borra la fila. En `request_sent` no borra nada.
  - `delete_my_account()` con la fila en `request_sent` → 1 fila nueva en `pending_unfollows` y 0 filas en `onboarding_requests`.
  - Usuario A no ve la fila de B: `select` directo sobre `private.onboarding_requests` como `authenticated` → error de permisos.
- [ ] **Paso 2:** Correr `cd packages/db && supabase db reset && supabase test db`. Esperado: falla `09_onboarding.sql`.
- [ ] **Paso 3:** Escribir la migración con las interfaces de arriba.
- [ ] **Paso 4:** Correr `supabase db reset && supabase test db`. Esperado: todos los archivos en PASS, también `01_rls_catalog.sql`.
- [ ] **Paso 5:** Regenerar los tipos (`pnpm --filter @cd/db gen`) y correr `pnpm -w typecheck`.

### Task 3: Descubrimiento en el worker

**Archivos:**
- Crear: `apps/worker/worker/discovery.py`
- Modificar: `apps/worker/worker/db.py`, `apps/worker/worker/app.py` (`/sync` llama a descubrimiento después de `run_sync`)
- Modificar: migración nueva `<timestamp>_onboarding_discovery.sql` (función `private.discovery_due_accounts` y `trigger_sync`)
- Test: `apps/worker/tests/test_discovery_db.py` (marca `db`), `packages/db/supabase/tests/10_discovery_due.sql`

**Interfaces:**
- Consume: `private.onboarding_requests`, `private.carepartner_accounts.last_discovery_at` (Tarea 2); `CareLinkClient.get_patients(cfg, bundle)`; lease y refresh de `_AccountRun` en `worker/sync.py`.
- Produce:
  - `private.discovery_due_accounts(p_now timestamptz default now()) returns table(carepartner_account_id uuid)`: cuentas `active` con credencial `active`, al menos un onboarding `request_sent` y `last_discovery_at` null o `< p_now - interval '10 minutes'`. `grant execute` a `carelink_worker`.
  - `private.trigger_sync()` redefinida: despierta al worker si hay `due_links()` **o** `discovery_due_accounts()`.
  - `db.discovery_due_accounts(conn, now) -> list[UUID]`, `db.request_sent_for_account(conn, account_id) -> list[PendingRequest]` (`PendingRequest(user_id: UUID, username_norm: str, sent_at: datetime)`), `db.complete_onboarding(conn, user_id, credential_id, patient_username, timezone) -> None` (en una transacción: `upsert_link` existente + status `linked` + `linked_at`), `db.expire_onboardings(conn, now) -> int`, `db.touch_discovery(conn, account_id, now) -> None`.
  - `discovery.run_discovery(conn: db.Conn, deps: SyncDeps) -> DiscoverySummary` (`DiscoverySummary(accounts: int, matched: int, expired: int)`).

- [ ] **Paso 1: Escribir los tests** en `test_discovery_db.py`, con `FakeCareLink` de `tests/synthetic.py` (extenderlo para que `get_patients` devuelva una lista configurable):
  - `test_match_links_user_and_marks_linked`: un onboarding `request_sent` con `'synthetic-a'`, la fake devuelve `[{username: 'Synthetic-A '}]` → existe `user_source_links` con ese user y status `linked`.
  - `test_no_match_keeps_request_sent`.
  - `test_deleted_patient_is_ignored`: `isDeleted: true` no se vincula.
  - `test_expires_after_14_days`: `sent_at = now - 15 days` → `expired`.
  - `test_relogin_expected_account_is_skipped`: no se llama a `get_patients`.
  - `test_logs_have_no_username`: capturar los logs (como `test_logs.py`) y verificar que no contienen `synthetic-a`.
  - En `10_discovery_due.sql`: la cuenta con `request_sent` y `last_discovery_at` hace 5 min no es "due". Con 11 min sí lo es. Sin `request_sent` no lo es.
- [ ] **Paso 2:** `cd apps/worker && uv run pytest -m db tests/test_discovery_db.py` → FAIL. `supabase test db` → FAIL.
- [ ] **Paso 3:** Implementar. Reusar el lease y el refresh de `_AccountRun` (extraer un helper si hace falta; no duplicar la lógica de CAS). La zona horaria del link nuevo es `America/Santiago`. Logs: `discovery_pass` con `accounts`, `matched` y `expired`, más la etiqueta de la cuenta. Un `RefreshRefused` se maneja igual que en sync (`needs_relogin` + alerta).
- [ ] **Paso 4:** Correr las suites completas: `uv run pytest`, `uv run pytest -m db`, `uv run ruff check . && uv run mypy .` y `supabase test db`. Esperado: PASS.

### Task 4: Herramientas del admin y avisos

**Archivos:**
- Modificar: `apps/worker/worker/admin.py`, `apps/worker/worker/app.py`, `apps/worker/worker/alerts.py`, `apps/worker/worker/db.py`, `apps/worker/worker/sync.py` (avisos al final de la pasada)
- Crear: `apps/worker/scripts/pending.py`, `apps/worker/scripts/mark_sent.py`
- Modificar: `apps/worker/scripts/link_account.py` (flag `--relogin-only`), `apps/worker/scripts/README.md`
- Crear: `docs/runbooks/onboarding.md`
- Test: `apps/worker/tests/test_admin_onboarding_db.py` (marca `db`), `apps/worker/tests/test_app.py`

**Interfaces:**
- `POST /admin/pending` (HMAC, body `{}`): primero reasigna `no_capacity` → `queued` a cuentas con cupo (`db.assign_waiting(conn) -> int`). Responde `{"ok": true, "accounts": [{"label": "cp-02", "display_name": "Glico 02", "free_slots": 3, "queued": ["username", ...]}]}`. Es el **único** lugar por donde sale un username, y solo hacia la terminal del admin.
- `POST /admin/mark-sent` (HMAC, body `{"account_label": "cp-02"}`): `queued` → `request_sent` con `sent_at = now()` para esa cuenta, y deja la cuenta en `relogin_expected`. Responde `{"ok": true, "marked": n}`.
- `LinkRequest`: `user_id` pasa a ser opcional. Sin `user_id` (`--relogin-only`), solo se reemplaza la credencial cifrada de la cuenta, se pone `status = 'active'`, `consecutive_failures = 0` y no se toca ningún link. Con `user_id` se comporta como hoy.
- `alerts.MESSAGES` agrega `onboarding_queued` ("Hay {code} solicitudes de onboarding en cola en {label}…") y `low_capacity` ("Quedan {code} cupos libres en el pool…"), sin usernames. `db.should_alert(conn, kind, now) -> bool` usa `private.ops_alerts` con un máximo de 1 cada 24 h.
- `scripts/pending.py --worker-url URL`: imprime la tabla por cuenta y los pasos siguientes. `scripts/mark_sent.py --worker-url URL --account cp-02`.

- [ ] **Paso 1: Tests**:
  - `/admin/pending` y `/admin/mark-sent` rechazan una firma mala con 401.
  - `pending` reasigna `no_capacity` cuando se agrega una cuenta nueva.
  - `mark-sent` cambia el estado y deja la cuenta en `relogin_expected`, y `due_links` ya no incluye sus links.
  - Link sin `user_id` reactiva una cuenta `relogin_expected` sin crear links.
  - Aviso `onboarding_queued` enviado una vez y no repetido en < 24 h (con `send_alert` falso en `SyncDeps`).
  - El texto de los avisos no contiene usernames.
- [ ] **Paso 2:** Correr → FAIL.
- [ ] **Paso 3:** Implementar los endpoints, los scripts (mismo patrón de firma HMAC que `link_account.py`, que no impriman tokens) y el runbook. El runbook tiene dos secciones:
  - **Tanda:** `pending.py` → enviar desde CareLink Connect con la cuenta del pool → `mark_sent.py` → `login.py` → `link_account.py --relogin-only`.
  - **Cuenta nueva del pool:** crearla en la app con un correo propio, ponerle de nombre "Glico NN", hacer el login y el link.
- [ ] **Paso 4:** Correr `uv run pytest && uv run pytest -m db && uv run ruff check . && uv run mypy .` → PASS.

### Task 5: Registro abierto y página `/conectar`

**Archivos:**
- Modificar: `apps/mcp/src/app/login/page.tsx` (`shouldCreateUser: true`, Turnstile, textos)
- Crear: `apps/mcp/src/components/turnstile.tsx` (client component; carga `https://challenges.cloudflare.com/turnstile/v0/api.js`; escribe el token en un input oculto `captcha_token`)
- Crear: `apps/mcp/src/app/conectar/page.tsx`
- Crear: `apps/mcp/src/lib/onboarding.ts` + `onboarding.test.ts`
- Modificar: `apps/mcp/src/app/consentimiento/page.tsx` (sin `next`, tras aceptar → `/conectar`), `apps/mcp/src/app/cuenta/page.tsx` (tarjeta "Conexión con CareLink" → `/conectar`), `apps/mcp/src/lib/env.ts` (`NEXT_PUBLIC_TURNSTILE_SITE_KEY` opcional)
- Crear: `apps/mcp/public/onboarding/README.md` (lista de capturas esperadas: `01-usuario-carelink.png`, `02-aprobar-solicitud-1.png`, `03-aprobar-solicitud-2.png`, `04-conector-claude-1.png`, `05-conector-claude-2.png`)

**Interfaces:**
- Consume: `request_carelink_link`, `my_onboarding_status` y `cancel_my_onboarding` (Tarea 2), vía `supabaseServer()`.
- Produce en `lib/onboarding.ts`:
  - `type OnboardingStatus = 'none'|'queued'|'no_capacity'|'request_sent'|'linked'|'expired'`.
  - `parseStatus(json: unknown): { status: OnboardingStatus; displayName: string | null; requestedAt: string | null; sentAt: string | null }` (zod).
  - `errorMessage(code: string): string`, que mapea los códigos de la Tarea 2 a textos en español. Desconocido → "No se pudo guardar. Intenta de nuevo."
  - `validateUsername(raw: string): { ok: true; value: string } | { ok: false; code: 'invalid_username' | 'looks_like_email' }`, con las mismas reglas que la RPC (validación previa en el cliente; la RPC sigue siendo la autoridad).

- [ ] **Paso 1: Tests en `onboarding.test.ts`:**
  - `validateUsername(' Ana.Perez ')` → `{ok: true, value: 'Ana.Perez'}`.
  - `'a@b.cl'` → `looks_like_email`; `'ab'` → `invalid_username`.
  - `parseStatus` rechaza estados desconocidos (cae a `'none'`).
  - `errorMessage('username_taken')` menciona que ese usuario ya está en uso y cómo contactar al admin.
- [ ] **Paso 2:** `pnpm --filter mcp test` → FAIL.
- [ ] **Paso 3:** Implementar. `/conectar` es un server component que exige sesión (si no hay, `/login?next=/conectar`) y consentimiento vigente (si no, `/consentimiento?next=/conectar`). Renderiza un bloque por estado:
  - `none` / `expired`: formulario con ayuda sobre el nombre de usuario ("¿Ha olvidado su nombre de usuario?" en carelink.minimed.eu).
  - `queued`: "Te enviaremos la solicitud de **{displayName}** pronto, normalmente en menos de 24 h" + botón "Corregir mi usuario" (`cancel_my_onboarding`).
  - `request_sent`: pasos con capturas para aprobar en MiniMed Mobile + `<meta httpEquiv="refresh" content="60">`.
  - `no_capacity`: "Estamos habilitando más cupos".
  - `linked`: "Listo", con la URL del conector `${origin}/api/mcp` y los pasos para agregarlo en Claude (Configuración → Conectores → Agregar conector personalizado).

  Usar `card`, `btnPrimary`, `input` y `notice*` de `@/components/ui`, y `PageShell`. Si una imagen de `public/onboarding` no existe, el paso igual se entiende solo con texto. En `/login`, si `NEXT_PUBLIC_TURNSTILE_SITE_KEY` existe, se monta el widget y se pasa `options.captchaToken`. El texto de ayuda pasa a ser "Si no tienes cuenta, se crea al entrar".
- [ ] **Paso 4:** `pnpm --filter mcp test && pnpm --filter mcp typecheck && pnpm --filter mcp lint && pnpm --filter mcp build` → PASS.

### Task 6: Tools: aviso de "CareLink sin conectar"

**Archivos:**
- Modificar: `packages/tools/src/text.ts` (`NOTES.notLinked`), `packages/tools/src/format.ts` (`baseNotes`)
- Test: `packages/tools/src/__tests__/` (archivo de notas existente o uno nuevo `not-linked.test.ts`)

- [ ] **Paso 1: Test:** con `sync.status === 'pending'` y `latest === null`, `baseNotes` incluye `NOTES.notLinked`, que dice que la persona aún no conecta CareLink y que lo haga en `/conectar` del sitio del conector, y no incluye `noData`. Con `status 'ok'` no aparece.
- [ ] **Paso 2:** `pnpm --filter @cd/tools test` → FAIL.
- [ ] **Paso 3:** Implementar. El texto no contiene la URL absoluta (las tools no conocen el origen). Texto: "Aún no conectas tu cuenta de CareLink. Entra a la página del conector, en /conectar, para hacerlo." Sin lenguaje de alarma.
- [ ] **Paso 4:** `pnpm --filter @cd/tools test` → PASS. Correr también los tests existentes de las salidas de las tools (sin PHI y sin dosis).

### Task 7: Consentimiento v2 y términos (Ley 21.719)

**Archivos:**
- Modificar: `apps/mcp/src/lib/consent.ts` (`CONSENT_VERSION = "2026-12-v2"`, `CONSENT_POINTS` nuevos), `apps/mcp/src/lib/consent.test.ts`
- Modificar: `apps/mcp/src/app/terminos/page.tsx`

- [ ] **Paso 1: Test:** `CONSENT_VERSION === '2026-12-v2'`. Hay un punto que menciona transferencias internacionales (Brasil y EE.UU.), uno con los derechos (acceso, rectificación, supresión, oposición, portabilidad y bloqueo) y uno que dice que es un proyecto experimental y no comercial.
- [ ] **Paso 2:** Correr → FAIL.
- [ ] **Paso 3:** Reescribir `CONSENT_POINTS` y conservar los 6 puntos actuales. Agregar:
  - responsable del tratamiento y correo de contacto (marcador `CONTACT_EMAIL` en `lib/consent.ts`, que el usuario completa);
  - finalidad;
  - base de licitud: consentimiento expreso para datos sensibles;
  - encargados (Supabase, Vercel y el proveedor de correo) y transferencias internacionales;
  - derechos y cómo ejercerlos (por correo);
  - proyecto experimental, no comercial y sin garantías.

  `/terminos` desarrolla lo mismo en secciones. Comentario arriba del archivo: "Texto revisado por el responsable; no es asesoría legal".
- [ ] **Paso 4:** `pnpm --filter mcp test && pnpm --filter mcp build` → PASS. Verificar que `/oauth/consent` y `/conectar` redirigen a `/consentimiento` a un usuario con solo v1 (lo cubre `hasCurrentConsent`; revisar en el navegador local).

### Task 8: Configuración en producción (la hace el usuario, guiado)

Pasos manuales: no se pueden hacer con migraciones ni con código. Quedan escritos al final de `docs/runbooks/onboarding.md`.

- [ ] Supabase → Authentication → Sign In / Providers: **Allow new users to sign up** activado, magic link con email.
- [ ] Supabase → Authentication → SMTP: Gmail (`smtp.gmail.com:465`, cuenta dedicada con verificación en 2 pasos y contraseña de aplicación). Remitente "Glico".
- [ ] Supabase → Authentication → Email Templates: magic link en español.
- [ ] Supabase → Authentication → Attack Protection: captcha Turnstile con la secret key. Vercel `mcp`: `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
- [ ] Supabase → Authentication → Rate limits: revisar el límite de emails por hora.
- [ ] Aplicar las migraciones al proyecto remoto y poner `display_name = 'Glico 01'` en `cp-01`. Cambiar también el nombre del perfil en la app CareLink Connect de esa cuenta a "Glico 01".
- [ ] Capturas en `apps/mcp/public/onboarding/`, sin datos reales visibles.
- [ ] Completar `CONTACT_EMAIL`.
- [ ] Prueba de punta a punta con la cuenta del hermano:
  - registro, consentimiento v2 y `/conectar`;
  - `pending.py` → enviar la solicitud (**verificar que la app acepta el nombre de usuario**) → `mark_sent.py` → re-login;
  - aprobar en MiniMed Mobile y ver `linked` en ≤ 10 min;
  - conectar Claude.
