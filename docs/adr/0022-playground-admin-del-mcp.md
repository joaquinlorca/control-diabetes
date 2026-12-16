# ADR-0022 — Playground de admin para probar el MCP con Claude

- **Estado:** aceptado (2026-12-16). Acota una excepción al ADR-0012 ("no hay chat ni LLM en nuestro backend").
- **Contexto:** cada cambio en las tools, sus descripciones o los prompts MCP es parte del producto (ADR-0007, ADR-0012). Hoy, para probarlo con Claude, primero hay que mergear y desplegar a producción, y después conectar el conector en Claude.ai. Queremos probar cada PR en su **deploy de preview de Vercel** antes de mergear. El preview no sirve como conector de Claude.ai: la URL cambia en cada deploy, está detrás de Vercel Authentication y el OAuth Server de Supabase está atado al dominio de producción.

## Opciones

1. **Seguir probando solo en producción**, con Claude.ai. Es fiel, pero el feedback llega tarde y cada error ya está publicado.
2. **Inspector MCP genérico** (por ejemplo, MCP Inspector) contra el preview. Sirve para ver schemas y llamar tools a mano, pero no muestra cómo las *elige y usa* un modelo con nuestras descripciones y prompts.
3. **Página de admin con un chat** que corre el mismo registro de tools en proceso, con la Messages API de Anthropic y un loop de tool use.

## Decisión

**Opción 3**, con estos límites, que no son negociables:

- **Solo admin.** La ruta es `/admin/playground`, más sus route handlers. Exige la sesión de Supabase de la mini web **y** que el `user.id` esté en la allowlist `ADMIN_USER_IDS` (variable de entorno). Cualquier otro caso, incluida la sesión ausente, la allowlist vacía o un usuario autenticado que no es admin, responde **404**. No se enlaza desde ninguna página. Tiene tests.
- **Es una herramienta de desarrollo, no un producto.** Nunca se muestra a usuarios finales ni se documenta como función del servicio.
- **Solo datos sintéticos.** Las tools y los prompts corren sobre `SyntheticDataSource` (`packages/tools/src/synthetic.ts`): una fuente en memoria, determinista según el timestamp, que implementa el mismo contrato `DataSource` que `SupabaseDataSource`. Contiene 90 días inventados de glucosa, insulina, comidas, estados de SmartGuard y suspensiones. **El playground nunca lee la cuenta real ni la de nadie**, y ningún dato real se envía a Anthropic. La sesión de Supabase solo sirve para identificar al admin. `touch()` no pide syncs.
- **Mismo código que `/api/mcp`.** Usa `TOOLS`, `executeTool`, `PROMPTS` y `SERVER_INSTRUCTIONS` de `packages/tools`, en proceso. Lo único que cambia es la fuente de datos. No duplica lógica de análisis ni de texto. Las descripciones y los schemas de entrada que ve el modelo son los mismos que publica el servidor MCP (hay un test que los compara), y los errores se traducen con la misma función.
- **Fidelidad, y sus diferencias conocidas:**
  - El system prompt incluye las instrucciones del servidor tal cual, más un preámbulo corto que imita a un cliente MCP y la fecha actual. No es el system prompt real de Claude.ai, que no es público.
  - Los prompts MCP se insertan como mensaje del usuario, igual que en Claude.ai.
  - Las tools que no son de solo lectura (`readOnlyHint: false` o `destructiveHint: true`) piden confirmación antes de ejecutarse, como Claude.ai. Si el admin la rechaza, el modelo recibe un `tool_result` de error.
  - Los datos son sintéticos, así que la RLS, las consultas reales a Supabase y el sync bajo demanda **no** se prueban aquí. Para eso están los tests de integración (`rls.integration.test.ts`, `mcp-call.integration.test.ts`).
  - Las escrituras (anotaciones, a partir de la Etapa 3) viven solo durante el request: no se guardan entre turnos.
  - El modelo es `claude-opus-5-5` por defecto (configurable con `PLAYGROUND_MODEL`). El modelo que use la persona en Claude.ai puede ser otro.
- **Privacidad (principio 4):**
  - No se persisten conversaciones: el historial vive solo en la memoria de la pestaña y se reenvía en cada request.
  - No se loguea contenido, glucosas ni tokens. Los logs son los mismos eventos con lista blanca (`tool_call`, `prompt_get`) más `playground_turn`, que solo lleva el resultado, la duración y un código de error.
- **Proveedor de LLM:** a la API de Anthropic solo llegan los mensajes del admin y las salidas de las tools calculadas sobre datos **sintéticos**. No hay datos de salud reales en ese flujo.
- **Secretos:** `ANTHROPIC_API_KEY` va solo en las variables de entorno del proyecto Vercel `control-diabetes-mcp` (idealmente solo en Preview), nunca en `NEXT_PUBLIC_*` ni en el repo. No es la KEK ni la service role: el aislamiento del worker (principio 2) no cambia. Si falta la key, la página lo dice y no se cae.
- **Producto:** el playground no cambia el producto. No hay chat para usuarios, ni dashboard, ni LLM al servicio de la persona.

## Consecuencias

- Cada PR se puede probar en su preview antes de mergear, con los mismos textos y schemas que verá Claude, sobre datos sintéticos estables.
- Cuando cambie el contrato `DataSource` (por ejemplo, en la Etapa 3), `SyntheticDataSource` debe implementar los métodos nuevos. El typecheck lo exige.
- **Costo:** se gastan tokens de la API de Anthropic, solo cuando el admin usa el playground. Hay un tope de pasos por turno.
- **Superficie nueva:** aparecen una ruta de admin y una API key de terceros en el proyecto MCP. Se mitiga con el 404 para todos los que no son admin, la comprobación de `Origin` en los POST y Vercel Authentication en los previews. Además, la key se puede dejar solo en Preview.
- El ADR-0012, CLAUDE.md y el PLAN se actualizan para mencionar esta excepción acotada.
- Si algún día hay una web de producto con chat, esta herramienta **no** es su base: habría que escribir un ADR nuevo.
