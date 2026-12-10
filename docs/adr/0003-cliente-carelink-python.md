# ADR-0003 — Cliente CareLink en Python

- **Estado:** aceptado (2026-12-10)
- **Contexto:** `ondrej1024/carelink-python-client` (Python) se mantiene activamente. Se adaptó a Auth0 en julio de 2026. El resto del monorepo es TypeScript.

## Opciones

1. Python en producción, reutilizando el cliente.
2. Spike en Python y port a TypeScript.
3. nightscout-connect (JS): usa login con contraseña y no sirve con Auth0 + captcha.

## Decisión

**Python en producción.**
- Se **vendoriza** el módulo del cliente en `apps/worker/carelink/`, fijado a un commit, con un archivo `UPSTREAM.md` que registra el commit de origen y los cambios locales. Se elige vendorizar en vez de instalar desde git para auditar el código que maneja tokens.
- La normalización (payload → filas tipadas) vive en el worker con modelos pydantic.

## Consecuencias

- El monorepo tiene dos lenguajes. El contrato entre ambos son **las tablas SQL**: las migraciones en `packages/db` son la fuente de verdad. En CI, un test de contrato compara los modelos pydantic con los tipos generados.
- Cuando cambie la auth de Medtronic, se sigue al upstream con `git diff` del commit fijado.
- La analítica **no** vive en Python: se escribe solo en `packages/analytics` (TS), para no duplicarla.

## Licencia (2026-12-10)

- El upstream es **AGPL-3.0**. Al vendorizarlo, el worker es una obra derivada.
- **Decisión:** el repositorio es **público** y todo se licencia como **AGPL-3.0** (`LICENSE` en la raíz), lo que es compatible con el upstream.
- `apps/worker/carelink/UPSTREAM.md` conserva la atribución y el commit de origen.
- **Si en el futuro se quiere un producto cerrado o comercial,** hay que reescribir el cliente sin copiar el upstream o pedir una licencia a sus autores. El protocolo es pequeño: login, refresh y un POST. Antes de esa decisión se requiere revisión legal.
