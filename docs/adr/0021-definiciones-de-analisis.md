# ADR-0021 — Definiciones del análisis profundo: respuesta a comidas, AGP, patrones y subidas sin marcador

- **Estado:** aceptado (2026-12-15, Etapa 3)
- **Contexto:**
  - La Etapa 3 agrega análisis que CareLink no entrega como datos: respuesta a comidas, AGP, reporte semanal, patrones y subidas sin marcador.
  - Todo vive en `packages/analytics` (funciones puras con tests) y se expone en `packages/tools` (ADR-0007, ADR-0015).
  - Las definiciones tienen que ser explícitas para que los resultados sean reproducibles y prudentes.

## Decisión

### Respuesta a una comida (`mealResponse`)

- **Hora de la comida:**
  - se usa el marcador MEAL de la bomba si hay uno a ±60 min de la anotación;
  - si no, la hora anotada;
  - sin anotación, el marcador más cercano a la hora pedida.
- **Bolo de la comida:** el bolo manual entre 30 min antes y 60 min después. Su momento se mide contra la hora anotada (lo que la persona dice que comió).
- **Valor antes de comer:** la última lectura entre 20 min antes y 5 min después.
- **Ventana:** 3 h, o 6 h para comidas grasas (ADR-0020).
- **Métricas:** pico y hora del pico, subida, mínimo, valor final, minutos sobre el rango y minutos sobre el rango desde las 3 h, máximo tardío, episodios de hipo con su nadir, autocorrecciones (y cuántas desde las 3 h) y bolos manuales extra.
- **Vuelta al rango:** la primera racha de 3 lecturas seguidas (15 min) en o bajo el límite superior después del pico.
- **Resultado:**
  - `hypo` tiene prioridad;
  - `insufficient_data` si la cobertura es menor que 70 %;
  - `late_high` si la ventana es de más de 3 h y hubo al menos 60 min sobre el rango desde las 3 h;
  - `high_throughout` si al menos 50 % de la ventana estuvo sobre el rango (sin la parte tardía anterior);
  - `early_high` si superó el rango con el pico en las primeras 2 h;
  - en otro caso, `in_target`;
  - si la ventana todavía no termina, todo lo que no sea `hypo` o `late_high` pasa a `insufficient_data`.
- **Curva:** cada 15 min con `get_meal_response` y cada 30 min con `find_similar_meals`, para que la salida sea compacta con varias comidas.

### AGP (`agp`)

- Percentiles 5, 25, 50, 75 y 95, con interpolación lineal (tipo 7), por intervalo de hora local de 15, 30 o 60 min.
- Las lecturas de todos los días se agrupan por hora local, según el consenso internacional del AGP.
- Se avisa si hay menos de 14 días con datos.
- ⚠️ No se ha comparado con el AGP de CareLink. La aceptación de la Etapa 3 pide ±5 mg/dL y falta verificarlo con datos reales, cuando haya 14 días de historia (desde el 2026-12-12).

### Patrones (`findPatterns`): n ≥ 5 siempre

- Con menos de 5 observaciones, el resultado es `insufficient_data`.
- Con 5 o más es `pattern` o `no_pattern`, y siempre se describe como **asociación, no causa**.
- **Hipos nocturnas:** noches de 00:00 a 06:00 local con cobertura de al menos 70 %. Es patrón si hay al menos 2 noches con hipo y son al menos el 25 % de las noches. Se informa la hora mediana.
- **Picos de desayuno:** marcadores de comida entre 05:00 y 11:00 con ventana de 3 h completa. Es patrón si al menos 50 % de los picos supera el rango.
- **Semana vs fin de semana:** días con al menos 20 h y cobertura suficiente. n es el menor de los dos grupos. Es patrón con una diferencia de TIR de al menos 10 puntos.
- **Primer día de sensor y de set:** se comparan las primeras 24 h tras cada cambio con el resto de su vida (máximo 7 días). Es patrón con una diferencia de TIR de al menos 10 puntos.
  - ⚠️ Los cambios se **infieren**: el sensor por un salto de al menos 12 h en `sensor_remaining_min`, y el set o reservorio por un salto de al menos 20 U en `reservoir_units`. No está verificado que CareLink se comporte así.
- **Efecto de etiquetas:** la ventana de la etiqueta (1 h si no tiene fin) más las 12 h siguientes, comparada con el resto del periodo. Es patrón con una diferencia de TIR de al menos 10 puntos o de TBR de al menos 2 puntos.

### Subidas sin marcador (`findRises` + `unannouncedRises`)

- **Subida:** al menos 60 mg/dL en 2 h o menos que termina sobre el rango. El nadir se busca en una ventana deslizante de 2 h, y la subida se sigue hasta el pico (se corta con una caída de 20 mg/dL o con un hueco de más de 15 min).
- **Explicada:** si hay un marcador de comida o una comida anotada entre 60 min antes y 30 min después del inicio.
- Se marca `after_low` si empezó bajo el rango (posible tratamiento de hipo o rebote).
- La salida lista causas posibles sin culpa: comida no registrada, hipo tratada, estrés, enfermedad, set o ruido del sensor.

### Reporte semanal

- Siete días locales que terminan en `end_date` (hoy por defecto), comparados con los 7 anteriores.
- Incluye una fila por día con TIR, promedio, cobertura y episodios.
- **Highlights deterministas y prudentes:**
  - TIR y su cambio, solo si ambas semanas tienen datos suficientes;
  - número de hipos;
  - mejor día y día con menos TIR (con cobertura de al menos 70 %);
  - subidas sin marcador.
- Nada de "urgente" ni signos de exclamación (`safety.test.ts`).

## Consecuencias

- Los umbrales son constantes con nombre en `packages/analytics` y tienen tests.
- Los patrones de sensor y set dependen de una inferencia no verificada; la salida lo dice (`NOTES.inferredChanges`).
- La Etapa 4 (`get_highlights`) puede reutilizar estas funciones.
