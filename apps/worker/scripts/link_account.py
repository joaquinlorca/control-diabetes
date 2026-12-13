"""Admin: hand a fresh Care Partner token to the worker and link it to a user.

Run it in YOUR terminal (never through an agent):

    cd apps/worker
    uv run python scripts/link_account.py \
        --worker-url https://<worker>.vercel.app \
        --user-id <uuid of your Supabase Auth user> \
        --token-file ../../spikes/carelink/.secrets/logindata.json

- ADMIN_HMAC_SECRET is read from the environment or asked for (hidden).
- The token goes over HTTPS to /admin/link, signed; the worker encrypts it
  with the KEK, which never leaves Vercel (ADR-0010).
- On success the local token file is overwritten and deleted: from now on the
  worker is the only holder of the (rotating) refresh token. Never use that
  Care Partner account anywhere else again, or the worker loses its session.
- Nothing secret is printed.

    uv run python scripts/link_account.py --worker-url ... --check-carelink
checks that the worker's region can reach CareLink (no credentials involved).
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
    args = ap.parse_args()
    base = args.worker_url.rstrip("/")
    if not (base.startswith("https://") or base.startswith(("http://127.0.0.1", "http://localhost"))):
        sys.exit("La URL del worker debe ser https://")
    key = secret()

    if args.check_carelink:
        resp = post(base + "/health/carelink", b"{}", key)
        print(f"HTTP {resp.status_code}: {resp.text[:300]}")
        return 0 if resp.status_code == 200 else 1

    if not args.user_id or not args.token_file:
        sys.exit("Faltan --user-id y --token-file.")
    raw = json.loads(args.token_file.read_text())
    token = {k: raw[k] for k in ("access_token", "refresh_token", "client_id", "scope", "mag-identifier") if raw.get(k)}
    body = json.dumps(
        {
            "account_label": args.account_label,
            "user_id": args.user_id,
            "timezone": args.timezone,
            "patient_index": args.patient_index,
            "token": token,
        }
    ).encode()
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
    if args.keep_token_file:
        print("Vinculado. ⚠️ Conservaste el archivo local: no lo uses nunca más (rotaría el token del worker).")
    else:
        shred(args.token_file)
        print(f"Vinculado. Archivo local de token sobrescrito y borrado: {args.token_file}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
