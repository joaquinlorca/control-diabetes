# ADR-0015 — Usar las métricas que ya calcula CareLink

- **Estado:** aceptado (2026-12-11)
- **Contexto:**
  - El spike de la Etapa 0 mostró que `/display/message` ya trae métricas calculadas por CareLink: `timeInRange`, `averageSG`, `belowHypoLimit` y `aboveHyperLimit`.
  - El plan original recalculaba todo en `packages/analytics`.
  - Pedido del usuario: si CareLink ya entrega una métrica, se confía en ella y se usa directamente. Solo se calcula lo que CareLink no entrega.
  - Límite: la API Care Partner entrega solo una ventana de **~24 h**. Las métricas de CareLink corresponden a esa ventana (⚠️ por confirmar el rango exacto que usa para `timeInRange`).

## Opciones

1. Recalcular todo en `packages/analytics` (plan original).
2. **Usar la métrica de CareLink cuando exista para la ventana pedida y calcular solo el resto.**
3. Usar las dos y compararlas.

## Decisión

**Opción 2.**

- **Ventana de las últimas 24 h:** TIR, promedio, % bajo y % alto salen de CareLink tal cual. El worker guarda el valor junto con el momento del sync (`source = carelink`).
- **Se calcula en `packages/analytics` solo lo que CareLink no entrega:**
  - cualquier ventana de más de 24 h (7, 14 o 30 días, comparación de periodos), porque la API no da métricas históricas;
  - GMI, CV, TBR < 54, TAR > 250, eventos hipo e hiper, AGP, patrones, respuesta a comidas, stats de la 780G y highlights.
- Cada métrica en la salida de una tool indica su origen (`carelink` o `calculated`), para que el LLM y el usuario sepan de dónde viene.
- No se hace una comparación sistemática (opción 3). Si en algún momento los números no calzan con lo que muestra la app, se revisa ese caso puntual.

## Consecuencias

- Menos código y cero discrepancias con lo que el usuario ve en CareLink para "hoy".
- Las ventanas de varios días siguen dependiendo de nuestras lecturas guardadas (ADR-0009). Cuando un día tiene huecos de sync, la métrica calculada lo informa como cobertura parcial.
- Si CareLink deja de enviar un campo, la tool lo calcula como respaldo y lo marca `calculated`.
