"""Settings from environment variables (Vercel project "worker" only)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from carelink.client import CARELINK_CONFIG_URL


class ConfigError(RuntimeError):
    pass


def _required(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        raise ConfigError(f"missing environment variable {name}")
    return value


@dataclass(frozen=True)
class Settings:
    database_url: str = field(repr=False)
    sync_hmac_secret: bytes = field(repr=False)
    admin_hmac_secret: bytes = field(repr=False)
    resend_api_key: str | None = field(default=None, repr=False)
    admin_email: str | None = field(default=None, repr=False)
    discovery_url: str = CARELINK_CONFIG_URL
    lease_seconds: int = 120

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            database_url=_required("DATABASE_URL"),
            sync_hmac_secret=_required("SYNC_HMAC_SECRET").encode(),
            admin_hmac_secret=_required("ADMIN_HMAC_SECRET").encode(),
            resend_api_key=os.environ.get("RESEND_API_KEY") or None,
            admin_email=os.environ.get("ADMIN_EMAIL") or None,
            discovery_url=os.environ.get("CARELINK_DISCOVERY_URL") or CARELINK_CONFIG_URL,
        )
