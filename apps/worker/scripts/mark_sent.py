"""Admin: tell the worker which follow requests were sent from a pool account (ADR-0025).

Run it in YOUR terminal after sending the requests from the CareLink Connect app:

    cd apps/worker
    uv run python scripts/mark_sent.py --worker-url https://<worker>.vercel.app --account cp-02

- Sends the usernames saved by pending.py (scripts/.secrets/pending-<label>.json),
  signed with ADMIN_HMAC_SECRET. Only those still queued are marked; those already
  marked as sent count as done; the rest (cancelled meanwhile) are shown here so
  you cancel them in the app.
- The worker leaves the account in relogin_expected: no sync or discovery until
  you log in again and run link_account.py --relogin-only.
- Prints counts only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import write_private_json
from link_account import check_worker_url, post, secret
from pending import pending_file


def report_missing(missing: list[str]) -> None:
    if missing:
        print(
            f"⚠️ {len(missing)} ya no estaban en cola (la persona canceló o borró su cuenta). "
            "Abre la app CareLink Connect con esta cuenta y cancela la solicitud a:"
        )
        for username in missing:
            print(f"   - {username}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--worker-url", required=True)
    ap.add_argument("--account", required=True, help="etiqueta de la cuenta del pool, p. ej. cp-02")
    args = ap.parse_args()
    base = check_worker_url(args.worker_url)
    path = pending_file(args.account)
    if not path.exists():
        sys.exit(f"No existe {path}. Corre primero pending.py.")
    saved = json.loads(path.read_text())
    if saved.get("account_label") != args.account or not saved.get("usernames"):
        sys.exit(f"{path} no corresponde a {args.account}. Corre pending.py de nuevo.")
    # One call per username: the worker answers with counts only, so this is how the
    # script knows (locally, in your terminal) which requests are no longer queued.
    # Progress (what is left and what was missing) is saved after each call: a re-run
    # after a failure only sends the rest, keeps the missing list, and counts requests
    # already marked as sent (already_sent) as done, never as "missing".
    key = secret()
    marked = 0
    already = 0
    missing: list[str] = list(saved.get("missing", []))
    remaining = list(saved["usernames"])

    def stop(reason: str) -> int:
        print(reason, file=sys.stderr)
        print(
            f"Se detuvo. Marcadas en esta corrida: {marked}. Quedan {len(remaining)}: "
            "corre mark_sent.py de nuevo (solo envía las que faltan).",
            file=sys.stderr,
        )
        report_missing(missing)
        return 1

    while remaining:
        username = remaining[0]
        body = json.dumps({"account_label": args.account, "usernames": [username]}).encode()
        try:
            resp = post(base + "/admin/mark-sent", body, key)
        except SystemExit as e:  # post() exits on network errors: keep the report
            return stop(str(e.code))
        try:
            result = resp.json()
        except ValueError:
            result = {}
        if resp.status_code != 200 or not result.get("ok"):
            return stop(f"HTTP {resp.status_code}: {result.get('error', 'error')}")
        marked += int(result.get("marked", 0))
        already += int(result.get("already_sent", 0))
        if int(result.get("missing", 0)):
            missing.append(username)
        remaining.pop(0)
        if remaining:
            write_private_json(path, {"account_label": args.account, "usernames": remaining, "missing": missing})
    path.unlink()
    print(f"Marcadas como enviadas: {marked}. La cuenta {args.account} queda esperando un login nuevo.")
    if already:
        print(f"{already} ya estaban marcadas como enviadas (corrida anterior): no hay que hacer nada con ellas.")
    report_missing(missing)
    print("Siguiente: login.py y luego link_account.py --relogin-only (docs/runbooks/onboarding.md).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
