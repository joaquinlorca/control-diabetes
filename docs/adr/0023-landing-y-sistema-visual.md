# ADR-0023 — Landing pública y sistema visual

- **Estado:** aceptado (2026-12-16).
- **Contexto:** la demo pública (ADR-0022) necesita una página que explique el conector y diga «pruébalo aquí». Hasta ahora `apps/mcp` tenía páginas sin estilos. La demo, además, mostraba las llamadas a tools con su input y output, algo útil para desarrollar pero confuso para una persona no técnica.

## Opciones

1. Mantener las páginas sin estilos y enlazar la demo desde otro sitio.
2. **Landing en `apps/mcp`**, con un sistema visual propio y la demo integrada.
3. Un proyecto aparte para el sitio de marketing.

## Decisión

**Opción 2.**
- `/` es una landing: un hero con un chat animado y guionizado (no hace peticiones), cómo funciona, la sección «Pruébalo aquí» con el chat de la demo, cómo conectarse y un cierre. `/probar` sigue existiendo y muestra solo la demo.
- `/terminos` reúne los términos de uso, la privacidad y las condiciones de la demo (proveedor, mayores de 18, regiones, límite, hash de IP). La demo solo enlaza ahí.
- El chat de la demo muestra **solo la conversación**. No muestra tools, inputs, outputs ni el razonamiento. Ofrece tres preguntas de ejemplo y deja escribir cualquier otra. Se quitó `/probar/prompt`: ya no se usaba y era una ruta pública menos.
- Las respuestas del modelo se renderizan con un Markdown mínimo propio (`components/markdown.tsx`). Solo crea elementos React: nada de HTML crudo, enlaces ni imágenes. Tiene tests.
- **Estilo:** Tailwind CSS v4, sin librería de componentes. Fondo casi negro con acentos morados, tipografía Geist (la descarga `next/font` en el build y se sirve desde nuestro dominio) y animaciones en CSS. Respeta `prefers-reduced-motion`.
- Las páginas de cuenta (login, consentimiento, conexiones, cuenta, autorización OAuth) usan el mismo estilo, sin cambios en su lógica.

## Consecuencias

- Sigue sin haber web de producto: la landing no muestra datos de nadie, y el único chat es la demo sintética (ADR-0012, ADR-0022).
- No se agregan scripts de terceros en el navegador ni dependencias de runtime. Solo `tailwindcss`, `@tailwindcss/postcss` y `postcss` como dependencias de desarrollo.
- Para depurar las tools está el inspector MCP contra el preview, o los logs de eventos.
