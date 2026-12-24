import base64
import io
import json
import os
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient

from worker import alerts, db, hmac_auth, logs
from worker import app as app_module
from worker.sync import SyncSummary


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("DATABASE_URL", "postgresql://invalid.example.test/none")
    monkeypatch.setenv("SYNC_HMAC_SECRET", "sync-synthetic")
    monkeypatch.setenv("ADMIN_HMAC_SECRET", "admin-synthetic")
    monkeypatch.setenv("KEK_V1", base64.b64encode(os.urandom(32)).decode())
    monkeypatch.setenv("KEK_CURRENT_VERSION", "1")
    app_module.settings.cache_clear()
    return TestClient(app_module.app)


def test_health(client: TestClient) -> None:
    assert client.get("/health").json() == {"ok": True}


def test_no_docs_exposed(client: TestClient) -> None:
    for path in ("/docs", "/openapi.json", "/redoc"):
        assert client.get(path).status_code == 404


@pytest.mark.parametrize("path", ["/sync", "/admin/link", "/admin/pending", "/admin/mark-sent", "/health/carelink"])
def test_unsigned_requests_are_rejected(client: TestClient, path: str) -> None:
    assert client.post(path, content=b"{}").status_code == 401
    bad = hmac_auth.sign(b"{}", b"wrong-secret")
    assert client.post(path, content=b"{}", headers={"x-signature": bad}).status_code == 401


@pytest.mark.parametrize("path", ["/admin/link", "/admin/pending", "/admin/mark-sent"])
def test_sync_secret_cannot_call_admin(client: TestClient, path: str) -> None:
    sig = hmac_auth.sign(b"{}", b"sync-synthetic")
    assert client.post(path, content=b"{}", headers={"x-signature": sig}).status_code == 401


def test_mark_sent_rejects_invalid_body(client: TestClient) -> None:
    body = json.dumps({"account_label": "cp-01", "usernames": ["someone@example.test"]}).encode()
    sig = hmac_auth.sign(body, b"admin-synthetic")
    resp = client.post("/admin/mark-sent", content=body, headers={"x-signature": sig})
    assert resp.status_code == 422
    assert b"someone" not in resp.content


@contextmanager
def _fake_connect(_: str) -> Iterator[object]:
    yield object()


def test_discovery_failure_keeps_sync_result(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    def failing(*_: Any) -> Any:
        raise RuntimeError("synthetic")

    monkeypatch.setattr(db, "connect", _fake_connect)
    monkeypatch.setattr(app_module, "run_sync", lambda *_: SyncSummary(accounts=1, links=2, outcomes={"ok": 2}))
    monkeypatch.setattr(app_module, "run_discovery", failing)
    monkeypatch.setattr(app_module, "send_ops_notices", failing)
    out = io.StringIO()
    logs.set_stream(out)
    try:
        body = b'{"reason":"cron"}'
        resp = client.post("/sync", content=body, headers={"x-signature": hmac_auth.sign(body, b"sync-synthetic")})
    finally:
        logs.set_stream(sys.stdout)
    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True and data["links"] == 2 and data["discovery"] is None
    events = [json.loads(line) for line in out.getvalue().splitlines()]
    codes = {(e["event"], e.get("error_code")) for e in events}
    assert ("discovery_failed", "unexpected_runtimeerror") in codes
    assert ("ops_notices_failed", "unexpected_runtimeerror") in codes


def test_alert_texts_have_only_label_and_code_placeholders() -> None:
    now = datetime(2026, 12, 17, tzinfo=UTC)
    for kind in alerts.MESSAGES:
        subject, text = alerts.render_alert(kind, "cp-02", "3", now)
        assert "{" not in subject + text
    for kind in ("onboarding_queued", "onboarding_waiting", "low_capacity", "unmatched_patients"):
        assert kind in alerts.MESSAGES
    assert (
        "3 solicitudes de onboarding en cola en cp-02" in alerts.render_alert("onboarding_queued", "cp-02", "3", now)[1]
    )
    assert "Quedan 3 cupos libres en el pool" in alerts.render_alert("low_capacity", "pool", "3", now)[1]


def test_admin_rejects_invalid_body_without_echoing_it(client: TestClient) -> None:
    body = b'{"token": {"refresh_token": "synthetic-should-not-echo"}}'
    sig = hmac_auth.sign(body, b"admin-synthetic")
    resp = client.post("/admin/link", content=body, headers={"x-signature": sig})
    assert resp.status_code == 422
    assert b"synthetic-should-not-echo" not in resp.content
