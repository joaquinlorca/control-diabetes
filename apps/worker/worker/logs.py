"""Allow-list logger (CLAUDE.md principle 4).

Only known keys survive, and only with safe values: booleans, small integers
for count-like fields, and short lowercase codes. Everything else is dropped
silently. There is no free-text message field on purpose.
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time
from typing import Any, TextIO

# Integer fields (counts, durations, HTTP codes). Never clinical values.
INT_FIELDS = frozenset(
    {
        "duration_ms",
        "readings",
        "events",
        "skipped",
        "links",
        "status_code",
        "patients_found",
        "kek_version",
        "failures",
        "accounts",
        "matched",
        "expired",
        "unmatched",
        "assigned",
        "queued",
        "waiting",
        "marked",
        "already_sent",
        "missing",
        "free_slots",
    }
)
BOOL_FIELDS = frozenset({"token_refreshed", "clock_offset_mismatch", "ok", "alert_sent"})
CODE_FIELDS = frozenset({"event", "outcome", "error_code", "account", "reason", "check"})

_CODE_RE = re.compile(r"^[a-z0-9][a-z0-9_.:-]{0,39}$")
_MAX_INT = 10_000_000

_stream: TextIO = sys.stdout


def set_stream(stream: TextIO) -> None:
    """Tests capture output here."""
    global _stream
    _stream = stream


def sanitize(fields: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in fields.items():
        if key in BOOL_FIELDS and isinstance(value, bool):
            out[key] = value
        elif key in INT_FIELDS and isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= _MAX_INT:
            out[key] = value
        elif key in CODE_FIELDS and isinstance(value, str) and _CODE_RE.match(value):
            out[key] = value
    return out


def log_event(event: str, **fields: Any) -> None:
    record = sanitize({"event": event, **fields})
    record["ts"] = int(time.time())
    _stream.write(json.dumps(record, separators=(",", ":")) + "\n")
    _stream.flush()


def quiet_third_party_loggers() -> None:
    """Libraries must not log request details (URLs, headers)."""
    for name in ("httpx", "httpcore", "psycopg", "urllib3", "uvicorn.access"):
        logging.getLogger(name).setLevel(logging.WARNING)
