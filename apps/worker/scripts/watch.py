# /// script
# requires-python = ">=3.11"
# dependencies = ["requests"]
# ///
"""Measure token lifetime: fetch every N minutes and log only metadata.

    caffeinate -i uv run watch.py --interval 30

Leave it running 3-7 days. Results: .secrets/token_log.jsonl (no secrets).
"""

from __future__ import annotations

import argparse
import json
import sys
import time

from common import HERE, TOKEN_FILE, log_token_event

sys.path.insert(0, str(HERE / "upstream"))
import carelink_client2 as cl


def once() -> None:
    before = json.loads(TOKEN_FILE.read_text())
    client = cl.CareLinkClient(tokenFile=str(TOKEN_FILE))
    try:
        ok = client.init() and client.getRecentData() is not None
        err = None
        if not ok and client.initFailedTransient():
            err = "transient_network_or_5xx"
        elif not ok:
            err = "init_or_fetch_failed"

    except cl.TokenRefreshRefused as e:
        ok, err = False, f"refresh_refused_{e.status_code}"
    except Exception as e:  # noqa: BLE001 - network etc.; message has no secrets
        ok, err = False, type(e).__name__
    after = json.loads(TOKEN_FILE.read_text())
    log_token_event(
        "watch",
        after,
        ok=ok,
        err=err,
        http=client.getLastResponseCode(),
        refreshed=after.get("refresh_token") != before.get("refresh_token"),
    )
    print(
        time.strftime("%Y-%m-%d %H:%M"), "ok" if ok else f"FALLO {err} HTTP {client.getLastResponseCode()}", flush=True
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--interval", type=float, default=30, help="minutes")
    args = ap.parse_args()
    while True:
        once()
        time.sleep(args.interval * 60)


if __name__ == "__main__":
    main()
