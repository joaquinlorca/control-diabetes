# Spikes — Etapa 0 (código desechable, no es producto)

Nada de aquí se reutiliza tal cual en `apps/`. Los secretos y datos crudos viven
en `spikes/**/.secrets/` (gitignored, chmod 600). Nunca pegues tokens ni
payloads crudos en un chat ni en un commit.

## Preparación (una vez)

```bash
cd spikes/carelink
git clone https://github.com/ondrej1024/carelink-python-client upstream
git -C upstream checkout a627bd955932c06b3619a58332830b8ffdafddc7   # commit auditado (2026-11-27)
```

Requiere `uv`. No hace falta Firefox ni selenium: el login usa tu navegador normal.

## Paso 1 — Cuenta Care Partner de prueba (primero esta, no la de paciente)

> ⚠️ Según el upstream, **un login nuevo cierra las sesiones anteriores de esa
> misma cuenta**. No está claro si loguear la cuenta de PACIENTE con el cliente
> "carepartner" puede desconectar MiniMed Mobile (y cortar la subida de datos).
> Por eso probamos primero con una cuenta seguidora nueva, que nadie más usa.

1. En el celular, instala **CareLink Connect** y crea una cuenta Care Partner nueva,
   **con país Chile** (los seguidores deben ser del mismo país) y **sin MFA**.
2. Desde esa app, envía la solicitud de seguimiento al usuario de paciente
   y acéptala desde MiniMed Mobile/CareLink dentro de 24 h.
3. **Cierra sesión de CareLink Connect en el celular** (para que nuestro login
   no "compita" con la app).

## Paso 2 — Login (en TU terminal, no a través de Claude)

```bash
cd spikes/carelink && uv run login.py
```

Sigue las instrucciones en pantalla (DevTools → Network → copiar la URL
`com.medtronic.carepartner:/sso?code=…`). Esto además prueba la **estrategia B**
(login por copiar/pegar sin navegador automatizado).

## Paso 3 — Probe (puede correrlo Claude)

```bash
cd spikes/carelink && uv run probe.py
```

Imprime solo rutas, tipos, conteos y enums en MAYÚSCULAS; nunca números,
nombres ni seriales. El crudo queda en `.secrets/raw-*.json`.

## Paso 4 — Vida útil del token (3–7 días, en tu Mac)

```bash
cd spikes/carelink && caffeinate -i uv run watch.py --interval 30
# luego: uv run python summarize_log.py
```

## Paso 5 — ¿Vercel puede llegar a CareLink? (sin credenciales)

```bash
cd spikes/vercel-ip
npx vercel@latest login          # una vez
npx vercel@latest deploy --prod --yes --name spike-carelink-ip
# abre <url>/api  → esperado: 200 en config pública y 401 (no 403/HTML) en endpoints protegidos
npx vercel@latest remove spike-carelink-ip --yes   # al terminar
```

Línea base desde tu Mac (2026-12-10): discover 200 · sso config 200 · openid 200 ·
`/users/me` 401 JSON · `/display/message` 401 JSON.

## Paso 6 — Duet con conector custom (sin código)

Ver `docs/spikes/0001-duet.md`.
