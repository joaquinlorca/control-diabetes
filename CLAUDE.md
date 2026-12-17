# CLAUDE.md — control-diabetes

Servidor **MCP remoto** para personas con diabetes que usan la Medtronic MiniMed 780G. Conecta sus datos de CareLink con Claude (incluido Claude Duet, para avisos proactivos). **No hay web de producto ni LLM propio** (ADR-0012); la web es una landing informativa (ADR-0023) más las páginas de login y consentimiento OAuth. La única excepción es la demo pública `/probar`, que usa solo datos sintéticos de una persona ficticia (ADR-0022). Fase actual: personal (un único usuario de prueba).

- Plan: `docs/PLAN.md`
- Decisiones: `docs/adr/`

## Cómo trabajamos

- **Responde siempre en español.** El código, los identificadores y los commits van en inglés. Los textos de UI y la documentación, en español.
- **Una etapa del plan por sesión.** Al terminar cada etapa, se detiene el trabajo y se revisa antes de seguir.
- Antes de tomar una decisión de arquitectura nueva, o de cambiar una existente, escribe o actualiza un ADR en `docs/adr/NNNN-titulo.md` (contexto, opciones, decisión, consecuencias).
- Si algo de CareLink, Vercel, Supabase o MCP no está verificado, dilo. No inventes límites ni campos de la API.

## Principios de seguridad y privacidad (NO negociables)

1. **Nunca almacenar contraseñas de CareLink.** Los tokens van cifrados con envelope encryption (ADR-0010). La KEK nunca está en la base de datos, ni en el proyecto web, ni en Supabase: solo en el proyecto Vercel `worker`.
2. **El worker que habla con CareLink (`apps/worker`) está separado de `apps/mcp`.** El worker se conecta a Postgres con su propio rol `carelink_worker` (ADR-0016), no con la service role, que no usa nadie en producción. El MCP solo ve datos procesados (con el JWT del usuario y RLS) y nunca tiene la KEK ni la cadena de conexión del worker.
3. **Supabase con RLS estricto.** Toda tabla en `public` tiene RLS activado y políticas por `user_id = app.current_user_id()`. Las credenciales viven en el esquema `private`, que no se expone por la API. Toda tabla nueva lleva su test de RLS.
4. **Nunca registrar en logs** tokens, refresh tokens, payloads de CareLink, valores de glucosa, insulina, emails ni nombres. Los loggers usan una lista de campos permitidos.
5. **Datos mínimos y política de retención** (ADR-0009). El JSON crudo de CareLink no se persiste.
6. **Consentimiento explícito y versionado**, y la opción **"borrar mi cuenta y todos mis datos"**, que debe funcionar y tener test.
7. **Las salidas de las tools (que llegan al LLM del usuario) son datos agregados o series reducidas** que vienen de `packages/analytics`. Nunca incluyen nombre, email, usuario de CareLink ni IDs internos. Nada de PHI en los JSON schemas. No hay LLM en nuestro backend al servicio de usuarios. La excepción es la demo pública `/probar` (ADR-0022): solo usa datos sintéticos, nunca lee cuentas reales y tiene límite por IP.
8. **Cumplimiento de la Ley 21.719 (Chile).** Los datos de salud son sensibles.
9. **El producto NO recomienda dosis ni cambios de configuración de la bomba.** Analiza, explica y prepara preguntas para el médico. Es **solo lectura sobre la bomba y CareLink**. Las únicas escrituras permitidas son anotaciones propias del usuario (ADR-0013) y sus preferencias de recordatorio, como cada cuántos días cambia el set (ADR-0024). Las descripciones de las tools, los prompts MCP y las notas en las salidas lo refuerzan, y hay tests que lo verifican. **Sí se pueden sugerir gramos de carbohidratos** para ingresar en la bomba (desde la descripción o la foto de una comida) y ajustar esos gramos respecto a una vez anterior parecida, con reglas deterministas de `packages/analytics` basadas en fuentes publicadas (ADR-0020). Esas reglas nunca suben gramos si hubo hipoglucemia, dicen n y cierran con un descargo que remite al médico tratante. **Nunca** unidades de insulina, ratios, factor de sensibilidad, objetivos ni cambios de configuración.
10. **No es un sistema de alertas.** Nada de prioridades "urgentes" ni lenguaje de alarma (ADR-0014). Para hipoglucemias están las alarmas de la bomba.

## Arquitectura (resumen)

- `apps/mcp`: Next.js con Tailwind v4. Incluye la landing `/`, `/terminos`, `/api/mcp` (`mcp-handler` 2.x), `/login`, `/oauth/consent`, `/conexiones` y `.well-known/*` (ADR-0023). No hay dashboard ni chat sobre datos reales. `/probar` es una demo pública: corre el mismo registro de tools sobre `SyntheticDataSource` con un LLM externo (Gemini por defecto, o Anthropic), con 10 preguntas por IP al día y 200 en total (`private.playground_usage`, solo hashes de IP con sal). Los admins (`ADMIN_USER_IDS`) no tienen límite (ADR-0022, `apps/mcp/README.md`).
- `apps/worker`: Python (uv, FastAPI). Expone `/sync` y `/admin/link`, protegidos con HMAC, y tiene el cliente CareLink vendorizado en `apps/worker/carelink/` (ver `UPSTREAM.md`). Lo dispara pg_cron mediante pg_net, solo cuando a algún vínculo le toca sincronizar.
- `packages/analytics`: la **única** implementación de las métricas que calculamos nosotros (ventanas de varios días, GMI, CV, eventos, AGP, patrones, respuesta a comidas, stats de la 780G y highlights). Si CareLink ya entrega una métrica para la ventana pedida, se usa la de CareLink y no se recalcula (ADR-0015). Son funciones puras, deterministas y con tests.
- `packages/db`: migraciones de Supabase (fuente de verdad del esquema) y tipos generados.
- `packages/schemas`: contratos zod de las salidas de analytics y de las tools.
- `packages/tools`: el registro único de tools y prompts MCP, con el acceso a datos mediante el JWT del usuario (RLS). `apps/mcp` solo lo monta.
- **Las tools viven en un único registro**, que se puede reutilizar si algún día hay una web. No dupliques lógica de análisis. Las descripciones de las tools son parte del producto: deben estar escritas para agentes (Claude o Duet).

## Convenciones

- pnpm + Turborepo. TypeScript `strict`, ESLint, Prettier y Vitest. En Python: Ruff, mypy y pytest.
- Timestamps en UTC (`timestamptz`). Los "días" se calculan con la zona horaria del perfil.
- Glucosa en mg/dL como `smallint`. Rango objetivo por defecto: 70-180.
- Los cambios de esquema se hacen solo mediante migraciones en `packages/db/supabase/migrations`.
- **Commits y PRs solo a nombre del usuario:** sin trailer `Co-Authored-By` de Claude ni líneas "Generated with Claude Code". Autor y committer: el correo noreply de GitHub del usuario.
- Los datos de prueba son **sintéticos**. Nunca se commitean datos reales ni payloads reales sin anonimizar.
- Los secretos van en las variables de entorno de cada proyecto Vercel o en Supabase Vault. Nunca se commitean ni se escriben en `NEXT_PUBLIC_*`.
- Límites de plataforma a tener en cuenta:
  - Vercel Hobby: cron 1 vez al día, funciones de 300 s, 4 h de CPU activa al mes, uso no comercial.
  - Supabase Free: 500 MB, sin backups, pausa tras 7 días de inactividad.
  - No uses nada que amarre el proyecto a Hobby.
