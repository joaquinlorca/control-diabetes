# apps/mcp

Next.js mínimo: `/api/mcp`, login con magic link, consentimiento OAuth, `/conexiones`, `/cuenta` y `.well-known/*` (ADR-0012). Además tiene una demo pública con datos ficticios, `/probar` (ADR-0022).

## Demo pública (`/probar`)

Es un chat donde cualquiera puede probar el MCP **sin cuenta**: pregunta como en Claude y ve qué tools usa el modelo y qué devuelven. También sirve para probar cada PR en su **deploy de preview** antes de mergear. Está pensada para enlazarla desde una futura landing ("pruébalo aquí").

- Corre el registro único de `packages/tools` en proceso: las mismas descripciones, schemas, instrucciones del servidor y textos de error que ve Claude.ai.
- **Usa solo datos sintéticos** (`SyntheticDataSource`: 90 días inventados y deterministas de una persona ficticia). Nunca lee una cuenta real ni envía datos reales a un proveedor de LLM.
- **Límite:** 10 preguntas por IP al día (UTC) y 200 en total. Cada llamada al chat cuenta. La base solo guarda un HMAC de la IP con `PLAYGROUND_IP_SALT` y el día (`private.playground_usage`, se borra a los 2 días). Si falta la sal o la base no responde, la demo queda cerrada (falla cerrada).
- **Admins sin límite:** si inicias sesión (`/login`) y tu `user.id` está en `ADMIN_USER_IDS`, no se cuenta y ves el proveedor y el modelo.
- El modelo lo pone un proveedor externo, en un loop de tool use con un máximo de 12 llamadas por turno:
  - **Gemini** (por defecto si existe `GEMINI_API_KEY`): `gemini-flash-latest`, tier gratis, `@google/genai` con API `v1beta`. Reintenta 2 veces ante un 503.
  - **Anthropic** (`PLAYGROUND_PROVIDER=anthropic`, de pago): `claude-opus-5-5`.
- ⚠️ Con Gemini validas el **contrato** (schemas, descripciones, salidas, errores, prompts y confirmaciones), pero **no** cómo razona Claude.
- Muestra cada llamada a tool con su input y output (colapsables) y el resumen del razonamiento. Permite elegir un prompt MCP y reiniciar la conversación. Las tools que escriben piden **Permitir / Rechazar**.
- **No guarda la conversación.** Los logs son solo eventos con lista blanca (`tool_call`, `prompt_get`, `playground_turn`, `playground_limit`), sin contenido ni IPs.
- Los POST exigen que el `Origin` coincida con el host (403 si no).

### Correrla en local

Necesitas Docker (para el Supabase local) y una key de Gemini.

```bash
pnpm install
cd packages/db && supabase start -x studio,imgproxy,storage-api,realtime,edge-runtime,logflare,vector
supabase db reset                      # aplica las migraciones, incluida la del contador
supabase status                        # muestra API URL y Publishable key (son locales)
cd ../../apps/mcp
```

Crea `apps/mcp/.env.local` (está en `.gitignore`; no lo commitees):

```bash
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Publishable key de supabase status>
PLAYGROUND_IP_SALT=<cualquier texto, p. ej. el resultado de: openssl rand -hex 32>
GEMINI_API_KEY=<tu key de Google AI Studio>
```

Después corre `pnpm dev` y abre <http://localhost:3000/probar>. En local, todas tus peticiones comparten la misma IP, así que el límite de 10 aplica. Para reiniciarlo, usa `supabase db reset` o borra las filas de `private.playground_usage`. Para no tener límite en local, agrega tu UUID en `ADMIN_USER_IDS` e inicia sesión. El magic link local llega a Mailpit (<http://127.0.0.1:54324>).

### Variables de entorno (proyecto Vercel `control-diabetes-mcp`)

| Variable | Entorno | Qué es |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production y Preview (✅) | Valores públicos de Supabase. La RPC del contador también los usa. |
| `PLAYGROUND_IP_SALT` | Production y Preview, **secreta** | Sal del hash de IP. Sin ella la demo queda cerrada para no admins. Genérala con `openssl rand -hex 32`. |
| `GEMINI_API_KEY` | Preview (✅ 2026-12-16) y Production, **secreta** | De Google AI Studio (tier gratis). Si falta, la página dice que la demo no está disponible. |
| `ADMIN_USER_IDS` | Preview (✅) y Production | UUIDs de `auth.users` sin límite de preguntas. |
| `ANTHROPIC_API_KEY` | opcional, secreta | De pago. Solo con `PLAYGROUND_PROVIDER=anthropic`. |
| `PLAYGROUND_PROVIDER` | opcional | `gemini` o `anthropic`. Por defecto: `gemini` si existe `GEMINI_API_KEY`. |
| `PLAYGROUND_MODEL` | opcional | Modelo del proveedor elegido. Por defecto: `gemini-flash-latest` o `claude-opus-5-5`. |

Cómo cargarlas sin imprimir valores (el valor se pega cuando el CLI lo pide):

```bash
npx vercel@latest env add PLAYGROUND_IP_SALT production --sensitive --scope <equipo> --project control-diabetes-mcp
npx vercel@latest env add GEMINI_API_KEY production --sensitive --scope <equipo> --project control-diabetes-mcp
```

Las variables nuevas solo aplican a los deploys posteriores.

### Supabase Auth: redirect URLs de los previews

Solo hace falta para entrar como admin en un preview. El magic link vuelve a `https://<host-del-preview>/auth/callback`, y Supabase solo acepta un `emailRedirectTo` que esté en **Redirect URLs** (proyecto `jhyevoxzpqtuudrqwwtv`). ✅ El 2026-12-16 se agregó el comodín `https://control-diabetes-*-<equipo>.vercel.app/**`. En los comodines de Supabase, `*` no cruza `.` ni `/`. El Site URL sigue siendo producción.

### Vercel Deployment Protection

Los previews están protegidos con **Vercel Authentication**, así que solo tú los abres. Producción es pública: ahí vive la demo para todos.

### Diferencias conocidas con Claude.ai

- El system prompt no es el de Claude.ai, que no es público: tiene un preámbulo corto, las instrucciones del servidor y la fecha.
- Los datos son sintéticos: la RLS, las consultas reales y el sync bajo demanda se prueban con los tests de integración.
- Las escrituras (anotaciones, desde la Etapa 3) solo duran el request.
- El modelo puede ser distinto del que uses en Claude.ai. `gemini-flash-latest` puede tardar minutos por turno; `PLAYGROUND_MODEL` permite uno más rápido.
