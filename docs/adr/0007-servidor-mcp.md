# ADR-0007 — Servidor MCP remoto

- **Estado:** aceptado (2026-12-10)

## Opciones

1. **`mcp-handler` 2.x dentro de `apps/mcp`** (`app/api/mcp/route.ts`).
2. Un proyecto Vercel separado `apps/mcp`.
3. Un servidor propio con `@modelcontextprotocol/server`.

## Decisión

**Opción 1.**
- `mcp-handler` 2.x (Streamable HTTP sin estado, sin Redis), con `withMcpAuth` y `protectedResourceHandler` en `app/.well-known/oauth-protected-resource/route.ts`.
- Es el producto principal (ADR-0012). Comparte despliegue con las páginas de login y consentimiento, y no maneja secretos de CareLink.
- Si crece la carga, se separa en `apps/mcp` sin cambios de código, porque las tools viven en un paquete.

**Tools v1** (todas `readOnlyHint: true`, descripciones en español):

| Tool | Qué devuelve |
|---|---|
| `get_current_status` | glucosa actual, tendencia, insulina activa, modo SmartGuard y frescura |
| `get_glucose_summary(periodo)` | TIR/TBR/TAR, promedio, GMI, CV y número de hipos |
| `get_day_overview(fecha)` | resumen de un día y sus eventos |
| `get_glucose_series(rango)` | serie reducida a ≤300 puntos |
| `find_events(tipo, rango)` | hipos e hipers con duración y nadir o pico |
| `compare_periods(a, b)` | diferencias de las métricas clave |
| `get_smartguard_stats(periodo)` | % en SmartGuard y salidas con su causa (si la API lo trae) |
| `get_insulin_breakdown(periodo)` | autocorrección vs bolo manual vs basal |

## Consecuencias

- El registro de tools (`packages/analytics/tools` o `apps/mcp/lib/tools`) es único: si algún día hay una web o un chat, se reutiliza tal cual. Sus salidas se validan con zod (`packages/schemas`).
- Cada salida incluye una nota breve: "Información educativa; no reemplaza indicación médica".
- El plan Free de Claude permite solo 1 conector custom; se documenta en el onboarding.

## Ampliaciones (2026-12-10, tras el ADR-0012)

- **Etapa 3:** se suman tools de anotaciones (ADR-0013), `get_meal_response`, `find_similar_meals`, `get_agp`, `get_weekly_report` y `find_patterns`.
- **Etapa 4:** se suma `get_highlights` (ADR-0014) y el prompt "Revisión de la mañana" (`revision_de_la_manana`).
- **Prompts MCP en español:** "¿Cómo estuvo mi día?", "Compara semanas" y "Prepárame para el médico".
- **Onboarding (2026-12-26, ADR-0025):** se suma el prompt "Conectar mi bomba" (`conectar_mi_bomba`). Si la cuenta de CareLink aún no está conectada, la nota `notLinked` de las tools y las instrucciones del servidor llevan los pasos para vincularla. Nunca incluyen el nombre de usuario de CareLink: la persona lo escribe en `/conectar`, no en el chat.
- **Las descripciones de las tools son parte del producto:** deben estar escritas para que un agente como Duet sepa cuándo llamarlas, y deben recordar que nunca se sugieren dosis.

## Implementación (2026-12-13, Etapa 2)

- **Versiones:** `mcp-handler` 2.5.0 sobre el SDK MCP v2 (`@modelcontextprotocol/server` 2.5.0). Sirve la spec 2026-07-28 de forma nativa y cae a Streamable HTTP sin estado para clientes 2025. `inputSchema` y `outputSchema` son esquemas zod 4 completos.
- **Registro único en `packages/tools`:**
  - las 8 tools y los 3 prompts, con sus descripciones;
  - una interfaz `DataSource`, implementada sobre Supabase con el JWT del usuario.
  - `apps/mcp` solo monta el registro y verifica el token. Una web futura podría reutilizar `packages/tools` tal cual.
- **Contratos:** las entradas y salidas viven en `packages/schemas/src/tools.ts`. Cada salida se valida contra su `outputSchema` antes de salir, y una violación del contrato es un bug que nunca llega al LLM.
- **Salidas:**
  - JSON con claves en inglés `snake_case` y notas en español;
  - timestamps ISO 8601 con el offset local del perfil;
  - cada métrica de glucosa trae `{ value, source }`, con `source` igual a `carelink` o `calculated` (ADR-0015);
  - todas incluyen `notes` (cobertura, frescura y campos no verificados) y `disclaimer` (no recomienda dosis; no es un sistema de alertas).
- **Anotaciones:** todas las tools son `readOnlyHint: true`, `destructiveHint: false` e `idempotentHint: true`. También tienen `instructions` de servidor en español con los límites del producto.
- **Prompts:** `como_estuvo_mi_dia`, `comparar_semanas` y `preparar_consulta`.
- **Logs:** lista de campos permitidos (`tool`, `outcome`, `duration_ms`, `error_code`). Nunca tokens, IDs ni valores clínicos.
- **Entradas:** los periodos son `period` (24h, today, yesterday, 7d, 14d, 30d o 90d) o `start_date`/`end_date` en días locales, con un máximo de 90 días. Se rechazan parámetros desconocidos.
- **Definiciones de `packages/analytics`:**
  - % por lecturas; CV con desviación poblacional; GMI de Bergenstal 2018;
  - episodios con ≥ 15 min fuera del umbral y fin tras 15 min de vuelta (consenso 2023);
  - hipo bajo el límite inferior del rango del perfil; hiper sobre 250 por defecto, o 180 si se pide;
  - cobertura suficiente desde 70 % de las lecturas.
- **SmartGuard:**
  - el % se estima ponderando por tiempo el `shield_state` de cada snapshot, con un máximo de 35 min por muestra;
  - `SAFE_BASAL` cuenta como SmartGuard (⚠️ no verificado con datos reales);
  - las causas de salida no se informan porque la forma de `AUTO_MODE_STATUS` no está verificada.

## Cobertura e historia guardada (2026-12-14)

- El servicio solo tiene datos desde que se vinculó la cuenta. Antes, un periodo de 14 días con 2 días de historia mostraba una cobertura de alrededor del 11 %, y el modelo advertía "datos incompletos" en casi todas las respuestas largas.
- **Decisión:** si el periodo pedido empieza antes de la primera lectura guardada, las tools lo acotan al tramo con historia. `period.start` pasa a ser el inicio de la historia, `period.requested_start` guarda el inicio pedido y se agrega una nota ("Hay datos desde …"). Las métricas, la cobertura y los promedios diarios se calculan sobre ese tramo. Los huecos posteriores a la primera lectura siguen contando como faltantes.
