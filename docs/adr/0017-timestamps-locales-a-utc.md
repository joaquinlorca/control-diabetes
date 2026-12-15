# ADR-0017 — Conversión de timestamps locales de CareLink a UTC

- **Estado:** aceptado (2026-12-13)
- **Contexto:**
  - En `/display/message`, `sgs[].timestamp`, `markers[].timestamp` y `lastConduitDateTime` llegan como `YYYY-MM-DDTHH:MM:SS`, **sin offset** (spike 0000).
  - `currentServerTime`, `lastConduitUpdateServerDateTime` y `lastMedicalDeviceDataUpdateServerTime` son epoch en ms.
  - Chile (`America/Santiago`) cambia de horario dos veces al año a medianoche:
    - En abril, a las 24:00 del sábado se vuelve a las 23:00, así que la hora 23:00-23:59 local **se repite**.
    - En septiembre, a las 24:00 del sábado se salta a las 01:00, así que la hora 00:00-00:59 local **no existe**.
  - Una ventana de 24 h puede tener entonces 23 o 25 horas locales.

## Opciones

1. **Zona horaria del perfil con la base de datos tz (`zoneinfo`)**, desambiguando por el orden de la serie, con un chequeo cruzado contra los epoch del servidor.
2. Derivar el offset de cada sync comparando `lastConduitDateTime` con `lastConduitUpdateServerDateTime`, y aplicarlo a toda la serie. Es simple, pero se equivoca justo en las ventanas que cruzan el cambio de hora, porque aplica un único offset a 24 h que tienen dos.
3. Guardar la hora local sin convertir: rompe la regla "todo en UTC" (ADR-0009).

## Decisión

**Opción 1.**

- La zona horaria es la de `profiles.timezone` (`America/Santiago` por defecto). La fija el admin al vincular la cuenta. `clientTimeZoneName` **no** se usa para convertir, porque su formato no está verificado (el spike lo redactó).
- Se recorre cada serie en el orden en que llega, que es cronológico:
  - **Hora repetida (`fold`):** se elige la menor de las dos interpretaciones en UTC que no sea anterior a la lectura previa. Así, la primera pasada por 23:30 queda como -03 y la segunda como -04.
  - **Hora inexistente:** no debería ocurrir si el reloj del teléfono sigue la zona. Si ocurre, la lectura **se descarta** y se cuenta en `sync_runs.skipped_count`; no se inventa un offset.
  - Si el timestamp trae offset o `Z`, se respeta tal cual.
- **Chequeo cruzado:** en cada sync se compara el offset implícito (`lastConduitDateTime` frente a `lastConduitUpdateServerDateTime`) con el offset de la zona en ese instante. Si difieren en más de 15 min, se registra `clock_offset_mismatch` en `sync_runs`, sin valores. Igual se guarda, pero la alarma permite revisar el caso.
- Tests con los cambios de horario reales de 2026 y 2027 (4/5 de abril y 5/6 de septiembre).

## Consecuencias

- ⚠️ **No verificado:** que los timestamps de `sgs`/`markers` sigan el reloj del **teléfono** y no el de la bomba. Si la bomba tiene su hora sin ajustar, el chequeo cruzado lo mostrará. Hay que revisarlo en el próximo cambio de hora (3/4 de abril de 2027).
- Si un día hubo que corregir, los datos guardados se pueden reconvertir, porque la regla es determinista. Los duplicados desplazados en 1 h quedarían en la misma PK `(user_id, ts)` solo si coinciden por casualidad, así que habría que limpiarlos a mano.

## Corrección (2026-12-14): los markers se desplazan 1-2 s entre payloads

- **Verificado con datos reales:** el `timestamp` de un mismo marker (`INSULIN`, `AUTO_BASAL_DELIVERY`, `MEAL` y eventos del dispositivo) puede cambiar 1-2 s de un payload a otro. En cambio, los `sgs` llegan siempre en el segundo `:00`. Como la PK de `insulin_events`, `meal_markers` y `device_events` incluye `ts`, cada sync volvía a insertar los mismos eventos y los conteos y totales de insulina y carbohidratos crecían sin parar.
- **Decisión:** el worker trata como el mismo evento una fila existente con la misma clave salvo `ts` (`user_id` y `kind`, o solo `user_id` en las comidas) que esté a ±30 s (`MARKER_TS_TOLERANCE_S`). Actualiza sus valores y mantiene su `ts`; solo inserta si no hay ninguna. Dos eventos reales del mismo tipo nunca están tan cerca: la basal automática va cada 5 min. En los datos reales no había ningún par entre 30 s y 2 min.
- No se usa un id de CareLink porque no hay ninguno verificado en los markers.
- La migración `20261215142015_dedupe_marker_events` borra los duplicados ya guardados: de cada grupo a menos de 30 s, conserva la fila más reciente. Hay un test de regresión que sincroniza el mismo payload desplazado 1 s y verifica que los conteos no cambian.
