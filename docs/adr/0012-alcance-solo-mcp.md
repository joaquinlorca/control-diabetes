# ADR-0012 — Alcance: solo servidor MCP (sin web de producto ni LLM propio)

- **Estado:** aceptado (2026-12-10). Reemplaza el alcance original (web + chat con LLM propio + PWA), cuyos ADRs se eliminaron.
- **Contexto:** CareLink ya ofrece monitoreo, gráficos e informes. El valor diferencial es conversar con los datos y recibir observaciones proactivas (Claude Duet). Se prioriza el MCP y se valida primero con un único usuario de prueba.

## Opciones

1. Web + MCP (plan original).
2. **Solo MCP, más una mini web limitada a la autenticación.**
3. MCP con API key, sin ninguna web.

## Decisión

**Opción 2.**
- `apps/web` pasa a llamarse **`apps/mcp`**: un Next.js mínimo con `/api/mcp`, `/login` (magic link), `/oauth/consent`, `/conexiones` y `.well-known/*`. No tiene dashboard ni chat.
- **No hay LLM en nuestro backend.** El razonamiento, los gráficos y la visión (fotos de comida) los hace el cliente MCP del usuario.
- **Excepción acotada (ADR-0022, 2026-12-16):** existe una demo pública (`/probar`) que llama a un LLM externo (Gemini por defecto, o Anthropic) para que cualquiera pruebe el MCP y para probar los PRs en los previews. Usa únicamente datos sintéticos de una persona ficticia, nunca lee cuentas reales y tiene un límite diario de preguntas por IP. No es un chat sobre los datos de nadie. Desde el ADR-0023, `/` es una landing informativa que integra esa demo; tampoco muestra datos de nadie.

## Consecuencias

- **Privacidad:** no enviamos datos a ningún proveedor de LLM. El usuario elige su cliente MCP y lo autoriza en el consentimiento. El principio "solo datos agregados al LLM" se cumple porque las salidas de las tools son agregados o series reducidas.
- **Costo de tokens:** cero para nosotros. Los créditos de API del plan Max solo se usarían en pruebas.
- **Calidad:** depende del cliente. Por eso las descripciones de las tools, las notas en las salidas y los prompts MCP son parte del producto y llevan tests.
- **Web futura:** si se quiere más adelante, puede reutilizar `packages/analytics` sin cambios.
