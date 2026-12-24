"""SYNTHETIC CareLink data and a fake CareLink server. Never real payloads."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx

DISCOVERY_URL = "https://discovery.example.test/discover"
SSO_URL = "https://discovery.example.test/sso.json"
CARELINK_BASE = "https://carelink.example.test/api"
CUMULUS_BASE = "https://cumulus.example.test/connect"
TOKEN_URL = "https://login.example.test:443/oauth/token"
SANTIAGO = ZoneInfo("America/Santiago")
SYNTHETIC_USERNAME = "synthetic-carepartner"
SYNTHETIC_PATIENT = "synthetic-patient"


def make_jwt(exp: float, username: str = SYNTHETIC_USERNAME, marker: str = "a") -> str:
    def b64(obj: dict[str, Any]) -> str:
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")

    claims = {
        "exp": int(exp),
        "iat": int(exp) - 10800,
        "token_details": {"country": "CL", "preferred_username": username, "roles": ["x"]},
        "jti": f"synthetic-{marker}",
    }
    return f"{b64({'alg': 'none'})}.{b64(claims)}.c2lnbmF0dXJl"


def synthetic_sg(i: int) -> int:
    return 90 + (i * 7) % 120  # 90..209, deterministic, not real


def make_payload(
    end_local: datetime,
    count: int = 288,
    tz: ZoneInfo = SANTIAGO,
    server_now: datetime | None = None,
) -> dict[str, Any]:
    """24 h of 5-minute readings ending at end_local (naive local wall time)."""
    end_utc = end_local.replace(tzinfo=tz).astimezone(UTC)
    utcs = [end_utc - timedelta(minutes=5 * (count - 1 - i)) for i in range(count)]
    locals_ = [u.astimezone(tz).replace(tzinfo=None) for u in utcs]
    fmt = "%Y-%m-%dT%H:%M:%S"
    sgs = [
        {
            "kind": "SG",
            "sensorState": "NO_ERROR_MESSAGE",
            "sg": synthetic_sg(i),
            "timestamp": t.strftime(fmt),
            "version": 1,
        }
        for i, t in enumerate(locals_)
    ]
    markers: list[dict[str, Any]] = []
    for i, t in enumerate(locals_):
        if i % 2 == 0:
            markers.append(
                {
                    "type": "AUTO_BASAL_DELIVERY",
                    "timestamp": t.strftime(fmt),
                    "displayTime": t.strftime(fmt),
                    "data": {"dataValues": {"bolusAmount": "0.025", "maxAutoBasalRate": "1.5"}},
                }
            )

    def at(i: int) -> datetime:
        return locals_[min(i, count - 1)]

    markers.append(
        {
            "type": "MEAL",
            "timestamp": at(100).strftime(fmt),
            "data": {"dataValues": {"amount": 45}},
        }
    )
    markers.append(
        {
            "type": "INSULIN",
            "timestamp": at(100).strftime(fmt),
            "data": {
                "dataValues": {
                    "activationType": "RECOMMENDED",
                    "deliveredFastAmount": "3.5",
                    "programmedFastAmount": "3.5",
                    "bolusType": "FAST",
                    "completed": True,
                }
            },
        }
    )
    markers.append(
        {
            "type": "INSULIN",
            "timestamp": at(150).strftime(fmt),
            "data": {
                "dataValues": {
                    "activationType": "AUTOCORRECTION",
                    "deliveredFastAmount": "0.4",
                    "programmedFastAmount": "0.4",
                    "completed": True,
                }
            },
        }
    )
    markers.append({"type": "AUTO_MODE_STATUS", "timestamp": at(200).strftime(fmt), "data": {"dataValues": {}}})
    markers.append({"type": "CALIBRATION", "timestamp": at(210).strftime(fmt), "data": {"dataValues": {}}})
    markers.append({"type": "UNKNOWN_FUTURE_TYPE", "timestamp": at(211).strftime(fmt), "data": {}})
    now = server_now or end_utc + timedelta(minutes=2)
    last = locals_[-1]
    return {
        "metadata": {"kind": "BLENGP"},
        "patientData": {
            "firstName": "SYNTHETIC-FIRST",
            "lastName": "SYNTHETIC-LAST",
            "conduitSerialNumber": "SYNTHETIC-SERIAL",
            "medicalDeviceInformation": {"deviceSerialNumber": "SYNTHETIC-DEVICE"},
            "clientTimeZoneName": "SYNTHETIC-TZ",
            "currentServerTime": int(now.timestamp() * 1000),
            "lastConduitDateTime": last.strftime(fmt),
            "lastConduitUpdateServerDateTime": int(utcs[-1].timestamp() * 1000),
            "lastMedicalDeviceDataUpdateServerTime": int(utcs[-1].timestamp() * 1000),
            "sgs": sgs,
            "markers": markers,
            "lastSG": sgs[-1],
            "lastSGTrend": "UP",
            "activeInsulin": {"amount": 1.234, "precision": "THOUSANDS"},
            "therapyAlgorithmState": {
                "autoModeShieldState": "AUTO_BASAL",
                "autoModeReadinessState": "NO_ACTION_REQUIRED",
            },
            "sensorState": "NO_ERROR_MESSAGE",
            "sensorDurationHours": 100,
            "sensorDurationMinutes": 30,
            "reservoirRemainingUnits": 120.5,
            "reservoirLevelPercent": 60,
            "pumpBatteryLevelPercent": 75,
            "pumpSuspended": False,
            "pumpCommunicationState": True,
            "conduitBatteryLevel": 80,
            "conduitInRange": True,
            "timeInRange": 71,
            "averageSG": 150,
            "belowHypoLimit": 2,
            "aboveHyperLimit": 27,
        },
    }


@dataclass
class FakeCareLink:
    """In-memory CareLink: rotating refresh tokens, configurable failures."""

    payload_for: Callable[[str], dict[str, Any]]
    access_ttl: float = 10800
    now: Callable[[], float] = lambda: datetime.now(UTC).timestamp()
    valid_refresh: set[str] = field(default_factory=set)
    valid_access: set[str] = field(default_factory=set)
    refresh_status: int | None = None  # force a status on the token endpoint
    data_status: int | None = None
    calls: list[str] = field(default_factory=list)
    issued: int = 0
    patients: list[dict[str, Any]] = field(
        default_factory=lambda: [{"username": SYNTHETIC_PATIENT, "firstName": "SYNTHETIC", "isDeleted": False}]
    )

    def issue(self) -> dict[str, str]:
        self.issued += 1
        access = make_jwt(self.now() + self.access_ttl, marker=str(self.issued))
        refresh = f"synthetic-refresh-{self.issued}-{'x' * 40}"
        self.valid_access.add(access)
        self.valid_refresh.add(refresh)
        return {
            "access_token": access,
            "refresh_token": refresh,
            "client_id": "synthetic-client",
            "scope": "profile openid offline_access",
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.calls.append(f"{request.method} {request.url.path}")
        if url == DISCOVERY_URL:
            return httpx.Response(
                200,
                json={
                    "supportedCountries": [{"CL": {"region": "EU"}}],
                    "CP": [
                        {
                            "region": "EU",
                            "UseSSOConfiguration": "Auth0SSOConfiguration",
                            "Auth0SSOConfiguration": SSO_URL,
                            "baseUrlCareLink": CARELINK_BASE,
                            "baseUrlCumulus": CUMULUS_BASE,
                        }
                    ],
                },
            )
        if url == SSO_URL:
            return httpx.Response(
                200,
                json={
                    "server": {"hostname": "login.example.test", "port": 443, "prefix": ""},
                    "system_endpoints": {"token_endpoint_path": "/oauth/token"},
                },
            )
        if request.url.host == "login.example.test" and request.url.path == "/oauth/token":
            if self.refresh_status is not None:
                return httpx.Response(self.refresh_status, json={"error": "invalid_grant"})
            form = dict(x.split("=", 1) for x in request.content.decode().split("&"))
            old = form.get("refresh_token", "")
            if old not in self.valid_refresh:
                return httpx.Response(400, json={"error": "invalid_grant"})
            self.valid_refresh.discard(old)  # rotation: the old one dies
            return httpx.Response(200, json=self.issue())
        auth = request.headers.get("authorization", "")
        if auth.removeprefix("Bearer ") not in self.valid_access:
            return httpx.Response(401, json={"error": "unauthorized"})
        if url == CARELINK_BASE + "/users/me":
            return httpx.Response(
                200,
                json={
                    "role": "CARE_PARTNER_OUS",
                    "accountSuspended": False,
                    "mfaRequired": False,
                    "firstName": "SYNTHETIC",
                },
            )
        if url == CARELINK_BASE + "/links/patients":
            return httpx.Response(200, json=self.patients)
        if url == CUMULUS_BASE + "/display/message":
            if self.data_status is not None:
                return httpx.Response(self.data_status, json={})
            body = json.loads(request.content)
            return httpx.Response(200, json=self.payload_for(body.get("patientId", "")))
        return httpx.Response(404)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handler))
