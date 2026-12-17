# Cliente CareLink vendorizado

- **Origen:** <https://github.com/ondrej1024/carelink-python-client>
- **Commit:** `a627bd955932c06b3619a58332830b8ffdafddc7` (2026-11-27, "Merging PRs by @fredvangoolen"), auditado en la Etapa 0.
- **Archivo de origen:** `carelink_client2.py` (versión de la librería `1.5`).
- **Licencia:** AGPL-3.0, igual que este repositorio (ADR-0003). Copyright 2023-2026 Ondrej Wisniewski.

## Qué se tomó

El protocolo, sin cambios de comportamiento hacia CareLink:

- descubrimiento por región (`CARELINK_CONFIG_URL`, `supportedCountries`, `CP[]`, `UseSSOConfiguration`) y armado de la URL del token;
- `GET {baseUrlCareLink}/users/me` y `GET {baseUrlCareLink}/links/patients`;
- `POST {baseUrlCumulus}/display/message` con `{username, role: "carepartner", patientId}`;
- `POST {token_url}` con `grant_type=refresh_token`; los códigos 400, 401 y 403 significan "refresh token muerto" (`TokenRefreshRefused` en el upstream);
- headers comunes (`Accept`, `Content-Type`, `User-Agent` de Android) y `mag-identifier` opcional.

## Cambios locales (por seguridad y por el modelo del worker)

1. **Sin archivos:** los tokens viven en memoria (`TokenBundle`). El worker los guarda cifrados en la base (ADR-0010). El upstream lee y escribe `logindata.json`.
2. **El refresh no se reintenta ni se esconde:** `refresh()` devuelve el bundle nuevo y quien llama lo guarda **antes** de seguir (compare-and-swap). El upstream refresca dentro de `init()`/`getRecentData()` y escribe el archivo.
3. **Sin logs:** el upstream llama `logging.basicConfig` al importarse y registra estados y vencimientos. Aquí el módulo no registra nada; el worker registra solo campos permitidos.
4. **Errores tipados sin contenido:** `TransientError` (red o 5xx), `RefreshRefused`, `AuthError` (401/403 en llamadas de datos) y `ProtocolError`. Los mensajes nunca incluyen tokens ni cuerpos de respuesta.
5. **httpx con timeouts** en vez de `requests` sin timeout. El upstream además mutaba el dict global `COMMON_HEADERS` (agregaba el `Authorization` al global); aquí cada llamada arma sus propios headers.
6. **Varios pacientes:** `get_patients()` devuelve la lista completa; el upstream usa solo el primero.
7. No se vendoriza `carelink_carepartner_api_login.py` (el login con navegador): el login lo hace el admin con `apps/worker/scripts/login.py`.

## Cómo seguir al upstream

```bash
git -C <clon-upstream> diff a627bd955932c06b3619a58332830b8ffdafddc7 -- carelink_client2.py
```

Si cambia el protocolo (URLs, campos del token o códigos), se replica aquí y se actualiza este archivo.
