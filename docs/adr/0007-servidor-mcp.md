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
- **Etapa 4:** se suma `get_highlights` (ADR-0014).
- **Prompts MCP en español:** "¿Cómo estuvo mi día?", "Compara semanas" y "Prepárame para el médico".
- **Las descripciones de las tools son parte del producto:** deben estar escritas para que un agente como Duet sepa cuándo llamarlas, y deben recordar que nunca se sugieren dosis.
