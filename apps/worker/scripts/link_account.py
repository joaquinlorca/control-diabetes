"""Admin: hand a fresh Care Partner token to the worker and link it to a user.

Run it in YOUR terminal (never through an agent):

    cd apps/worker
    uv run python scripts/link_account.py \
        --worker-url https://<worker>.vercel.app \
        --user-id <uuid of your Supabase Auth user> \
        --token-file scripts/.secrets/logindata.json

- ADMIN_HMAC_SECRET is read from the environment or asked for (hidden).
- The token goes over HTTPS to /admin/link, signed; the worker encrypts it
  with the KEK, which never leaves Vercel (ADR-0010).
- On success the local token file is overwritten and deleted: from now on the
  worker is the only holder of the (rotating) refresh token. Never use that
  Care Partner account anywhere else again, or the worker loses its session.
- Nothing secret is printed.

    uv run python scripts/link_account.py --worker-url ... --check-carelink
checks that the worker's region can reach CareLink (no credentials involved).

    uv run python scripts/link_account.py --worker-url ... --relogin-only \
        --account-label cp-02 --token-file scripts/.secrets/logindata.json
only replaces the token of an EXISTING pool account and reactivates it (after an
onboarding batch or a needs_relogin). No link is touched. An unknown label is
rejected (account_not_found). To register a new pool account add
--new-account --display-name "Glico 03" (rejected if the label already exists).
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from worker.hmac_auth import sign


def secret() -> bytes:
    value = os.environ.get("ADMIN_HMAC_SECRET") or getpass.getpass("ADMIN_HMAC_SECRET (oculto): ")
    if not value:
        sys.exit("Falta ADMIN_HMAC_SECRET.")
    return value.strip().encode()


def check_worker_url(url: str) -> str:
    base = url.rstrip("/")
    if not (base.startswith("https://") or base.startswith(("http://127.0.0.1", "http://localhost"))):
        sys.exit("La URL del worker debe ser https://")
    return base


def post(url: str, body: bytes, key: bytes) -> httpx.Response:
    try:
        return httpx.post(
            url,
            content=body,
            headers={"content-type": "application/json", "x-signature": sign(body, key)},
            timeout=60,
        )
    except httpx.HTTPError as e:
        sys.exit(f"No pude conectar con el worker ({type(e).__name__}).")


def shred(path: Path) -> None:
    size = path.stat().st_size
    with open(path, "r+b") as f:
        f.write(os.urandom(size))
        f.flush()
        os.fsync(f.fileno())
    path.unlink()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--worker-url", required=True)
    ap.add_argument("--user-id")
    ap.add_argument("--token-file", type=Path)
    ap.add_argument("--account-label", default="cp-01")
    ap.add_argument("--timezone", default="America/Santiago")
    ap.add_argument("--patient-index", type=int, default=0)
    ap.add_argument("--keep-token-file", action="store_true", help="no borrar el archivo local (no recomendado)")
    ap.add_argument("--check-carelink", action="store_true")
    ap.add_argument("--relogin-only", action="store_true", help="solo reemplazar el token de la cuenta, sin vincular")
    ap.add_argument(
        "--new-account", action="store_true", help="con --relogin-only: registrar una cuenta nueva del pool"
    )
    ap.add_argument("--display-name", help='con --new-account: nombre del perfil en la app, p. ej. "Glico 03"')
    args = ap.parse_args()
    base = check_worker_url(args.worker_url)
    key = secret()

    if args.check_carelink:
        resp = post(base + "/health/carelink", b"{}", key)
        print(f"HTTP {resp.status_code}: {resp.text[:300]}")
        return 0 if resp.status_code == 200 else 1

    if not args.token_file:
        sys.exit("Falta --token-file.")
    if args.relogin_only == bool(args.user_id):
        sys.exit("Usa --user-id <uuid> para vincular, o --relogin-only para solo reemplazar el token.")
    if args.new_account and not (args.relogin_only and args.display_name):
        sys.exit("--new-account va con --relogin-only y --display-name.")
    if args.display_name and not args.new_account:
        sys.exit("--display-name solo se usa con --new-account.")
    raw = json.loads(args.token_file.read_text())
    token = {k: raw[k] for k in ("access_token", "refresh_token", "client_id", "scope", "mag-identifier") if raw.get(k)}
    payload: dict[str, object] = {"account_label": args.account_label, "token": token}
    if args.new_account:
        payload.update({"new_account": True, "display_name": args.display_name})
    if not args.relogin_only:
        payload.update({"user_id": args.user_id, "timezone": args.timezone, "patient_index": args.patient_index})
    body = json.dumps(payload).encode()
    resp = post(base + "/admin/link", body, key)
    try:
        result = resp.json()
    except ValueError:
        result = {"error": "respuesta no JSON"}
    safe = {k: result.get(k) for k in ("ok", "error", "patients_found", "role_known") if k in result}
    print(f"HTTP {resp.status_code}: {safe}")
    if resp.status_code != 200 or not result.get("ok"):
        print("No se vinculó. El archivo de token se conserva.", file=sys.stderr)
        return 1
    done = "Token reemplazado y cuenta reactivada" if args.relogin_only else "Vinculado"
    if args.keep_token_file:
        print(f"{done}. ⚠️ Conservaste el archivo local: no lo uses nunca más (rotaría el token del worker).")
    else:
        shred(args.token_file)
        print(f"{done}. Archivo local de token sobrescrito y borrado: {args.token_file}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
