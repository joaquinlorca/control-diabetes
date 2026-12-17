# ADR-0022 — Demo pública del MCP con datos sintéticos

- **Estado:** aceptado (2026-12-16). Acota una excepción al ADR-0012 ("no hay chat ni LLM en nuestro backend"). Reemplaza la primera versión de este ADR (playground solo para admin), que no llegó a mergearse.
- **Contexto:** cada cambio en las tools, sus descripciones o los prompts MCP es parte del producto (ADR-0007, ADR-0012). Queremos dos cosas:
  1. probar cada PR en su **deploy de preview de Vercel** antes de mergear, viendo cómo un modelo elige y usa las tools;
  2. que cualquier persona pueda **probar el MCP sin cuenta**, desde una futura landing que lo promocione ("pruébalo aquí").
  El preview no sirve como conector de Claude.ai: la URL cambia en cada deploy, está detrás de Vercel Authentication y el OAuth Server de Supabase está atado al dominio de producción.

## Opciones

1. **Solo Claude.ai en producción.** Es fiel, pero el feedback llega tarde y nadie puede probar sin cuenta ni CareLink.
2. **Inspector MCP genérico** contra el preview. Sirve para llamar tools a mano, pero no muestra cómo las elige un modelo y no sirve como demo.
3. **Página con un chat** que corre el mismo registro de tools en proceso, sobre datos sintéticos, con un LLM externo y un loop de tool use. Primero solo admin; después, pública con límite por IP.

## Decisión

**Opción 3, pública**, en `/probar`, con estos límites, que no son negociables:

- **Solo datos sintéticos.** Las tools corren sobre `SyntheticDataSource` (`packages/tools/src/synthetic.ts`): 90 días inventados y deterministas de una persona ficticia, con el mismo contrato `DataSource` que `SupabaseDataSource`. **La demo nunca lee una cuenta real**, ni siquiera la del admin, y ningún dato real llega a ningún proveedor de LLM. `touch()` no pide syncs.
- **Mismo código que `/api/mcp`.** Usa `TOOLS`, `executeTool` y `SERVER_INSTRUCTIONS` de `packages/tools`. Solo cambia la fuente de datos. Hay un test que compara las descripciones y los schemas que ve el modelo con los que publica `tools/list`.
- **Límite de preguntas.** Cada llamada al chat cuenta como una pregunta (también las continuaciones tras confirmar una escritura, porque el historial viene del navegador). Hay un máximo de **10 por IP y por día (UTC)** y de **200 por día en total**, para proteger la cuota gratis del proveedor. Los límites viven en la función `public.playground_take` (migración `20261216195306_playground_usage.sql`), no en sus argumentos. Una pregunta rechazada no cuenta. Si el modelo falla después de contarla (por ejemplo, un 503 de Gemini), sí cuenta: devolverla exigiría una RPC que cualquiera podría llamar.
- **La IP nunca se guarda.** `apps/mcp` calcula `HMAC-SHA256(PLAYGROUND_IP_SALT, día UTC | IP)`, y la base solo ve ese hash, que no se puede revertir ni enlazar entre días. Las filas de `private.playground_usage` se borran a los 2 días. Sin `PLAYGROUND_IP_SALT`, la demo queda cerrada para todos menos el admin (falla cerrada), y también falla cerrada si la base no responde.
- **Admins sin límite.** Si hay sesión de Supabase y el `user.id` está en `ADMIN_USER_IDS`, no se cuenta. Es la forma de probar los previews sin gastar el cupo.
- **Solo nuestra página.** Los POST exigen que el `Origin` coincida con el host (403 si no). Un cliente fuera del navegador puede falsificarlo, pero igual queda sujeto al límite por IP.
- **Superficie acotada.** El texto tiene un máximo de 2.000 caracteres, el historial un máximo de 80 mensajes y el body un máximo de 300 KB. Cada turno hace como máximo 12 llamadas al modelo.
- **Fidelidad, y sus diferencias conocidas:**
  - El system prompt incluye las instrucciones del servidor tal cual, más un preámbulo corto y la fecha. No es el de Claude.ai, que no es público.
  - Los prompts MCP no están en la demo: la UI ofrece tres preguntas cortas de ejemplo, que se envían como cualquier mensaje.
  - Las tools que no son de solo lectura piden **Permitir / Rechazar**, como Claude.ai.
  - La RLS, las consultas reales y el sync bajo demanda **no** se prueban aquí. Para eso están los tests de integración.
  - Las escrituras (anotaciones, desde la Etapa 3) viven solo durante el request.
  - **El modelo no es Claude por defecto.** Para no pagar, el proveedor por defecto es **Gemini** (`gemini-flash-lite-latest`, tier gratis, elegido por latencia) cuando existe `GEMINI_API_KEY`. Valida el contrato, pero no muestra cómo elige y usa las tools Claude. Con `PLAYGROUND_PROVIDER=anthropic` y `ANTHROPIC_API_KEY` se usa Claude, que es de pago.
- **Privacidad (principio 4 y Ley 21.719):**
  - No se persisten conversaciones: el historial vive en la pestaña y se reenvía en cada request.
  - No se loguea contenido, IPs, hashes ni tokens. Los eventos son `tool_call`, `playground_turn` y `playground_limit`, solo con el resultado, la duración y un código.
  - La página avisa que los datos son ficticios, que no hay que escribir datos personales ni de salud, y que las preguntas las procesa un proveedor externo según sus términos.
- **Términos de la Gemini API** (verificados el 2026-12-16, vigentes desde el 2026-03-23, en aistudio.google.com/docs/terms):
  - En el tier gratis, Google usa lo enviado para mejorar sus productos, y lo pueden leer revisores humanos. Pide no enviar información sensible ni personal. La página lo avisa.
  - **Solo se puede usar el tier de pago** para servir a usuarios del EEE, Suiza y el Reino Unido. Con Gemini, la demo responde 451 a esas regiones (`x-vercel-ip-country`), antes de contar. Chile es una región disponible.
  - Quien la use debe tener **18 años o más**, y la app no puede estar dirigida a menores. La página lo dice, y la landing no debe apuntar a menores.
  - No se puede usar "en práctica clínica" ni "para dar consejo médico". La demo no da consejo médico: las instrucciones y descripciones prohíben recomendar dosis, y los datos son ficticios.
  - ⚠️ Zona gris: los términos dicen que la API es para desarrolladores con fines profesionales o de negocio, "no para uso de consumidores". Se interpreta como que el cliente de la API somos nosotros, no la persona que prueba la demo, pero no es una interpretación verificada por Google ni por un abogado. Si la demo crece, conviene pasar al tier de pago, que además no usa el contenido para entrenar.
- **Secretos:** `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` y `PLAYGROUND_IP_SALT` van solo en las variables de entorno del proyecto Vercel `control-diabetes-mcp`, nunca en `NEXT_PUBLIC_*` ni en el repo. No son la KEK ni la service role: el aislamiento del worker (principio 2) no cambia. La RPC usa la publishable key, como el resto de `apps/mcp`.
- **Producto:** la demo no reemplaza al MCP ni lo convierte en un chat. No analiza los datos de quien la usa, no recomienda dosis (las descripciones y las instrucciones del servidor son las mismas) y no es un sistema de alertas.

## Consecuencias

- Cada PR se puede probar en su preview (como admin, sin límite), y cualquiera puede probar el MCP en producción sin cuenta.
- Cuando cambie el contrato `DataSource` (por ejemplo, en la Etapa 3), `SyntheticDataSource` debe implementar los métodos nuevos. El typecheck lo exige.
- **Costo:** con Gemini en el tier gratis es cero, pero con cuotas. Gemini puede responder 429 o 503 (se reintenta 2 veces), y la cuota se comparte entre todos los visitantes. Por eso existe el tope global. Con Anthropic, cada pregunta cuesta tokens: habría que bajar el tope global antes de activarlo en producción.
- **Abuso:** la RPC `playground_take` la puede llamar cualquiera con la publishable key. Lo peor que se puede hacer así es agotar el tope global del día, o sea, apagar la demo hasta mañana. No da acceso a datos ni gasta tokens. Lo mismo se logra rotando IPs. Si pasa, se puede añadir el rate limiting de Vercel Firewall.
- **Latencia:** se midió el 2026-12-16 en el tier gratis, con dos preguntas por modelo. `gemini-flash-lite-latest` tardó de 8 a 14 s por turno. `gemini-flash-latest` tardó de 50 a 170 s y respondió 429. Bajar `thinkingLevel` no mejoró de forma consistente, porque casi todo el tiempo era cola del lado de Google. El límite de las funciones en Vercel Hobby es de 300 s.
- Hay una tabla nueva (`private.playground_usage`) con su test pgTAP (`08_playground_usage.sql`), RLS activado, sin grants para `anon` ni `authenticated`, y con la política de lectura para `backup_reader`.
- El ADR-0012, CLAUDE.md y el PLAN se actualizan para mencionar esta excepción acotada.
- Si algún día hay una web de producto con chat sobre datos reales, esta demo **no** es su base: habría que escribir un ADR nuevo.
