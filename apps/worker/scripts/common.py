"""Shared helpers for the CareLink admin scripts (login, probe, watch). Not product code."""

from __future__ import annotations

import base64
import json
import os
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SECRETS = HERE / ".secrets"
TOKEN_FILE = SECRETS / "logindata.json"
TOKEN_LOG = SECRETS / "token_log.jsonl"
DISCOVERY_URL = "https://clcloud.minimed.eu/connect/carepartner/v13/discover/android/3.6"


def ensure_secrets_dir() -> None:
    SECRETS.mkdir(mode=0o700, exist_ok=True)


def write_private_json(path: Path, obj: object) -> None:
    ensure_secrets_dir()
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(obj, f, indent=2)


def jwt_claims(token: str) -> dict:
    """Decode a JWT payload WITHOUT verifying it (only to read exp/iat)."""
    try:
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part))
    except Exception:  # noqa: BLE001 - any malformed token just yields no claims
        return {}


def safe_token_summary(token_data: dict) -> dict:
    """Non-secret, non-identifying metadata about the tokens."""
    claims = jwt_claims(token_data.get("access_token", ""))
    now = time.time()
    details = claims.get("token_details", {}) if isinstance(claims.get("token_details"), dict) else {}
    return {
        "at": int(now),
        "access_token_ttl_s": int(claims["exp"] - claims["iat"]) if "exp" in claims and "iat" in claims else None,
        "access_token_expires_in_s": int(claims["exp"] - now) if "exp" in claims else None,
        "has_refresh_token": bool(token_data.get("refresh_token")),
        "refresh_token_is_jwt": token_data.get("refresh_token", "").count(".") == 2,
        "claim_keys": sorted(claims.keys()),
        "token_details_keys": sorted(details.keys()),
        "country": details.get("country"),
        "scope": token_data.get("scope"),
    }


def log_token_event(event: str, token_data: dict | None = None, **extra) -> None:
    ensure_secrets_dir()
    row = {"event": event, **(safe_token_summary(token_data) if token_data else {"at": int(time.time())}), **extra}
    with open(TOKEN_LOG, "a") as f:
        f.write(json.dumps(row) + "\n")
    os.chmod(TOKEN_LOG, 0o600)
