"""Admin: list the onboarding requests to send from each pool account (ADR-0025).

Run it in YOUR terminal (never through an agent):

    cd apps/worker
    uv run python scripts/pending.py --worker-url https://<worker>.vercel.app

- ADMIN_HMAC_SECRET is read from the environment or asked for (hidden).
- The worker first moves no_capacity requests to accounts with free slots.
- The CareLink usernames appear ONLY here, in your terminal. Don't paste them
  into a chat, a ticket or a commit.
- For each account with queued requests it saves the list in
  scripts/.secrets/pending-<label>.json (chmod 600), which mark_sent.py reads.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import SECRETS, write_private_json
from link_account import check_worker_url, post, secret


def pending_file(label: str) -> Path:
    return SECRETS / f"pending-{label}.json"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--worker-url", required=True)
    args = ap.parse_args()
    base = check_worker_url(args.worker_url)
    resp = post(base + "/admin/pending", b"{}", secret())
    try:
        result = resp.json()
    except ValueError:
        result = {}
    if resp.status_code != 200 or not result.get("ok"):
        print(f"HTTP {resp.status_code}: {result.get('error', 'error')}", file=sys.stderr)
        return 1

    for old in SECRETS.glob("pending-*.json") if SECRETS.exists() else []:
        old.unlink()

    with_queue: list[str] = []
    print(f"{'Cuenta':<8} {'Nombre en la app':<18} {'Estado':<17} {'Cupos libres':>12}  En cola")
    for acc in result.get("accounts", []):
        queued = [str(u) for u in acc.get("queued", [])]
        print(
            f"{acc['label']:<8} {acc['display_name']:<18} {acc.get('status', ''):<17} "
            f"{acc['free_slots']:>12}  {len(queued)}"
        )
        for username in queued:
            print(f"{'':<8} - {username}")
        if queued:
            with_queue.append(acc["label"])
            write_private_json(pending_file(acc["label"]), {"account_label": acc["label"], "usernames": queued})
    waiting = int(result.get("waiting", 0))
    print()
    if waiting:
        print(f"⚠️ {waiting} solicitudes sin cupo en ninguna cuenta: crea una cuenta nueva del pool (runbook).")
    if not with_queue:
        print("No hay solicitudes en cola.")
        return 0
    print("Pasos siguientes, por cada cuenta con solicitudes en cola (docs/runbooks/onboarding.md):")
    print("  1. Detén cualquier otro proceso que use esa cuenta del pool.")
    print("  2. En la app CareLink Connect, inicia sesión con esa cuenta y envía una solicitud por cada usuario.")
    print("     No vuelvas a correr pending.py hasta terminar mark_sent.py: reescribe la lista guardada.")
    for label in with_queue:
        print(f"  3. uv run python scripts/mark_sent.py --worker-url {base} --account {label}")
    print("  4. cd scripts && uv run login.py   (login nuevo de la cuenta del pool)")
    print(
        f"  5. uv run python scripts/link_account.py --worker-url {base} --relogin-only "
        "--account-label <cuenta> --token-file scripts/.secrets/logindata.json"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
