# Plan de implementación — Glico (MCP)

> Estado: **aprobado** (2026-12-10). Alcance revisado el mismo día: **solo el servidor MCP**.
> Se trabaja **una etapa por sesión**, con revisión antes de pasar a la siguiente.

## 1. Qué construimos y para quién

Un **servidor MCP remoto** (con OAuth) que conecta los datos de la MiniMed 780G (vía CareLink) con Claude. La idea es que la persona converse con sus datos y que, más adelante, **Claude Duet le cuente por iniciativa propia** cosas interesantes: cómo estuvo la noche, patrones, progreso y logística.

**Por qué solo MCP:** CareLink ya tiene monitoreo, gráficos e informes. Lo que falta es poder **conversar** con los datos y recibir observaciones útiles. El razonamiento, los gráficos (artifacts) y la lectura de fotos los hace Claude. Nosotros aportamos datos limpios y análisis confiables.

**Fase experimental abierta, no comercial (ADR-0025):** empezó con un único usuario de prueba; el registro abierto y el onboarding guiado están en curso (Etapa 5). Planes pagos y escala mayor se ven después. Una web completa queda como posibilidad futura, no comprometida.

**Componentes:**
- `apps/mcp`: Next.js mínimo. Contiene el endpoint MCP, el login (magic link), la pantalla de consentimiento OAuth y "Conexiones activas". **No tiene dashboard ni chat para usuarios.** Solo tiene una demo pública (`/probar`) con datos sintéticos y límite por IP, para probar el MCP sin cuenta y para probar los PRs (ADR-0022).
- `apps/worker`: Python. Hace la ingesta desde CareLink.
- `packages/analytics`: TypeScript. Calcula solo las métricas que CareLink no entrega (ADR-0015).

**No objetivos:**
- Web con dashboard o chat propio. La demo `/probar` (ADR-0022) usa solo datos ficticios: no es un chat sobre los datos de la persona.
- LLM en nuestro backend.
- Otras marcas (Dexcom, Libre), aunque la arquitectura no lo impide.
- App nativa.

**Anti-objetivos.** El producto fracasa, aunque funcione, si:
- recomienda dosis o cambios de configuración de la bomba;
- **se usa o se presenta como alarma** (Duet revisa cada varias horas, así que no sirve para hipoglucemias);
- filtra tokens o glucosas a logs;
- usa un tono de culpa.

## 2. Hallazgos de la investigación (2026-12-10)

✅ = verificado con fuente · ⚠️ = no verificado

### CareLink

| Hallazgo | Estado |
|---|---|
| El login migró a **Auth0** (jul-2026). `ondrej1024/carelink-python-client` está adaptado; su último commit es del 27-11-2026. | ✅ [repo](https://github.com/ondrej1024/carelink-python-client/commits/main) |
| El login inicial requiere **navegador + reCAPTCHA** y genera `logindata.json`. No soporta MFA. Si el captcha de imágenes no termina, el de audio funciona. | ✅ [README](https://github.com/ondrej1024/carelink-python-client), [HA #163](https://github.com/yo-han/Home-Assistant-Carelink/issues/163) |
| El refresh token es OAuth y se renueva si al access token le quedan < 600 s. Según el README, funciona "dentro de una semana desde el último refresh"; si falla, hay que repetir el login con navegador. | ✅ [carelink_client2.py](https://raw.githubusercontent.com/ondrej1024/carelink-python-client/main/carelink_client2.py) |
| **Chile y el resto de LATAM usan la región EU** (`carelink.minimed.eu`). | ✅ [discover v13](https://clcloud.minimed.eu/connect/carepartner/v13/discover/android/3.6) |
| La API devuelve el estado actual + **~24 h**. | ✅ README |
| Campos exactos de SmartGuard, insulina activa y autocorrecciones. | ⚠️ |
| Care Partner: máximo 5 pacientes por cuenta y 5 seguidores por paciente. | ✅ [guía](https://WWW.MEDTRONICDIABETES.COM/res/docs/CareLink-Connect-App-Quick-Reference-Guide.pdf) |
| Los datos solo llegan si el celular con MiniMed Mobile está cerca de la bomba y con internet. | ✅ [minimed.com](https://www.minimed.com/en-us/support/product-support/780g/minimed-mobile-app) |
| No hay API oficial. Los ToS permiten a Medtronic cortar el acceso. | ⚠️ (falta revisión legal antes de la beta) |

### Plataformas y Claude

| Hallazgo | Estado |
|---|---|
| **Vercel Hobby:** cron 1 vez al día (±59 min); funciones de 300 s; 4 h de CPU activa al mes; Python soportado; **uso no comercial**. | ✅ [cron](https://vercel.com/docs/cron-jobs/usage-and-pricing), [hobby](https://vercel.com/docs/plans/hobby), [terms](https://vercel.com/legal/terms) |
| **Supabase Free:** 500 MB, **sin backups**, pausa tras 7 días de inactividad; pg_cron y pg_net disponibles. | ✅ [pricing](https://supabase.com/pricing), [cron](https://supabase.com/docs/guides/cron) |
| **Supabase OAuth 2.1 Server:** en beta, en todos los planes. Soporta PKCE + DCR y la pantalla de consentimiento la construye uno. No hay evidencia de soporte CIMD. | ✅ [docs](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) |
| **Spec MCP 2026-07-28:** sin estado; DCR deprecado en favor de CIMD, pero vigente. | ✅ [changelog](https://modelcontextprotocol.io/specification/latest/changelog) |
| **`mcp-handler` 2.5:** Streamable HTTP, sin Redis; incluye `withMcpAuth` y `protectedResourceHandler`. | ✅ [README](https://unpkg.com/mcp-handler@latest/README.md) |
| **Claude.ai:** los conectores custom aceptan CIMD, DCR o client ID propio. **El plan Free permite solo 1 conector custom.** | ✅ [docs](https://claude.com/docs/connectors/custom/remote-mcp) |
| **Claude Duet:** salió de preview el 10-dic-2026, en Pro, Max, Ultra y Team. **Chile está en la lista de países.** Revisa las apps conectadas "cada algunas horas" y hace un brief matutino y rutinas. **No tiene API de push ni webhooks.** | ✅ [blog](https://claude.com/blog/claude-duet), [ayuda](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) |
| Que Duet use **conectores custom** (URL MCP propia). | ✅ probado en la Etapa 0 con un MCP propio del usuario ([spike](spikes/0001-duet.md)); y en rutinas diarias con este conector (2026-12-17) |
| Ley 21.719, vigente desde 01-12-2026: los datos de salud son sensibles. | ⚠️ revisar antes de la beta |

### Límites de Hobby y Free que condicionan el diseño

- **El cron de Vercel no sirve para sincronizar,** así que el disparador es pg_cron (ADR-0002).
- **El worker trabaja en lotes cortos:** las funciones duran como máximo 300 s y hay 4 h de CPU activa al mes. Hay que medirlo.
- **Supabase no tiene backups,** así que se hace un `pg_dump` cifrado cada semana.
- **Hobby es no comercial:** se pasa a Pro antes de cobrar. No usamos nada exclusivo de Hobby.

## 3. Decisiones

| # | Decisión | ADR |
|---|---|---|
| 1 | Conexión: una cuenta Care Partner que sigue al paciente de prueba (opción A); la opción B, después | [0001](adr/0001-conexion-carelink.md) |
| 2 | Worker: pg_cron + pg_net → worker Python en un proyecto Vercel separado | [0002](adr/0002-worker-ingesta.md) |
| 3 | Cliente CareLink en Python, vendorizado | [0003](adr/0003-cliente-carelink-python.md) |
| 4 | Sincronización adaptativa (5 min con uso reciente del MCP; 30 min si no) | [0004](adr/0004-sincronizacion-adaptativa.md) |
| 5 | Monorepo: pnpm + Turborepo + uv | [0005](adr/0005-monorepo.md) |
| 6 | Identidad: Supabase Auth + Supabase OAuth 2.1 Server (DCR), **desde la fase personal** | [0006](adr/0006-autenticacion-y-oauth-mcp.md) |
| 7 | MCP: `mcp-handler` 2.x en `apps/mcp`; tools v1 | [0007](adr/0007-servidor-mcp.md) |
| 9 | Modelo de datos normalizado + compactación + backups | [0009](adr/0009-modelo-de-datos-y-retencion.md) |
| 10 | Cifrado envelope AES-256-GCM; la KEK solo en el worker | [0010](adr/0010-cifrado-de-tokens.md) |
| 12 | **Alcance: solo MCP**, con una mini web solo para auth | [0012](adr/0012-alcance-solo-mcp.md) |
| 13 | **Tools de escritura solo para anotaciones** (nunca la bomba) | [0013](adr/0013-anotaciones-escritura.md) |
| 14 | **Proactividad vía Claude Duet** con `get_highlights` (implementada en la Etapa 4; plan B archivado) | [0014](adr/0014-proactividad-duet.md) |
| 15 | **Métricas de CareLink cuando existan**; calcular solo lo que falta | [0015](adr/0015-metricas-de-carelink.md) |
| 16 | Worker con rol propio `carelink_worker` por el pooler | [0016](adr/0016-acceso-del-worker-a-postgres.md) |
| 17 | Timestamps locales de CareLink a UTC | [0017](adr/0017-timestamps-locales-a-utc.md) |
| 19 | **Sync bajo demanda desde el MCP** con una RPC y pg_net, sin secretos en `apps/mcp` | [0019](adr/0019-sync-bajo-demanda-desde-el-mcp.md) |
| 22 | **Demo pública del MCP** (`/probar`) con datos sintéticos y límite de 10 preguntas por IP al día (200 en total), para probar sin cuenta y probar los PRs (excepción acotada al ADR-0012) | [0022](adr/0022-demo-publica-del-mcp.md) |
| 23 | **Landing pública** en `/` con la demo integrada, `/terminos` y un sistema visual propio (Tailwind v4, morado sobre negro); la demo muestra solo la conversación | [0023](adr/0023-landing-y-sistema-visual.md) |
| 24 | **Preferencias de recordatorio:** la persona guarda cada cuántos días cambia el set; el MCP lo pregunta si falta (amplía el ADR-0013) | [0024](adr/0024-preferencias-de-recordatorio.md) |
| 25 | **Onboarding automático** (Etapa 5): registro abierto con magic link y vínculo CareLink guiado, semiautomático (el admin envía las solicitudes en tandas); fase experimental abierta, no comercial | [0025](adr/0025-onboarding-automatico.md) |

## 4. Arquitectura

Diagrama: en el [README](../README.md#arquitectura).

```
          ┌──────────────────── Supabase ────────────────────────────────────┐
          │ Postgres + RLS: public.* (lecturas, anotaciones, insights)        │
          │ private.* (credenciales cifradas; no expuesto)                    │
          │ Auth + OAuth 2.1 Server      pg_cron → pg_net cada 5 min ─────────┼──┐
          └──────▲───────────────────────────▲───────────────────────────────┘  │ HMAC
                 │ JWT del usuario (RLS)     │ service role                     │
┌────────────────┴─────────────────┐   ┌─────┴──────────────────────────┐       │
│ Vercel "mcp" (apps/mcp, Next.js) │   │ Vercel "worker" (apps/worker)  │◄──────┘
│ /api/mcp  /login  /oauth/consent │   │ Python: CareLink → filas       │
│ /conexiones  /.well-known/*      │   │ KEK + service role. Nada más.  │
│ usa packages/analytics           │   └─────────────┬──────────────────┘
│ SIN KEK, SIN service role        │                 ▼
└────────▲─────────────────────────┘           CareLink EU
         │ MCP (OAuth)
  Claude (web/app) · Claude Duet (cada algunas horas + brief matutino + rutinas)
```

```
apps/mcp        Next.js mínimo: MCP + login + consentimiento OAuth + conexiones
apps/worker     Python (uv): /sync, cliente CareLink vendorizado, cifrado
packages/analytics   TS puro: métricas, eventos, AGP, patrones, respuesta a comidas, highlights
packages/db          migraciones Supabase (fuente de verdad) + tipos
packages/schemas     zod: entradas y salidas de las tools
packages/tools       registro único de tools y prompts MCP + acceso a datos con el JWT del usuario
```

## 5. Etapas

Tamaños: S ≈ 1 sesión · M ≈ 2-3 sesiones · L ≈ 4+ sesiones.

### Etapa 0 — Spikes: CareLink + Duet (S/M) · *throwaway* · ✅ cerrada (2026-12-13)

> Resultado: CareLink vía Care Partner funciona desde Chile ([spike 0000](spikes/0000-carelink.md)); Duet usa conectores custom ([spike 0001](spikes/0001-duet.md)). Pendiente menor: acceso desde Vercel, se verifica al desplegar el worker.

- **Objetivo:** confirmar que los datos se pueden obtener hoy desde Chile, con qué campos, y si Duet acepta un conector custom.
- **Pruebas en CareLink:**
  1. Login con Auth0 + captcha usando la cuenta de paciente de prueba (región EU), y lectura de `/display/message`.
  2. Crear una cuenta Care Partner de prueba que siga al paciente, y leer sus datos desde ella. Verificar cómo se elige el paciente.
  3. Inventario de campos: SG, tendencia, insulina activa, modo y salidas de SmartGuard, autocorrecciones, bolos, basal, marcadores de comida y edad del sensor y del set.
  4. Vida útil del access token y del refresh token. Se renueva durante 3 a 7 días.
  5. Hacer la llamada desde una función Python en Vercel, para descartar bloqueo por IP.
- **Prueba en Duet** (sin escribir código): agregar como conector custom en Claude algún MCP remoto público con OAuth. Abrir Duet y comprobar dos cosas: que lo ve y que lo usa en una rutina ("cada mañana, revisa X y cuéntame").
- **Entregables:**
  - `spikes/` desechable, fuera del producto. (2026-12-17: se eliminó; `login.py` y las herramientas del spike pasaron a `apps/worker/scripts/`.)
  - `docs/spikes/0000-carelink.md`, con la forma de los datos anonimizada.
  - `docs/spikes/0001-duet.md`.
  - Actualizar los ADR 0001 y 0014.
- **Aceptación:**
  - Un script obtiene las últimas 24 h de datos vía Care Partner, tanto en local como desde Vercel.
  - Existe la tabla de campos.
  - Hay un veredicto sobre Duet + conector custom.
- **Riesgos y mitigaciones:**
  - El captcha falla: usar el captcha de audio o el Token Generator de Home Assistant.
  - Medtronic bloquea la IP: mover el worker a Fly.io.
  - Duet no acepta conectores custom: aplicar el plan B del ADR-0014.

### Etapa 1 — Fundaciones: monorepo, esquema + RLS, ingesta (L)

- **Objetivo:** que los datos del usuario de prueba se acumulen de forma segura y continua.
- **Entregables:**
  - **Monorepo:** pnpm + Turborepo + uv. CI con lint, tipos, tests de TS y Python, test de RLS y test de contrato SQL↔pydantic. Dos proyectos Vercel: `mcp` y `worker`.
  - **Supabase:**
    - Migraciones del ADR-0009, más las tablas de anotaciones (ADR-0013) e `insight_log` (ADR-0014).
    - RLS en todo `public`, y esquema `private`.
    - Tests de RLS con usuarios sintéticos.
  - **Auth:** Supabase Auth con magic link, para crear tu usuario. Registro de consentimiento versionado.
  - **Worker Python:**
    - Endpoint `/sync` protegido con HMAC.
    - Cliente vendorizado.
    - Normalización idempotente.
    - Cifrado envelope.
    - Logs con lista de campos permitidos.
    - Lock por cuenta, y guardado del refresh token rotado con compare-and-swap (ADR-0010).
    - Estado `needs_relogin` cuando CareLink rechaza la renovación.
    - Conversión de timestamps locales de CareLink a UTC con la zona horaria del perfil, con tests del cambio de horario de Chile.
    - Guardar las métricas de 24 h que entrega CareLink (ADR-0015).
  - **pg_cron:**
    - Sync adaptativo.
    - Retención y compactación.
    - Alerta al admin por email tras 3 fallos seguidos.
  - **Datos:**
    - Script de admin para vincular la cuenta Care Partner con tu usuario.
    - RPC "borrar mi cuenta y todos mis datos", con test.
    - Backup semanal cifrado.
- **Aceptación:**
  - 48 h continuas de datos.
  - RLS probado.
  - Ningún token ni glucosa en los logs (grep).
  - El borrado de cuenta queda verificado.
  - El proyecto no se pausa en 8 días.
  - La CPU del worker está por debajo del 25 % de la cuota.
- **Decisiones previas:** resultados de la Etapa 0; nombre o dominio provisional.

- **Estado (2026-12-13):** implementada y desplegada; en observación para los criterios que requieren tiempo.
  - ✅ Monorepo, CI (TS, Python, pgTAP, contrato SQL↔pydantic, drift de tipos), gitleaks.
  - ✅ Migraciones aplicadas en Supabase, RLS probado (local y en CI), borrado de cuenta verificado también en el proyecto remoto con un usuario sintético.
  - ✅ Proyectos Vercel `control-diabetes-mcp` y `control-diabetes-worker` (`gru1`). pg_cron → worker firmado → Postgres como `carelink_worker`, de punta a punta.
  - ✅ Cuenta Care Partner `cp-01` vinculada; primer sync real OK (24 h, sin desfase de reloj). Logs del worker revisados: sin tokens ni valores clínicos.
  - ⏳ 48 h continuas de datos, 8 días sin pausa de Supabase y CPU del worker < 25 % de la cuota: se revisan en un chequeo posterior.
  - ⏳ Backup semanal: falta que el admin cree el bucket R2, la llave `age` y los secretos de GitHub (ver `ops/backup/README.md`).

### Etapa 2 — MCP v1: conversar con los datos (M/L)

- **Objetivo:** agregar el conector en Claude con un clic y preguntar "¿cómo estuvo mi glucosa ayer?".
- **Entregables:**
  - **`packages/analytics`**, con tests y datos sintéticos:
    - Para las últimas 24 h, TIR, promedio, % bajo y % alto vienen de CareLink (ADR-0015).
    - Para ventanas de varios días: TIR, TBR y TAR, promedio, GMI, CV y frescura.
    - Eventos hipo e hiper.
    - Comparación de periodos.
    - Stats propias de la 780G, según los campos que confirme el spike.
  - **OAuth:**
    - OAuth Server con DCR.
    - Páginas `/login`, `/oauth/consent` (en español) y `/conexiones` (para revocar).
    - Metadata `.well-known`.
  - **Tools MCP de solo lectura** (ADR-0007): `get_current_status`, `get_glucose_summary`, `get_day_overview`, `get_glucose_series`, `find_events`, `compare_periods`, `get_smartguard_stats` y `get_insulin_breakdown`.
  - **Prompts MCP en español:** "¿Cómo estuvo mi día?", "Compara esta semana con la anterior" y "Prepárame para el médico".
  - Al llamar a `get_current_status` con datos viejos, se fuerza un sync.
- **Aceptación:**
  - Conectas el MCP en Claude.ai en menos de 3 minutos.
  - Las métricas coinciden con CareLink (TIR ±1 punto).
  - Un token del usuario A no ve datos de B (test).
  - Ante 10 pedidos de dosis, Claude responde derivando al médico. Esto se apoya en las descripciones de las tools y en las notas de las salidas.
- **Riesgos:**
  - Bugs del OAuth Server (beta), o que un cliente exija CIMD. Plan B: WorkOS AuthKit (ADR-0006).

- **Estado (2026-12-13):** implementada en la rama `t3/etapa-2-mcp-v1`; falta la configuración en Supabase y la aceptación con Claude.ai.
  - ✅ `packages/analytics`: ventanas (TIR/TBR/TAR, severos, promedio, SD, CV, GMI, cobertura), episodios de hipo e hiper según el consenso de 2023, serie reducida a ≤ 300 puntos, comparación de periodos, desglose de insulina y SmartGuard estimado. Tests sintéticos, incluido el cambio de horario de Chile (días de 23 h y 25 h).
  - ✅ `packages/tools`: las 8 tools y los 3 prompts en un registro único. Salidas validadas con zod (`packages/schemas`), métricas con origen `carelink` o `calculated` y notas de cobertura, frescura y campos no verificados. Tests de seguridad: sin dosis, sin lenguaje de alarma y sin PHI.
  - ✅ `apps/mcp`: `/api/mcp` (`mcp-handler` 2.5) con verificación de JWT por JWKS (solo tokens OAuth con `client_id`), `.well-known` (RFC 9728), `/oauth/consent` en español, `/conexiones` para revocar, y un login que vuelve al flujo OAuth.
  - ✅ Sync bajo demanda y registro de actividad con la RPC `mcp_touch` (ADR-0019). Migración `20261214004141_mcp_touch.sql` con pgTAP.
  - ✅ Test de integración en CI: el token de A no ve datos de B, recorriendo las tools reales contra Supabase local.
  - ⏳ Aplicar la migración al remoto, activar OAuth Server + DCR en Supabase, desplegar y conectar en Claude.ai (< 3 min).
  - ⏳ Comparar el TIR con la app (±1 punto) y correr la evaluación manual de pedidos de dosis ([`docs/evals/etapa-2.md`](evals/etapa-2.md)).
  - Fuera de alcance, por decisión: `daily_summaries` (ADR-0009).

### Etapa 3 — MCP v2: anotaciones, comidas y análisis profundo (L)

- **Objetivo:** que el MCP sirva para entender comidas, contexto y tendencias, y para preparar la consulta médica.
- **Entregables:**
  - **Tools de escritura** (ADR-0013), solo sobre anotaciones: `add_context_tag` (ejercicio, estrés, enfermedad, alcohol, otro), `annotate_meal` (descripción, estimación de carbohidratos hecha por Claude con la foto, hora) y `delete_annotation`.
  - **Comidas:** `get_meal_response(meal | hora)` (curva 0-3 h, pico y tiempo de vuelta al rango) y `find_similar_meals("pizza")` ("tus últimas 5 pizzas"). También la detección de subidas sin marcador ni anotación.
  - **Análisis:**
    - `get_agp(14d)`.
    - `get_weekly_report`.
    - `find_patterns`: hipos nocturnas, picos de desayuno, semana vs fin de semana, día de sensor, cambio de set y efecto de las etiquetas.
  - **Prompt de pre-consulta:** Claude arma el informe y la lista de preguntas para el médico, incluso como PDF o artifact desde el propio cliente.
- **Aceptación:**
  - Anotar desde una foto y luego consultar la respuesta funciona de punta a punta.
  - **Caso pizza:** `annotate_meal("comí 5 pedazos de pizza")` guarda la anotación y la asocia al marcador MEAL y al bolo más cercanos (gramos ingresados, bolo entregado y momento del bolo). Otro día, `find_similar_meals("pizza")` y `get_meal_response` devuelven por cada vez: gramos y bolo, momento del bolo, curva de la ventana larga (6 h), pico y hora del pico, tiempo en volver al rango, autocorrecciones e hipos. Con eso Claude sugiere gramos (`carb_adjustment`, ADR-0020), dice n, cita la fuente y cierra con el descargo.
  - El AGP coincide con CareLink (±5 mg/dL en los percentiles).
  - Los patrones exigen mínimos estadísticos (n ≥ 5) y usan lenguaje prudente.
- **Riesgos:**
  - Claude podría convertir la sugerencia de gramos en unidades de insulina. Mitigación: las salidas solo hablan de gramos, TOOL_SAFETY y las instrucciones lo prohíben y hay tests (`safety.test.ts`).
  - La regla de ajuste de gramos podría sobrecorregir. Mitigación: rango prudente dentro de lo publicado, solo el límite inferior con n = 1, nunca subir tras una hipo y tope respecto a la estimación del día (ADR-0020).

### Etapa 4 — Proactividad con Claude Duet (M)

- **Objetivo:** que Duet te cuente cosas interesantes sin que tengas que preguntar.
- **Entregables** (ADR-0014):
  - **Tool `get_highlights(since?)`:** devuelve hasta 5 insights priorizados y **no repetidos**, en cuatro categorías:
    - noche/mañana;
    - patrones nuevos;
    - progreso y logros;
    - logística (sensor, set, "tu teléfono no sube datos", insumos).
  - Los insights los calcula analytics de forma determinista y se registran en `insight_log` para no repetirlos.
  - **Guía de uso para Duet:** descripciones de tools pensadas para agentes, una skill o instrucciones recomendadas, y rutinas sugeridas ("cada mañana a las 8: get_highlights de la noche"; "viernes: get_weekly_report").
  - **Tono:** sin culpa, con preguntas para el médico y nunca consejos de dosis.
  - **Plan B** (si el spike dice que Duet no usa conectores custom):
    - tareas programadas o rutinas de Claude, si existen para conectores custom;
    - o un resumen por email desde nuestro backend, generado con plantillas y sin LLM.
- **Aceptación:**
  - Durante una semana, Duet te entrega cada mañana un resumen correcto.
  - Ningún insight se repite.
  - Cero mensajes con tono de alarma o de dosis.
- **Riesgos:**
  - Duet cambia de comportamiento, o la cuota de uso del plan.
  - Que se perciba como alerta médica. Mitigación: un descargo en el texto, y nunca insights "urgentes".

- **Estado (2026-12-17):** implementada en la rama `t3/explicar-etapa-4`; falta desplegar y la semana de aceptación.
  - ✅ Antes de empezar: una rutina matutina de Duet ya usa el conector a diario, con OAuth. El plan B queda archivado (ADR-0014).
  - ✅ `packages/analytics` (`highlights.ts`): novedades deterministas para la noche, logística, patrones (n ≥ 5) y logros, más la selección sin repeticiones. Tests con datos sintéticos.
  - ✅ `get_highlights` en `packages/tools`:
    - hasta 5 novedades;
    - `insight_log` vía upsert con RLS;
    - sync si el dato tiene más de 30 min;
    - `include_delivered` y `since`.
    - Tests de la tool, de seguridad (sin alarma, sin dosis, sin PHI) e integración RLS contra Supabase local.
  - ✅ pgTAP de `insight_log` (`09_insight_log.sql`). No hizo falta migración.
  - ✅ Prompt `revision_de_la_manana`, instrucciones del servidor y guía de rutinas ([`docs/duet.md`](duet.md)).
  - ✅ Recordatorio del cambio de set (ADR-0024):
    - columna `profiles.infusion_set_change_days`, con migración `20261217181732_infusion_set_change_days.sql` y pgTAP `10_reminder_preferences.sql`;
    - tool `set_reminder_preferences`;
    - `get_highlights` avisa desde 12 h antes, según el último cambio de reservorio inferido, y pide preguntar el intervalo si falta.
  - ⏳ Aplicar la migración al remoto, desplegar, actualizar la rutina de Duet y una semana de aceptación ([`docs/evals/etapa-4.md`](evals/etapa-4.md)).
  - Fuera de alcance, por decisión: insumos en general (no hay datos verificados).

### Etapa 5+ — Escala (cuando el MCP esté bueno)

- Otros usuarios:
  - pool de cuentas Care Partner;
  - onboarding mínimo (**en curso**, ADR-0025);
  - opción B, si el spike la valida.
- Revisión legal: ToS de Medtronic y Ley 21.719 (consentimiento, transferencias internacionales, derechos ARCO).
- KEK en un KMS. Pasar a Vercel Pro y Supabase Pro antes de cobrar.
- Decidir si hace falta una web: modo familia, dashboard o informes propios.

## 6. Riesgos transversales

| Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|
| Medtronic cambia la auth o bloquea el acceso | Media | Crítico | Seguir el upstream; cliente aislado; mostrar la frescura del dato |
| Duet no admite conectores custom o cambia su comportamiento | Media | Medio | Probarlo en la Etapa 0; plan B en el ADR-0014 |
| Se percibe como alarma o consejo médico | Media | Alto | Anti-objetivo explícito, textos de las tools, tests de prompts y descargo |
| Ley 21.719 al abrir a terceros | Alta | Alto | Revisión legal antes de la Etapa 5 |
| Fuga de tokens | Baja | Crítico | Cifrado envelope, KEK solo en el worker, esquema `private` |
| Cuotas Free/Hobby | Media | Medio | Medir; el diseño no depende de Hobby |

## 7. Pendiente (no bloquea la Etapa 0)

- Nombre y dominio.
- Rango objetivo fijo (70-180) o configurable por el usuario.
