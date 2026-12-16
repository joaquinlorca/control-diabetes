# apps/mcp

Next.js mínimo: `/api/mcp`, login con magic link, consentimiento OAuth, `/conexiones`, `/cuenta` y `.well-known/*` (ADR-0012). Además tiene una herramienta de desarrollo **solo para admin**: el playground (ADR-0022).

## Playground de admin (`/admin/playground`)

Es un chat que simula cómo Claude usa este servidor MCP, para probar cambios en tools y prompts en el **deploy de preview de cada PR**, antes de mergear.

- Corre el registro único de `packages/tools` en proceso: las mismas descripciones, schemas, instrucciones del servidor y textos de error que ve Claude.ai.
- **Usa solo datos sintéticos** (`SyntheticDataSource`: 90 días inventados y deterministas). Nunca lee una cuenta real ni envía datos reales a Anthropic. Tu sesión solo sirve para comprobar que eres admin.
- Llama a la Messages API de Anthropic (por defecto `claude-opus-5-5`, con pensamiento adaptativo y `fallbacks: "default"` ante rechazos) en un loop de tool use. Hay un máximo de 12 llamadas al modelo por turno.
- Muestra cada llamada a tool con su input y output (colapsables), y el resumen del razonamiento.
- Permite elegir un prompt MCP con sus argumentos y reiniciar la conversación.
- Las tools que escriben (`readOnlyHint: false` o `destructiveHint: true`) piden **Permitir / Rechazar** antes de ejecutarse, como Claude.ai.
- **No guarda nada:** la conversación vive solo en la pestaña. Los logs son solo eventos con lista blanca (`tool_call`, `prompt_get`, `playground_turn`), sin contenido.
- Si no eres admin, o no hay sesión, la ruta responde **404**. Además, los POST exigen que el `Origin` coincida con el host.

### Variables de entorno (proyecto Vercel `control-diabetes-mcp`)

| Variable | Entorno | Qué es |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production **y Preview** | Ya existen, pero hoy solo están en Production. Sin ellas, el preview no puede ni iniciar sesión. |
| `ADMIN_USER_IDS` | Preview (y Production, si quieres el playground ahí) | UUIDs de `auth.users` separados por comas. Si está vacía, nadie entra. |
| `ANTHROPIC_API_KEY` | **Solo Preview** (recomendado) | Secreto. Nunca en `NEXT_PUBLIC_*` ni en el repo. Si falta, la página lo dice y el chat se desactiva. |
| `PLAYGROUND_MODEL` | opcional | Modelo alternativo (por ejemplo `claude-sonnet-5-5`). Por defecto: `claude-opus-5-5`. |

Cómo cargarlas sin imprimir valores (el valor se pega cuando el CLI lo pide):

```bash
npx vercel@latest env add ADMIN_USER_IDS preview --scope <equipo> --project control-diabetes-mcp
npx vercel@latest env add ANTHROPIC_API_KEY preview --sensitive --scope <equipo> --project control-diabetes-mcp
npx vercel@latest env add NEXT_PUBLIC_SUPABASE_URL preview --scope <equipo> --project control-diabetes-mcp
npx vercel@latest env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY preview --scope <equipo> --project control-diabetes-mcp
```

Las variables nuevas solo aplican a los deploys posteriores: después hay que hacer un redeploy del preview (o un push nuevo al PR).

### Supabase Auth: redirect URLs de los previews

El magic link vuelve a `https://<host-del-preview>/auth/callback`. Supabase solo acepta un `emailRedirectTo` que esté en la lista de **Redirect URLs** (Authentication → URL Configuration del proyecto `jhyevoxzpqtuudrqwwtv`). Si no está, redirige al **Site URL**, que es producción, y la sesión queda en el dominio equivocado.

Hay que agregar un comodín para los dominios de preview del proyecto. Por ejemplo:

```
https://control-diabetes-*-<equipo>.vercel.app/**
```

Ese patrón cubre las URLs por deploy (`control-diabetes-<hash>-<equipo>.vercel.app`) y por rama (`control-diabetes-mcp-git-<rama>-<equipo>.vercel.app`). En los comodines de Supabase, `*` no cruza `.` ni `/`. ⚠️ No está verificado en vivo cuál es la lista actual de Redirect URLs del proyecto.

### Vercel Deployment Protection

Los previews ya están protegidos con **Vercel Authentication** (`all_except_custom_domains`). Es una capa más: para abrir el preview tienes que haber iniciado sesión en Vercel en el navegador. El magic link se abre en ese mismo navegador, así que no hay que cambiar nada. `/api/mcp` del preview tampoco es accesible para Claude.ai, y no hace falta: para eso está el playground.

### Uso

1. Abre el preview del PR (por ejemplo, desde el comentario de Vercel en GitHub).
2. Ve a `/login`, entra con tu correo y abre el magic link en el mismo navegador.
3. Ve a `/admin/playground`.
4. Escribe una pregunta o elige un prompt MCP. Revisa qué tools eligió Claude, con qué input y qué devolvieron.

### Diferencias conocidas con Claude.ai

- El system prompt no es el de Claude.ai, que no es público: tiene un preámbulo corto, las instrucciones del servidor y la fecha.
- Los datos son sintéticos: la RLS, las consultas reales y el sync bajo demanda se prueban con los tests de integración, no aquí.
- Las escrituras (anotaciones, desde la Etapa 3) solo duran el request: no se guardan entre turnos.
- El modelo puede ser distinto del que uses en Claude.ai.
