# Scripts de admin del worker

Se corren **en tu terminal**, nunca a través de un agente. No imprimen tokens ni datos de salud. Los secretos y los datos crudos quedan en `scripts/.secrets/` (gitignored, chmod 600): nunca los pegues en un chat ni en un commit.

| Script | Para qué |
|---|---|
| `login.py` | Login de la cuenta Care Partner en tu navegador normal (copiar y pegar la URL `com.medtronic.carepartner:/sso?code=…` desde DevTools → Network). Deja el token en `.secrets/logindata.json`. |
| `link_account.py` | Entrega ese token al worker (`/admin/link`, firmado con HMAC) y lo vincula a tu usuario. Después borra la copia local. |
| `probe.py` | Diagnóstico: lee CareLink una vez e imprime solo la forma de los datos (rutas, tipos, conteos y enums). El crudo queda en `.secrets/raw-*.json`. |
| `watch.py` + `summarize_log.py` | Diagnóstico: mide la vida útil del token (dejarlo corriendo días) y resume el log de metadatos. |

`probe.py` y `watch.py` usan el cliente upstream clonado (el worker usa la copia vendorizada en `apps/worker/carelink/`):

```bash
cd apps/worker/scripts
git clone https://github.com/ondrej1024/carelink-python-client upstream
git -C upstream checkout a627bd955932c06b3619a58332830b8ffdafddc7   # commit auditado (2026-11-27)
```

## Re-login cuando el worker pide `needs_relogin`

1. Detén cualquier otro proceso que use la cuenta Care Partner. Un login nuevo cierra las sesiones anteriores de esa misma cuenta.
2. `cd apps/worker/scripts && uv run login.py`
3. `cd apps/worker && uv run python scripts/link_account.py --worker-url https://<worker>.vercel.app --user-id <uuid> --token-file scripts/.secrets/logindata.json`

La cuenta Care Partner es una cuenta seguidora propia, con país Chile y sin MFA, que sigue al paciente. No uses la cuenta de paciente.
