"""FastAPI entrypoint for the Vercel project "worker" (tool.vercel.entrypoint)."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from carelink import CareLinkClient, CareLinkError, RefreshRefused, TransientError
from worker import db, hmac_auth
from worker.admin import LinkError, LinkRequest, link_account
from worker.config import Settings
from worker.crypto import StaticKeyProvider
from worker.logs import log_event, quiet_third_party_loggers
from worker.sync import SyncDeps, run_sync

quiet_third_party_loggers()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@lru_cache(maxsize=1)
def settings() -> Settings:
    return Settings.from_env()


@lru_cache(maxsize=1)
def http_client() -> httpx.Client:
    return httpx.Client(follow_redirects=False)


def deps() -> SyncDeps:
    s = settings()
    return SyncDeps(
        settings=s, keys=StaticKeyProvider.from_env(), carelink=CareLinkClient(http_client(), s.discovery_url)
    )


def _unauthorized() -> JSONResponse:
    return JSONResponse({"ok": False, "error": "unauthorized"}, status_code=401)


@app.get("/health")
def health() -> dict[str, bool]:
    return {"ok": True}


@app.post("/sync")
async def sync(request: Request) -> JSONResponse:
    body = await request.body()
    if not hmac_auth.verify(request.headers.get("x-signature"), body, settings().sync_hmac_secret):
        log_event("sync_rejected", reason="bad_signature")
        return _unauthorized()

    def work() -> dict[str, Any]:
        d = deps()
        with db.connect(d.settings.database_url) as conn:
            summary = run_sync(conn, d)
        return {"ok": True, "accounts": summary.accounts, "links": summary.links, "outcomes": summary.outcomes}

    return JSONResponse(await run_in_threadpool(work))


@app.post("/admin/link")
async def admin_link(request: Request) -> JSONResponse:
    body = await request.body()
    if not hmac_auth.verify(request.headers.get("x-signature"), body, settings().admin_hmac_secret):
        log_event("admin_rejected", reason="bad_signature")
        return _unauthorized()
    try:
        req = LinkRequest.model_validate_json(body)
    except ValidationError:
        return JSONResponse({"ok": False, "error": "invalid_request"}, status_code=422)

    def work() -> JSONResponse:
        d = deps()
        try:
            with db.connect(d.settings.database_url) as conn:
                return JSONResponse(link_account(conn, d, req))
        except LinkError as e:
            log_event("account_link_failed", error_code=e.code)
            return JSONResponse({"ok": False, "error": e.code}, status_code=e.http_status)
        except RefreshRefused:
            return JSONResponse({"ok": False, "error": "refresh_refused"}, status_code=409)
        except TransientError:
            return JSONResponse({"ok": False, "error": "carelink_unreachable"}, status_code=502)
        except CareLinkError:
            log_event("account_link_failed", error_code="carelink_error")
            return JSONResponse({"ok": False, "error": "carelink_error"}, status_code=502)

    return await run_in_threadpool(work)


@app.post("/health/carelink")
async def health_carelink(request: Request) -> JSONResponse:
    """Can this region reach CareLink? No credentials involved (spike 0000 pending item)."""
    body = await request.body()
    if not hmac_auth.verify(request.headers.get("x-signature"), body, settings().admin_hmac_secret):
        return _unauthorized()

    def work() -> dict[str, Any]:
        client = CareLinkClient(http_client(), settings().discovery_url)
        out: dict[str, Any] = {}
        try:
            cfg = client.config("CL")
            out["discovery"] = "ok"
            resp = http_client().get(cfg.base_url_carelink + "/users/me", timeout=15)
            out["users_me_without_token"] = resp.status_code
            out["users_me_is_json"] = resp.headers.get("content-type", "").startswith("application/json")
        except CareLinkError as e:
            out["discovery"] = type(e).__name__
        log_event(
            "carelink_health",
            check=str(out.get("discovery", "")).lower()[:40],
            status_code=out.get("users_me_without_token"),
        )
        return out

    return JSONResponse(await run_in_threadpool(work))
