import base64
import os

import pytest
from fastapi.testclient import TestClient

from worker import app as app_module
from worker import hmac_auth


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


@pytest.mark.parametrize("path", ["/sync", "/admin/link", "/health/carelink"])
def test_unsigned_requests_are_rejected(client: TestClient, path: str) -> None:
    assert client.post(path, content=b"{}").status_code == 401
    bad = hmac_auth.sign(b"{}", b"wrong-secret")
    assert client.post(path, content=b"{}", headers={"x-signature": bad}).status_code == 401


def test_sync_secret_cannot_call_admin(client: TestClient) -> None:
    sig = hmac_auth.sign(b"{}", b"sync-synthetic")
    assert client.post("/admin/link", content=b"{}", headers={"x-signature": sig}).status_code == 401


def test_admin_rejects_invalid_body_without_echoing_it(client: TestClient) -> None:
    body = b'{"token": {"refresh_token": "synthetic-should-not-echo"}}'
    sig = hmac_auth.sign(body, b"admin-synthetic")
    resp = client.post("/admin/link", content=body, headers={"x-signature": sig})
    assert resp.status_code == 422
    assert b"synthetic-should-not-echo" not in resp.content
