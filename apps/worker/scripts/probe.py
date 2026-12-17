# /// script
# requires-python = ">=3.11"
# dependencies = ["requests"]
# ///
"""Fetch CareLink data once and print a REDACTED shape report.

- Raw payload goes only to .secrets/raw-<ts>.json (gitignored, chmod 600).
- Stdout shows paths, types, counts and UPPERCASE enum values only:
  never numbers (glucose/insulin), names, usernames or serials.

    uv run probe.py
"""

from __future__ import annotations

import json
import re
import sys
import time
from collections import defaultdict
from datetime import datetime

import requests
from common import HERE, SECRETS, TOKEN_FILE, log_token_event, write_private_json

sys.path.insert(0, str(HERE / "upstream"))
import carelink_client2 as cl

PII_HINTS = ("name", "mail", "phone", "serial", "birth", "address", "patient", "user", "id")
ENUM_RE = re.compile(r"[A-Z][A-Z_]{1,40}")
ISO_RE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}")


def is_pii_key(key: str) -> bool:
    k = key.lower()
    return any(h in k for h in PII_HINTS) and k not in {"guid"}


class Stats:
    def __init__(self) -> None:
        self.count = 0
        self.types: set[str] = set()
        self.enums: set[str] = set()
        self.str_kinds: set[str] = set()
        self.times: list[datetime] = []


def walk(obj, path: str, stats: dict[str, Stats], key: str = "") -> None:
    s = stats[path]
    s.count += 1
    if isinstance(obj, dict):
        s.types.add("object")
        for k, v in obj.items():
            walk(v, f"{path}.{k}" if path else k, stats, k)
    elif isinstance(obj, list):
        s.types.add("array")
        for item in obj:
            walk(item, f"{path}[]", stats, key)
    elif isinstance(obj, bool):
        s.types.add("bool")
    elif isinstance(obj, (int, float)):
        s.types.add("number")
    elif obj is None:
        s.types.add("null")
    elif isinstance(obj, str):
        s.types.add("string")
        if is_pii_key(key):
            s.str_kinds.add("<redactado>")
        elif ENUM_RE.fullmatch(obj):
            if len(s.enums) < 25:
                s.enums.add(obj)
        elif ISO_RE.match(obj):
            s.str_kinds.add("datetime")
            try:
                s.times.append(datetime.fromisoformat(obj.replace("Z", "+00:00")))
            except ValueError:
                pass
        else:
            s.str_kinds.add(f"texto(len {len(obj)})" if len(obj) < 12 else "texto")


def report(data: dict) -> str:
    stats: dict[str, Stats] = defaultdict(Stats)
    walk(data, "", stats)
    lines = ["| ruta | n | tipos | valores enum / formato |", "|---|---|---|---|"]
    for path in sorted(p for p in stats if p):
        s = stats[path]
        extra = ", ".join(sorted(s.enums)) or ", ".join(sorted(s.str_kinds))
        if len(s.times) > 1:
            span = (max(s.times) - min(s.times)).total_seconds() / 3600
            extra += f" · span {span:.1f} h"
        lines.append(f"| `{path}` | {s.count} | {'/'.join(sorted(s.types))} | {extra} |")
    return "\n".join(lines)


def main() -> int:
    if not TOKEN_FILE.exists():
        print("Falta .secrets/logindata.json: corre primero `uv run login.py` en tu terminal.")
        return 1
    client = cl.CareLinkClient(tokenFile=str(TOKEN_FILE))
    before = json.loads(TOKEN_FILE.read_text())
    if not client.init():
        log_token_event("init_failed", before, http=client.getLastResponseCode())
        print(f"init() falló (HTTP {client.getLastResponseCode()}).")
        return 1

    user = client._CareLinkClient__user or {}
    cfg = client._CareLinkClient__config
    tok = json.loads(TOKEN_FILE.read_text())
    print(f"rol: {user.get('role')} · claves de /users/me: {sorted(user.keys())}")

    # How many patients does this account follow, and with which fields?
    if user.get("role") in ("CARE_PARTNER", "CARE_PARTNER_OUS"):
        r = requests.get(
            cfg["baseUrlCareLink"] + "/links/patients",
            headers={**cl.COMMON_HEADERS, "Authorization": "Bearer " + tok["access_token"]},
            timeout=20,
        )
        links = r.json() if r.ok else []
        print(
            f"/links/patients: HTTP {r.status_code} · pacientes seguidos: {len(links)} · "
            f"claves: {sorted(links[0].keys()) if links else []}"
        )

    t0 = time.time()
    data = client.getRecentData()
    after = json.loads(TOKEN_FILE.read_text())
    refreshed = after.get("refresh_token") != before.get("refresh_token")
    log_token_event(
        "fetch",
        after,
        http=client.getLastResponseCode(),
        refreshed=refreshed,
        ok=data is not None,
        latency_ms=int((time.time() - t0) * 1000),
    )
    if data is None:
        print(f"getRecentData() sin datos (HTTP {client.getLastResponseCode()}).")
        return 1

    ts = time.strftime("%Y%m%d-%H%M%S")
    write_private_json(SECRETS / f"raw-{ts}.json", data)
    rep = report(data)
    (SECRETS / f"shape-{ts}.md").write_text(rep)
    print(f"HTTP {client.getLastResponseCode()} · {int((time.time() - t0) * 1000)} ms · refresh rotado: {refreshed}")
    print(f"crudo: .secrets/raw-{ts}.json (NO commitear)\n")
    print(rep)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
