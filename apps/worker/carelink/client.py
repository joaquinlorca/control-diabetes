# Derived from carelink_client2.py by Ondrej Wisniewski (AGPL-3.0),
# commit a627bd955932c06b3619a58332830b8ffdafddc7. Local changes: UPSTREAM.md.
"""Minimal CareLink Care Partner client: discovery, refresh, user, patients, data.

This module never logs and never writes files. Exceptions carry only an HTTP
status code, never tokens or response bodies.
"""

from __future__ import annotations

import base64
import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

CARELINK_CONFIG_URL = "https://clcloud.minimed.eu/connect/carepartner/v13/discover/android/3.6"
AUTH_ERROR_CODES = frozenset({401, 403})
# Answers from the token endpoint that mean "this refresh token is dead".
REFRESH_REFUSED_CODES = frozenset({400, 401, 403})
CARE_PARTNER_ROLES = frozenset({"CARE_PARTNER", "CARE_PARTNER_OUS"})
COMMON_HEADERS = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 10; Nexus 5X Build/QQ3A.200805.001)",
}
DEFAULT_TIMEOUT = httpx.Timeout(20.0, connect=10.0)


class CareLinkError(Exception):
    """Base error. Never carries secrets."""


class TransientError(CareLinkError):
    """Network failure or 5xx: worth retrying at the next scheduled sync."""

    def __init__(self, status_code: int | None = None) -> None:
        super().__init__(f"transient CareLink failure (HTTP {status_code})")
        self.status_code = status_code


class RefreshRefused(CareLinkError):
    """CareLink refused the refresh token: only a new login helps. Never retry."""

    def __init__(self, status_code: int) -> None:
        super().__init__(f"refresh token refused (HTTP {status_code})")
        self.status_code = status_code


class AuthError(CareLinkError):
    """401/403 on a data call (expired access token, revoked follow, ...)."""

    def __init__(self, status_code: int) -> None:
        super().__init__(f"CareLink auth error (HTTP {status_code})")
        self.status_code = status_code


class ProtocolError(CareLinkError):
    """Unexpected response shape."""


@dataclass(frozen=True)
class TokenBundle:
    access_token: str = field(repr=False)
    refresh_token: str = field(repr=False)
    client_id: str
    scope: str = "profile openid offline_access"
    mag_identifier: str | None = field(default=None, repr=False)
    client_secret: str | None = field(default=None, repr=False)

    def to_json(self) -> bytes:
        data: dict[str, str] = {
            "access_token": self.access_token,
            "refresh_token": self.refresh_token,
            "client_id": self.client_id,
            "scope": self.scope,
        }
        if self.mag_identifier:
            data["mag-identifier"] = self.mag_identifier
        if self.client_secret:
            data["client_secret"] = self.client_secret
        return json.dumps(data, separators=(",", ":")).encode()

    @classmethod
    def from_mapping(cls, data: dict[str, Any]) -> TokenBundle:
        try:
            access, refresh, client_id = data["access_token"], data["refresh_token"], data["client_id"]
        except KeyError as e:
            raise ProtocolError(f"token bundle is missing {e.args[0]}") from None
        if not all(isinstance(v, str) and v for v in (access, refresh, client_id)):
            raise ProtocolError("token bundle has empty fields")
        return cls(
            access_token=access,
            refresh_token=refresh,
            client_id=client_id,
            scope=str(data.get("scope") or "profile openid offline_access"),
            mag_identifier=data.get("mag-identifier") or data.get("mag_identifier") or None,
            client_secret=data.get("client_secret") or None,
        )

    @classmethod
    def from_json(cls, raw: bytes) -> TokenBundle:
        return cls.from_mapping(json.loads(raw))


def access_token_claims(access_token: str) -> dict[str, Any]:
    """Decode the JWT payload WITHOUT verifying it (only exp and token_details are read)."""
    try:
        part = access_token.split(".")[1]
        part += "=" * (-len(part) % 4)
        claims = json.loads(base64.urlsafe_b64decode(part))
    except (IndexError, ValueError):
        return {}
    return claims if isinstance(claims, dict) else {}


def access_token_expires_in(bundle: TokenBundle, now: float | None = None) -> float:
    exp = access_token_claims(bundle.access_token).get("exp")
    if not isinstance(exp, (int, float)):
        return -1.0
    return float(exp) - (time.time() if now is None else now)


@dataclass(frozen=True)
class RegionConfig:
    base_url_carelink: str
    base_url_cumulus: str
    token_url: str


class CareLinkClient:
    def __init__(self, http: httpx.Client, discovery_url: str = CARELINK_CONFIG_URL) -> None:
        self._http = http
        self._discovery_url = discovery_url
        self._configs: dict[str, RegionConfig] = {}

    # -- transport -----------------------------------------------------------
    def _request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        try:
            resp = self._http.request(method, url, timeout=DEFAULT_TIMEOUT, **kwargs)
        except httpx.HTTPError:
            raise TransientError(None) from None
        if resp.status_code >= 500:
            raise TransientError(resp.status_code)
        return resp

    @staticmethod
    def _json(resp: httpx.Response) -> Any:
        try:
            return resp.json()
        except ValueError:
            raise ProtocolError(f"non-JSON response (HTTP {resp.status_code})") from None

    @staticmethod
    def _headers(bundle: TokenBundle) -> dict[str, str]:
        headers = dict(COMMON_HEADERS)
        if bundle.mag_identifier:
            headers["mag-identifier"] = bundle.mag_identifier
        headers["Authorization"] = "Bearer " + bundle.access_token
        return headers

    # -- discovery -------------------------------------------------------------
    def config(self, country: str) -> RegionConfig:
        country = country.upper()
        if country in self._configs:
            return self._configs[country]
        resp = self._request("GET", self._discovery_url)
        if resp.status_code != 200:
            raise ProtocolError(f"discovery failed (HTTP {resp.status_code})")
        data = self._json(resp)
        try:
            region = next(c[country]["region"] for c in data["supportedCountries"] if country in c)
            cp = next(c for c in data["CP"] if c["region"] == region)
            sso_resp = self._request("GET", cp[cp["UseSSOConfiguration"]])
            sso = self._json(sso_resp)
            server = sso["server"]
            base = f"https://{server['hostname']}:{server['port']}/{server['prefix']}".rstrip("/")
            cfg = RegionConfig(
                base_url_carelink=cp["baseUrlCareLink"],
                base_url_cumulus=cp["baseUrlCumulus"],
                token_url=base + sso["system_endpoints"]["token_endpoint_path"],
            )
        except (KeyError, StopIteration, TypeError):
            raise ProtocolError("unexpected discovery shape") from None
        self._configs[country] = cfg
        return cfg

    # -- token -------------------------------------------------------------------
    def refresh(self, cfg: RegionConfig, bundle: TokenBundle) -> TokenBundle:
        """Exchange the refresh token. The OLD refresh token is dead afterwards:
        the caller must persist the returned bundle before doing anything else."""
        data = {
            "refresh_token": bundle.refresh_token,
            "client_id": bundle.client_id,
            "grant_type": "refresh_token",
        }
        if bundle.client_secret:
            data["client_secret"] = bundle.client_secret
        headers = {"mag-identifier": bundle.mag_identifier} if bundle.mag_identifier else {}
        resp = self._request("POST", cfg.token_url, headers=headers, data=data)
        if resp.status_code in REFRESH_REFUSED_CODES:
            raise RefreshRefused(resp.status_code)
        if resp.status_code != 200:
            raise ProtocolError(f"refresh failed (HTTP {resp.status_code})")
        new = self._json(resp)
        if not isinstance(new, dict) or not new.get("access_token") or not new.get("refresh_token"):
            raise ProtocolError("refresh response without tokens")
        return TokenBundle(
            access_token=new["access_token"],
            refresh_token=new["refresh_token"],
            client_id=bundle.client_id,
            scope=bundle.scope,
            mag_identifier=bundle.mag_identifier,
            client_secret=bundle.client_secret,
        )

    # -- data ----------------------------------------------------------------------
    def _authed_json(self, method: str, url: str, bundle: TokenBundle, **kwargs: Any) -> Any:
        resp = self._request(method, url, headers=self._headers(bundle), **kwargs)
        if resp.status_code in AUTH_ERROR_CODES:
            raise AuthError(resp.status_code)
        if resp.status_code != 200:
            raise ProtocolError(f"unexpected HTTP {resp.status_code}")
        return self._json(resp)

    def get_user(self, cfg: RegionConfig, bundle: TokenBundle) -> dict[str, Any]:
        user = self._authed_json("GET", cfg.base_url_carelink + "/users/me", bundle)
        if not isinstance(user, dict):
            raise ProtocolError("unexpected /users/me shape")
        return user

    def get_patients(self, cfg: RegionConfig, bundle: TokenBundle) -> list[dict[str, Any]]:
        patients = self._authed_json("GET", cfg.base_url_carelink + "/links/patients", bundle)
        if not isinstance(patients, list):
            raise ProtocolError("unexpected /links/patients shape")
        return [p for p in patients if isinstance(p, dict)]

    def get_display_message(
        self,
        cfg: RegionConfig,
        bundle: TokenBundle,
        username: str,
        role: str,
        patient_id: str | None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"username": username}
        if role in CARE_PARTNER_ROLES:
            body["role"] = "carepartner"
            body["patientId"] = patient_id
        else:
            body["role"] = "patient"
        data = self._authed_json("POST", cfg.base_url_cumulus + "/display/message", bundle, content=json.dumps(body))
        if not isinstance(data, dict):
            raise ProtocolError("unexpected /display/message shape")
        return data
