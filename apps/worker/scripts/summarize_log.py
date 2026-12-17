"""Summarize .secrets/token_log.jsonl (metadata only)."""

import json
from datetime import datetime

from common import TOKEN_LOG

rows = [json.loads(line) for line in TOKEN_LOG.read_text().splitlines() if line.strip()]


def fmt(t):
    return datetime.fromtimestamp(t).strftime("%m-%d %H:%M")


print(f"eventos: {len(rows)} · desde {fmt(rows[0]['at'])} hasta {fmt(rows[-1]['at'])}")
print("TTL access token (s):", sorted({r.get("access_token_ttl_s") for r in rows if r.get("access_token_ttl_s")}))
print("refresh rotado en", sum(1 for r in rows if r.get("refreshed")), "eventos")
fails = [r for r in rows if r.get("ok") is False]
print("fallos:", len(fails), [(fmt(r["at"]), r.get("err"), r.get("http")) for r in fails[-10:]])
print("claims del access token:", rows[-1].get("claim_keys"), rows[-1].get("token_details_keys"))
