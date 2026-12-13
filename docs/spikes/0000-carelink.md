# Spike 0000 — CareLink (Etapa 0)

> Estado: **cerrado** (2026-12-13). Login, datos y refresh token OK. La prueba desde Vercel queda para más adelante.
> Este informe documenta solo la **forma** de los datos. Nunca contiene valores reales.

## Resultado principal

Desde Chile, una **cuenta Care Partner nueva** (país CL, sin MFA) que sigue al paciente de prueba obtiene las **últimas 24 h completas**:

- **288 lecturas SG**, una cada 5 minutos, sin huecos.
- **197 marcadores.**
- Estado actual de la bomba y del sensor.

Una llamada a `/display/message` tarda unos 1,2 s.

## Login (Auth0 EU)

- **Funciona con PKCE (S256)** usando el flujo de copiar y pegar la URL `com.medtronic.carepartner:/sso?code=…` desde DevTools. No hace falta Selenium ni Firefox.
- **Configuración:**
  - Host: `carelink-login.minimed.eu`.
  - Cliente público, con `client_secret` vacío.
  - Scope: `profile openid offline_access`.
  - Audience: `carepartner.patient.ous`.
- **Access token:** JWT con **TTL de 10.800 s (3 h)**.
  - Claims: `aud, azp, exp, iat, iss, scope, sub, token_details{country, preferred_username, roles}`.
- **Refresh token:** opaco, no es JWT.
- **Rotación del refresh token:** rota en cada renovación (se entrega uno nuevo).
- **Vida útil sin uso:** sobrevivió al menos **~49 h** sin ninguna llamada. No se midió si existe un vencimiento absoluto.
- **Fallos observados:** 2, ambos del Mac al despertar sin red. Ningún rechazo de CareLink en ~3 días.
- **Estrategia B:** técnicamente viable, pero requiere DevTools. **No sirve para usuarios no técnicos** tal cual.

## Cuenta y vínculo

- **`/users/me`:**
  - Rol `CARE_PARTNER_OUS`.
  - Claves: `accountId, accountSuspended, country, cpRegistrationStatus, firstName, id, language, lastName, loginDateUTC, mfaEnabled, mfaRequired, needToReconsent, role, username`.
  - Útiles para monitorear el estado de la cuenta: `needToReconsent`, `accountSuspended` y `mfaRequired`.
- **`/links/patients`:**
  - Devuelve una lista de pacientes.
  - Claves: `connectScreenSupported, firstName, isDeleted, lastDeviceFamily, lastName, nickname, notificationSettingsAllowed, notificationsAllowed, notificationsEnabled, patientUsesConnect, phoneVerified, smsSupportedByDevice, status, username`.
  - El paciente se elige con `patientId = username`.

## Inventario de campos (`/display/message` → `patientData`)

| Necesidad del producto | Campo(s) | Estado |
|---|---|---|
| Glucosa del sensor (5 min, 24 h) | `sgs[] {sg, timestamp, sensorState, kind: SG}` | ✅ |
| Última glucosa y tendencia | `lastSG`, `lastSGTrend` (por ejemplo `NONE`, `UP`) | ✅ |
| Insulina activa | `activeInsulin {amount, datetime, precision: THOUSANDS}` | ✅ |
| Estado de SmartGuard ahora | `therapyAlgorithmState.autoModeShieldState` (`AUTO_BASAL`, …), `autoModeReadinessState`, `safeBasalDuration`, `plgmLgsState` | ✅ |
| Microbolos y basal automática | `markers[type=AUTO_BASAL_DELIVERY].data.dataValues {bolusAmount, maxAutoBasalRate}` (~171 por día) | ✅ |
| **Autocorrección vs bolo manual** | `markers[type=INSULIN].dataValues.activationType` ∈ {`AUTOCORRECTION`, `RECOMMENDED`} + `deliveredFastAmount`, `programmedFastAmount`, `bolusType: FAST`, `completed` | ✅ |
| Carbohidratos ingresados | `markers[type=MEAL].dataValues.amount` (gramos) | ✅ |
| Suspensión por glucosa baja | `markers[type=LOW_GLUCOSE_SUSPENDED].dataValues.deliverySuspended` | ✅ |
| Calibraciones | `markers[type=CALIBRATION]` | ✅ |
| **Entradas y salidas de SmartGuard** | `markers[type=AUTO_MODE_STATUS]`: apareció 1 vez, **sin `dataValues`** en esta ventana | ⚠️ falta una salida real para ver su forma |
| Vida del sensor | `sensorDurationHours`, `sensorDurationMinutes`, `sensorState`, `cgmInfo.sensorType` (`DURABLE`) | ✅ |
| Cambio de set o reservorio | **No hay un marcador explícito.** Se puede inferir de saltos en `reservoirRemainingUnits` / `reservoirAmount` | ⚠️ inferido |
| Insumos | `reservoirRemainingUnits`, `reservoirLevelPercent`, `pumpBatteryLevelPercent` | ✅ |
| Frescura y conectividad del teléfono | `lastConduitDateTime`, `conduitInRange`, `conduitMedicalDeviceInRange`, `conduitSensorInRange`, `conduitBatteryLevel`, `lastMedicalDeviceDataUpdateServerTime`, `currentServerTime` (epoch ms) | ✅ |
| Límites de alerta configurados | `limits[] {lowLimit, highLimit}` | ✅ (solo lectura; no se interpretan como objetivo terapéutico) |
| Métricas que calcula CareLink | `timeInRange`, `averageSG`, `belowHypoLimit`, `aboveHyperLimit` | ✅ útiles para validar `packages/analytics` |
| Alarmas | `lastAlarm`, `notificationHistory{activeNotifications, clearedNotifications}` | ✅ (no usar para alertar: anti-objetivo) |

### Datos personales en la respuesta (se descartan al normalizar)

`firstName`, `lastName`, `conduitSerialNumber`, `medicalDeviceInformation.{deviceSerialNumber, systemId, pnpId}` y `clientTimeZoneName`. Solo se conserva la zona horaria, como configuración del perfil.

## ⚠️ Hallazgo importante: timestamps sin zona horaria

`sgs[].timestamp`, `markers[].timestamp` y `lastConduitDateTime` vienen como `YYYY-MM-DDTHH:MM:SS`, **sin offset ni `Z`**. Parecen hora local del dispositivo; queda por confirmar.

En cambio, `currentServerTime` y `lastMedicalDeviceDataUpdateServerTime` son epoch en ms.

**Consecuencia para la Etapa 1:** el worker debe convertir a UTC usando `clientTimeZoneName`, o calcular el offset comparando `lastConduitDateTime` con `lastConduitUpdateServerDateTime`. Hay que testear el **cambio de horario de verano** de Chile, porque una ventana de 24 h puede tener 23 o 25 horas locales.

## Accesibilidad de red

- **Desde una IP residencial en Chile:** config pública 200; endpoints protegidos sin token responden 401 en JSON. Sin WAF.
- **Desde Vercel `gru1`:** ✅ (2026-12-13, Etapa 1) el worker desplegado responde igual que desde Chile: discovery OK y `/users/me` sin token → 401 JSON. El primer sync real desde `gru1` trajo 24 h completas.

## Riesgos y notas

- Según el upstream, **un login nuevo invalida las sesiones anteriores de la misma cuenta.** Por eso la cuenta de servicio no debe usarse en ningún celular.
- ⏳ Sigue sin saberse si loguear la cuenta de **paciente** con este cliente afecta a MiniMed Mobile. No se probó a propósito.
- Los seguidores deben ser del mismo país que el paciente: una cuenta de servicio por país (⚠️ según notas del upstream).

## Pendiente

| Prueba | Resultado |
|---|---|
| Login Auth0 con PKCE vía copiar y pegar | ✅ |
| `/links/patients` y rol `CARE_PARTNER_OUS` | ✅ |
| Inventario de campos de `/display/message` | ✅ (salvo la forma de `AUTO_MODE_STATUS` y el cambio de set) |
| TTL del access token | ✅ 3 h |
| Rotación y supervivencia del refresh token | ✅ rota en cada renovación; ≥ 49 h sin uso. Vencimiento absoluto: lo detectará el worker |
| Acceso desde Vercel `gru1` | ✅ verificado al desplegar el worker (Etapa 1) |
| Forma de una salida de SmartGuard (`AUTO_MODE_STATUS`) | ⏳ cuando ocurra una |
