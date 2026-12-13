"""HMAC request signatures (ADR-0002): X-Signature: t=<unix>,v1=<hex>.

v1 = HMAC-SHA256(secret, "<t>.<raw body>"). Rejects |now - t| > 300 s.
"""

from __future__ import annotations

import hashlib
import hmac
import time

TOLERANCE_SECONDS = 300


def sign(body: bytes, secret: bytes, t: int | None = None) -> str:
    t = int(time.time()) if t is None else t
    mac = hmac.new(secret, str(t).encode() + b"." + body, hashlib.sha256).hexdigest()
    return f"t={t},v1={mac}"


def verify(header: str | None, body: bytes, secret: bytes, now: float | None = None) -> bool:
    if not header or not secret:
        return False
    parts: dict[str, str] = {}
    for item in header.split(","):
        key, sep, value = item.strip().partition("=")
        if sep:
            parts[key] = value
    t_raw, mac = parts.get("t", ""), parts.get("v1", "")
    if not t_raw.isdigit() or len(mac) != 64:
        return False
    t = int(t_raw)
    current = time.time() if now is None else now
    if abs(current - t) > TOLERANCE_SECONDS:
        return False
    expected = hmac.new(secret, t_raw.encode() + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, mac)
