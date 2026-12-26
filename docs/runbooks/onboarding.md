# Runbook: onboarding de usuarios (ADR-0025)

Una persona se registra en la web, acepta el consentimiento y escribe su **nombre de usuario de CareLink** en `/conectar`. La base le asigna una cuenta Care Partner del pool con cupo (`queued`) o la deja esperando cupo (`no_capacity`). El admin envía las solicitudes de seguimiento por tandas desde la app **CareLink Connect** y el worker detecta solo cuándo el paciente las aprueba en MiniMed Mobile (cada 10 min como máximo por cuenta), crea el vínculo y deja la solicitud en `linked`. Las que nadie aprueba en 14 días quedan `expired`. Los 14 días se cuentan desde `mark_sent.py` y **siguen corriendo** aunque la cuenta del pool esté en `relogin_expected` o `needs_relogin` (sin descubrimiento): si una cuenta queda días sin re-login, una aprobación hecha en ese tiempo puede no detectarse antes de que la solicitud venza. Haz el re-login enseguida.

Te llega un aviso por correo, como máximo uno por tipo cada 24 h, cuando:

- hay solicitudes en cola (`onboarding_queued`): toca hacer una tanda;
- hay solicitudes esperando cupo (`onboarding_waiting`): ninguna cuenta activa tiene espacio, toca crear una cuenta nueva del pool. El worker reasigna solo las solicitudes sin cupo en cada pasada, en cuanto hay espacio en una cuenta `active`;
- quedan menos de 2 cupos libres en el pool (`low_capacity`): toca crear una cuenta nueva del pool;
- el worker ve pacientes en una cuenta del pool que no coinciden con ninguna solicitud ni vínculo (`unmatched_patients`): revisa la app y deja de seguir a quien no corresponda. Pasa también cuando una persona desconecta su CareLink desde Mi cuenta (ADR-0026): esas personas quedan en `private.pending_unfollows`.

Los avisos solo traen conteos y etiquetas de cuenta, nunca nombres de usuario. Los nombres de usuario aparecen **solo** en la terminal cuando corres `pending.py`. No los pegues en un chat, un ticket ni un commit.

Todos los comandos se corren en **tu** terminal, nunca a través de un agente, desde `apps/worker`. `ADMIN_HMAC_SECRET` se lee del entorno o se pide oculto.

## Tanda

1. **Ver qué hay que enviar.**

   ```bash
   uv run python scripts/pending.py --worker-url https://<worker>.vercel.app
   ```

   Primero reasigna las solicitudes sin cupo a las cuentas que tengan cupo. Después muestra, por cuenta del pool, su nombre en la app ("Glico NN"), su estado, los cupos libres y los nombres de usuario en cola. La lista queda en `scripts/.secrets/pending-<cuenta>.json` (chmod 600).

   > ⚠️ **No vuelvas a correr `pending.py` entre el envío (paso 2) y `mark_sent.py` (paso 3).** Reescribe la lista guardada, y si entró una solicitud nueva mientras tanto, `mark_sent.py` la marcaría como enviada sin que lo esté.

2. **Enviar desde CareLink Connect.** Detén cualquier otro proceso que use esa cuenta del pool. Inicia sesión en la app CareLink Connect con la cuenta del pool y envía una solicitud de seguimiento a cada nombre de usuario de la lista. Iniciar sesión en la app cierra la sesión del worker con esa cuenta: por eso los pasos 4 y 5.

3. **Marcar como enviadas.**

   ```bash
   uv run python scripts/mark_sent.py --worker-url https://<worker>.vercel.app --account cp-02
   ```

   Si el script se corta (red, worker), vuelve a correrlo: guarda el avance y solo envía las que faltan. Solo se marcan las que siguen en cola: la persona pudo cancelar entre el paso 1 y este. Las que ya estaban marcadas como enviadas en esta cuenta (por ejemplo, de una corrida anterior) cuentan como hechas (`already_sent`). **Si el script muestra solicitudes que ya no estaban en cola (`missing` > 0), abre la app CareLink Connect y cancela esas solicitudes.** La lista de `missing` se guarda en el archivo de avance, así que no se pierde si el script se corta. La cuenta queda en `relogin_expected`: el worker no sincroniza ni busca aprobaciones con ella hasta el paso 5. Los usuarios ya vinculados a esa cuenta no se actualizan mientras tanto, así que haz los pasos 4 y 5 enseguida.

4. **Login nuevo de la cuenta del pool.**

   ```bash
   cd scripts && uv run login.py && cd ..
   ```

5. **Entregar el token al worker sin tocar vínculos.**

   ```bash
   uv run python scripts/link_account.py --worker-url https://<worker>.vercel.app \
       --relogin-only --account-label cp-02 --token-file scripts/.secrets/logindata.json
   ```

   La etiqueta debe existir: si te equivocas (`cp-20` en vez de `cp-02`), el worker responde `account_not_found` y no cambia nada. La cuenta vuelve a `active`. En la siguiente pasada el worker vuelve a sincronizar a sus usuarios y empieza a buscar aprobaciones. Cuando el paciente aprueba en MiniMed Mobile, el vínculo aparece en 10 minutos o menos.

Repite los pasos 2 a 5 por cada cuenta del pool con solicitudes en cola.

## Cuenta nueva del pool

Cuando llega el aviso `low_capacity` u `onboarding_waiting`, o `pending.py` muestra solicitudes sin cupo:

1. Crea la cuenta en la app CareLink Connect con un **correo propio** dedicado (no el de un paciente), país Chile y sin MFA.
2. En el perfil de la app, pon de nombre **"Glico NN"** (el siguiente número libre). Es el nombre que verá el paciente cuando apruebe la solicitud.
3. Haz el login: `cd scripts && uv run login.py && cd ..`
4. Regístrala en el worker con la siguiente etiqueta libre (`cp-NN`) y el mismo nombre. `--new-account` es obligatorio para crear una cuenta, y se rechaza (`account_exists`) si la etiqueta ya existe:

   ```bash
   uv run python scripts/link_account.py --worker-url https://<worker>.vercel.app \
       --relogin-only --new-account --account-label cp-03 --display-name "Glico 03" \
       --token-file scripts/.secrets/logindata.json
   ```

5. Corre `pending.py`: las solicitudes sin cupo pasan a esta cuenta. Sigue con la tanda.

## Configuración en producción

Pasos manuales: no se pueden hacer con migraciones ni con código.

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
