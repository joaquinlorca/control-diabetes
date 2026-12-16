# ADR-0020 — Sugerencias de gramos de carbohidratos y comidas altas en grasa/proteína

- **Estado:** aceptado (2026-12-15, Etapa 3)
- **Contexto:**
  - El usuario pidió relajar el principio 9. Claude puede sugerir **gramos de carbohidratos** para ingresar en la bomba, a partir de la descripción o la foto de una comida.
  - También puede sugerir subir o bajar esos gramos respecto a una vez anterior parecida que salió mal. Ejemplo: la última pizza terminó en una hiper tardía con varias autocorrecciones.
  - En la 780G con SmartGuard no hay bolo dual ni cuadrado. La palanca que le queda a la persona son los gramos que ingresa; la bomba calcula las unidades con la configuración que definió su equipo médico.
  - Siguen prohibidos: unidades de insulina, ratios, factor de sensibilidad, objetivos, cambios de configuración y lenguaje de alarma.

## Fuentes revisadas

✅ = leído en el resumen o el texto primario. ⚠️ = solo por fuentes secundarias o con el texto primario incompleto; hay que verificarlo.

1. **ISPAD Clinical Practice Consensus Guidelines 2022, manejo nutricional** (Annan SF et al., *Pediatric Diabetes* 2022;23:1297-1321).
   - Las comidas altas en grasa y proteína requieren cambiar tanto la dosis como la forma de entregarla.
   - Describe aumentos **de hasta 30-35 %** para comidas altas en grasa. ⚠️ La cifra viene de la versión del capítulo a la que se llegó por búsqueda, con el texto parcialmente dañado; hay que confirmarla en el PDF oficial.
   - Para el bolo combinado cita repartos de 60/40 o 70/30 en unas 3 h. El capítulo dice explícitamente que no se puede recomendar una duración ni un reparto únicos. ⚠️
   - Una fuente secundaria basada en ISPAD propone empezar con +20 %. ⚠️
2. **Bell KJ, Smart CE, et al. "Impact of fat, protein, and glycemic index on postprandial glucose control in type 1 diabetes"** (*Diabetes Care* 2015;38(6):1008-1015). Es una revisión sistemática. ✅ (resumen)
   - La grasa produce sobre todo **hiperglucemia tardía**, y a veces glucosa más baja en las primeras 2-3 h por el vaciamiento gástrico lento.
   - Las comidas altas en grasa o proteína necesitan **más insulina** que comidas con los mismos carbohidratos.
   - Los estudios son inconsistentes sobre el mejor patrón de entrega.
   - Una dosis ajustada puede ser necesaria con al menos 75 g de proteína. ⚠️ Viene de una cobertura secundaria.
3. **Smart CE et al.** (*Diabetes Care* 2013): la grasa y la proteína aumentan la glucosa posprandial y sus efectos se suman. ⚠️ Cita de memoria, confirmada solo por referencias secundarias.
4. **Bell KJ et al., "Optimized mealtime insulin dosing for fat and protein in type 1 diabetes"** (*Diabetes Care* 2016;39(9):1631-1634). ⚠️
   - En 10 adultos, la dosis óptima para una comida alta en grasa y proteína fue alrededor de 65 % mayor que la del ratio.
   - Muestra que hay variabilidad individual grande. No se usa como rango porque es un estudio de dosis óptima en condiciones de laboratorio.
5. **Pankowska E. et al., unidades grasa-proteína (FPU).** No se usa: suma insulina por kcal de grasa y proteína y, según la literatura, aumenta el riesgo de hipoglucemia. Además requiere conocer la composición exacta de la comida. ⚠️ No se revisó el texto primario.
6. **780G y comidas grasas:**
   - Ensayo registrado NCT07786064: pizza en una 640G vs una 780G. Su protocolo sube la dosis 30 % por grasa y 20 % por proteína. No hay resultados publicados. ⚠️
   - Un estudio publicado en PMC11571336 compara asa cerrada de primera generación y avanzada. Describe que la grasa reduce la respuesta temprana y causa hiper tardía (más de 3 h), y que la proteína la causa de forma dependiente de la dosis. ✅ (resumen)
7. **ADA Standards of Care, sección 5:** reconoce que el contenido de grasa y proteína afecta la glucosa posprandial. ⚠️ No se revisó el texto en esta etapa.

## Decisión

### Reglas deterministas (`packages/analytics/src/carbs.ts`)

- Se miran como máximo las **5 comidas parecidas** más recientes con datos suficientes (`MAX_HISTORY`).
- **Regla 1: hipoglucemia.** Si en alguna comida parecida hubo hipoglucemia, el resultado es `do_not_increase` y **nunca se sube**. Si la última vez se ingresaron más gramos que la estimación de hoy, se sugiere volver a la estimación.
- **Regla 2: hiper tardía.** Aplica a comidas altas en grasa o proteína, con al menos una hiper tardía y mayoría de hiper tardía o alta todo el tiempo. El resultado es `increase` dentro de `FAT_PROTEIN_EXTRA_PCT = 15-30 %`.
  - El **techo de 30 %** queda en el extremo bajo del "hasta 30-35 %" de ISPAD 2022. El **piso de 15 %** es una decisión de diseño prudente, bajo el +20 % de partida: la 780G ya compensa en parte con autocorrecciones.
  - Con **n = 1** se usa solo el límite inferior y la salida lo dice (`single_observation`). Con **n ≥ 3** consistentes se usa todo el rango; en otro caso, la mitad inferior.
  - **Tope sin acumular:** nunca más de la estimación de hoy × 1,30. Si la última vez ya se llegó a ese tope, el resultado es `keep` con `already_at_upper_bound`.
- **Regla 3: alta todo el tiempo.** Si una comida no grasa estuvo alta la mayor parte de la ventana, el resultado es `review_estimate`: revisar el conteo, sin sumar un porcentaje.
- **Regla 4: en otro caso, `keep`.** Se mantienen los mismos gramos (`went_well`, `early_peak` o `mixed_results`). No es sensible y no lleva descargo.

### Cuándo una comida es "grasa"

- Primero cuenta lo que dice la anotación (`high_fat_protein`, que Claude puede fijar a partir de la descripción o la foto).
- Si la anotación no lo dice, se buscan **palabras clave** (`HIGH_FAT_KEYWORDS`: pizza, hamburguesa, frituras, asado, lasaña, empanada, completo...). La comparación ignora acentos y plurales.
- En otro caso, la comida se considera no grasa.
- La salida indica `fat_classification`: annotation, keywords, default o no_annotation.
- Referencia orientativa: al menos 40 g de grasa o 75 g de proteína. ⚠️ Viene de fuentes secundarias; no se calcula porque no tenemos la composición.

### Ventanas

- Comidas grasas: **6 h**. Resto: **3 h**.
- La hiper tardía se cuenta desde las 3 h: al menos 60 min sobre el rango (Bell 2015 y PMC11571336).
- En `find_similar_meals`, todas las veces se analizan con la ventana de la comida de hoy para comparar en igualdad de condiciones.

### Descargo

- Se usa `closing_disclaimer` **solo cuando el ajuste es sensible**: increase, do_not_increase, review_estimate o keep por tope. Claude debe ponerlo al final y una sola vez.
- Una sugerencia simple de gramos (desde una foto) no lleva descargo.
- Texto: "Estas son sugerencias y estimaciones basadas en las guías ISPAD 2022 y estudios sobre comidas altas en grasa y proteína; para guiarte de forma definitiva, consulta a tu médico tratante."
- `sources` lleva las citas cortas, para que Claude las mencione.

### Lo que no cambia

- Ninguna salida contiene unidades sugeridas. `bolus_delivered_units` es un dato histórico de la bomba, descrito como tal.
- `TOOL_SAFETY`, `SERVER_INSTRUCTIONS` y los prompts prohíben unidades, ratios, factor de sensibilidad, objetivos y configuración. `safety.test.ts` verifica que los textos de sugerencia no los mencionen.

## Opciones descartadas

- **FPU de Pankowska:** demasiado agresivo, con riesgo de hipoglucemia, y exige conocer la composición de la comida.
- **Sugerir porcentaje de insulina o bolo dual:** es una sugerencia de dosis y la 780G en SmartGuard no tiene bolo dual.
- **Que Claude decida libremente cuánto subir:** no es determinista ni se puede testear.

## Consecuencias

- El principio 9 de `CLAUDE.md` se reescribe: se permiten gramos y su ajuste, y nunca unidades.
- Hay que **verificar con el texto oficial de ISPAD 2022** el "hasta 30-35 %" y, si cambia, ajustar `FAT_PROTEIN_EXTRA_PCT` y sus tests.
- Conviene revisar este ADR con el médico tratante del usuario antes de usarlo fuera de la fase personal.
