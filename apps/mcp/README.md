# apps/mcp

Next.js mínimo: `/api/mcp`, login con magic link, consentimiento OAuth, `/conexiones`, `/cuenta` y `.well-known/*` (ADR-0012). Además tiene una demo pública con datos ficticios, `/probar` (ADR-0022).

## Demo pública (`/probar`)

Es un chat donde cualquiera puede probar el MCP **sin cuenta**, pensado para personas no técnicas: pregunta como en Claude y recibe la respuesta, sin ver las tools. También sirve para probar cada PR en su **deploy de preview** antes de mergear. Está en la landing (`/#probar`, sección «Pruébalo aquí») y también sola en `/probar`.

- Corre el registro único de `packages/tools` en proceso: las mismas descripciones, schemas, instrucciones del servidor y textos de error que ve Claude.ai.
- **Usa solo datos sintéticos** (`SyntheticDataSource`: 90 días inventados y deterministas de una persona ficticia). Nunca lee una cuenta real ni envía datos reales a un proveedor de LLM.
- **Límite:** 10 preguntas por IP al día (UTC) y 200 en total. Cada llamada al chat cuenta. La base solo guarda un HMAC de la IP con `PLAYGROUND_IP_SALT` y el día (`private.playground_usage`, se borra a los 2 días). Si falta la sal o la base no responde, la demo queda cerrada (falla cerrada).
- **Admins sin límite:** si inicias sesión (`/login`) y tu `user.id` está en `ADMIN_USER_IDS`, no se cuenta y ves el proveedor y el modelo.
- El modelo lo pone un proveedor externo, en un loop de tool use con un máximo de 12 llamadas por turno:
  - **Gemini** (por defecto si existe `GEMINI_API_KEY`): `gemini-flash-lite-latest`, tier gratis, `@google/genai` con API `v1beta`. Reintenta 2 veces ante un 503.
  - **Anthropic** (`PLAYGROUND_PROVIDER=anthropic`, de pago): `claude-opus-5-5`.
- ⚠️ Con Gemini validas el **contrato** (schemas, descripciones, salidas, errores y confirmaciones), pero **no** cómo razona Claude.
- Muestra solo la conversación: nunca las llamadas a tools, sus inputs y outputs ni el razonamiento. Ofrece tres preguntas de ejemplo y deja escribir cualquier otra. Las respuestas se renderizan con un Markdown mínimo que solo crea elementos React (sin HTML, enlaces ni imágenes). Las tools que escriben (hoy ninguna) pedirían **Permitir / Rechazar**.
- **No guarda la conversación.** Los logs son solo eventos con lista blanca (`tool_call`, `playground_turn`, `playground_limit`), sin contenido ni IPs.
- Los POST exigen que el `Origin` coincida con el host (403 si no).
- **Términos de Gemini (tier gratis):** la página exige mayores de 18 años y avisa que Google puede guardar, revisar con personas y usar las preguntas. Con Gemini, la demo responde **451** a visitas desde el EEE, Suiza y el Reino Unido (`x-vercel-ip-country`), porque ahí solo se permite el tier de pago.

### Correrla en local

**Opción A, la más simple (sin Docker):** usa el Supabase de producción. La demo solo usa Supabase para el contador de preguntas, nunca lee datos de nadie. Antes, la migración `20261216195306_playground_usage.sql` tiene que estar aplicada en remoto.

Crea `apps/mcp/.env.local` (git lo ignora; no lo commitees):

```bash
NEXT_PUBLIC_SUPABASE_URL=<Project URL de Supabase → Settings → API>
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Publishable key, misma página; es pública>
PLAYGROUND_IP_SALT=<cualquier texto, p. ej. openssl rand -hex 32>
GEMINI_API_KEY=<tu key de Google AI Studio>
```

Después corre `pnpm install` y luego `pnpm --filter @cd/mcp dev`, y abre <http://localhost:3000/probar>. En local tus peticiones se cuentan como una IP más (10 al día, también contra el tope global de producción). El login de admin no funciona en local con esta opción, porque `localhost` no está en las Redirect URLs de Supabase.

**Opción B, con Docker:** un Supabase local, útil si cambias migraciones o quieres un contador aparte. Primero corre `cd packages/db && supabase start -x studio,imgproxy,storage-api,realtime,edge-runtime,logflare,vector && supabase db reset`. Luego usa en `.env.local` la URL `http://127.0.0.1:54321` y la Publishable key de `supabase status`. Para reiniciar el contador, corre `supabase db reset`. El magic link local llega a Mailpit (<http://127.0.0.1:54324>).

### Variables de entorno (proyecto Vercel `glico-mcp`)

| Variable | Entorno | Qué es |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production y Preview (✅) | Valores públicos de Supabase. La RPC del contador también los usa. |
| `PLAYGROUND_IP_SALT` | Production y Preview, **secreta** | Sal del hash de IP. Sin ella la demo queda cerrada para no admins. Genérala con `openssl rand -hex 32`. |
| `GEMINI_API_KEY` | Preview (✅ 2026-12-16) y Production, **secreta** | De Google AI Studio (tier gratis). Si falta, la página dice que la demo no está disponible. |
| `ADMIN_USER_IDS` | Preview (✅) y Production | UUIDs de `auth.users` sin límite de preguntas. |
| `ANTHROPIC_API_KEY` | opcional, secreta | De pago. Solo con `PLAYGROUND_PROVIDER=anthropic`. |
| `PLAYGROUND_PROVIDER` | opcional | `gemini` o `anthropic`. Por defecto: `gemini` si existe `GEMINI_API_KEY`. |
| `PLAYGROUND_MODEL` | opcional | Modelo del proveedor elegido. Por defecto: `gemini-flash-lite-latest` o `claude-opus-5-5`. |

Cómo cargarlas sin imprimir valores (el valor se pega cuando el CLI lo pide):

```bash
npx vercel@latest env add PLAYGROUND_IP_SALT production --sensitive --scope <equipo> --project glico-mcp
npx vercel@latest env add GEMINI_API_KEY production --sensitive --scope <equipo> --project glico-mcp
```

Las variables nuevas solo aplican a los deploys posteriores.

### Supabase Auth: redirect URLs de los previews

Solo hace falta para entrar como admin en un preview. El magic link vuelve a `https://<host-del-preview>/auth/callback`, y Supabase solo acepta un `emailRedirectTo` que esté en **Redirect URLs** (proyecto `<ref>`). ✅ El 2026-12-16 se agregó el comodín `https://control-diabetes-*-<equipo>.vercel.app/**`, y el 2026-12-26 `https://glico-*-<equipo>.vercel.app/**` (los proyectos se renombraron). En los comodines de Supabase, `*` no cruza `.` ni `/`. El Site URL es producción: `https://glico-mcp.vercel.app`. El dominio anterior, `control-diabetes-mcp.vercel.app`, sigue activo para los conectores ya instalados.

### Vercel Deployment Protection

Los previews están protegidos con **Vercel Authentication**, así que solo tú los abres. Producción es pública: ahí vive la demo para todos.

### Diferencias conocidas con Claude.ai

- El system prompt no es el de Claude.ai, que no es público: tiene un preámbulo corto, las instrucciones del servidor y la fecha.
- Los datos son sintéticos: la RLS, las consultas reales y el sync bajo demanda se prueban con los tests de integración.
- Las escrituras (anotaciones, desde la Etapa 3) solo duran el request.
- El modelo puede ser distinto del que uses en Claude.ai. Se eligió `gemini-flash-lite-latest` por velocidad: el 2026-12-16 tardó 8 a 14 s por turno, mientras que `gemini-flash-latest` tardó de 50 a 170 s y respondió 429.
