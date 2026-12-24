"""Admin endpoints of the worker (all signed with ADMIN_HMAC_SECRET).

POST /admin/link: store a freshly obtained Care Partner token and, with a
user_id, link it to that user; without one (--relogin-only) only the account's
credential is replaced and the account reactivated. The token arrives over
HTTPS and is encrypted here, so the KEK never leaves the Vercel project
"worker" (ADR-0002, ADR-0010).

POST /admin/pending and /admin/mark-sent: the admin's onboarding batch
(ADR-0025). /admin/pending is the ONLY place a patient username leaves the
database, and only towards the admin's terminal. Never log it.
"""

from __future__ import annotations

import re
import uuid
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from carelink import TokenBundle, access_token_expires_in
from worker import db
from worker.crypto import credential_aad, encrypt
from worker.logs import log_event
from worker.sync import REFRESH_MARGIN_SECONDS, SyncDeps, _role_code, utcnow


class LinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_label: str = Field(pattern=r"^[a-z0-9-]{2,32}$")
    country: str = Field(default="CL", pattern=r"^[A-Z]{2}$")
    user_id: UUID | None = None
    # Without user_id the label must already exist, unless the admin registers a new
    # pool account on purpose (new_account + display_name): a typo never creates one.
    new_account: bool = False
    display_name: str | None = Field(default=None, pattern=r"^[A-Za-z0-9 ]{1,64}$")
    timezone: str = "America/Santiago"
    patient_index: int = Field(default=0, ge=0, le=4)
    token: dict[str, Any] = Field(repr=False)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("unknown timezone") from None
        return value

    @model_validator(mode="after")
    def _new_account(self) -> LinkRequest:
        if self.new_account and (self.display_name is None or self.user_id is not None):
            raise ValueError("new_account needs display_name and no user_id")
        return self


class LinkError(Exception):
    def __init__(self, code: str, http_status: int) -> None:
        super().__init__(code)
        self.code = code
        self.http_status = http_status


USERNAME_RE = re.compile(r"^[a-z0-9._-]{3,64}$")


class MarkSentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_label: str = Field(pattern=r"^[a-z0-9-]{2,32}$")
    usernames: list[str] = Field(min_length=1, max_length=5, repr=False)

    @field_validator("usernames")
    @classmethod
    def _norm(cls, value: list[str]) -> list[str]:
        # Same normalization as the database: lower(btrim(x)). Never echo the value back.
        out = [u.strip().lower() for u in value]
        if any(not USERNAME_RE.match(u) for u in out):
            raise ValueError("invalid username")
        return sorted(set(out))


def link_account(conn: db.Conn, deps: SyncDeps, req: LinkRequest) -> dict[str, Any]:
    if req.user_id is not None and not db.profile_exists(conn, req.user_id):
        raise LinkError("user_not_found", 404)
    if req.user_id is None:
        exists = db.account_id_by_label(conn, req.account_label) is not None
        if req.new_account and exists:
            raise LinkError("account_exists", 409)
        if not req.new_account and not exists:
            raise LinkError("account_not_found", 404)
    bundle = TokenBundle.from_mapping(req.token)
    client = deps.carelink
    cfg = client.config(req.country)
    if access_token_expires_in(bundle) < REFRESH_MARGIN_SECONDS:
        bundle = client.refresh(cfg, bundle)
    user = client.get_user(cfg, bundle)
    role = _role_code(user.get("role"))
    if user.get("accountSuspended") is True or user.get("mfaRequired") is True:
        raise LinkError("account_not_usable", 409)
    patients = [p for p in client.get_patients(cfg, bundle) if not p.get("isDeleted")]
    patient_username: str | None = None
    if req.user_id is not None:
        if req.patient_index >= len(patients):
            raise LinkError("patient_not_found", 404)
        candidate = patients[req.patient_index].get("username")
        if not isinstance(candidate, str) or not candidate:
            raise LinkError("patient_not_found", 404)
        patient_username = candidate

    now = deps.now()
    with conn.transaction():
        account_id = db.upsert_account(conn, req.account_label, req.country, role, req.display_name)
        existing = db.existing_credential_id(conn, account_id)
        credential_id = existing or uuid.uuid4()
        secret = encrypt(bundle.to_json(), deps.keys, credential_aad(str(credential_id)))
        db.store_new_credential(conn, credential_id, account_id, secret, now, exists=existing is not None)
        if req.user_id is not None and patient_username is not None:
            db.upsert_link(conn, req.user_id, credential_id, patient_username, req.timezone)
        else:
            # --relogin-only: no link is created or changed.
            db.reactivate_link_states(conn, credential_id)
    log_event(
        "account_linked" if req.user_id is not None else "account_relogged",
        account=req.account_label,
        patients_found=len(patients),
        kek_version=secret.kek_version,
    )
    return {"ok": True, "patients_found": len(patients), "role_known": role is not None}


def pending(conn: db.Conn) -> dict[str, Any]:
    """Reassign no_capacity requests, then list what the admin has to send, per account."""
    assigned = db.assign_waiting(conn)
    accounts: list[dict[str, Any]] = []
    queued_total = 0
    for a in db.pool_accounts(conn):
        queued = db.queued_usernames(conn, a.id)
        queued_total += len(queued)
        accounts.append(
            {
                "label": a.label,
                "display_name": a.display_name,
                "status": a.status,
                "free_slots": max(a.free_slots, 0),
                "queued": queued,
            }
        )
    waiting = db.waiting_count(conn)
    log_event("admin_pending", accounts=len(accounts), assigned=assigned, queued=queued_total, waiting=waiting)
    return {"ok": True, "accounts": accounts, "waiting": waiting}


def mark_sent(conn: db.Conn, req: MarkSentRequest) -> dict[str, Any]:
    account_id = db.account_id_by_label(conn, req.account_label)
    if account_id is None:
        raise LinkError("account_not_found", 404)
    marked, already_sent = db.mark_requests_sent(conn, account_id, req.usernames, utcnow())
    missing = len(req.usernames) - marked - already_sent
    log_event("admin_mark_sent", account=req.account_label, marked=marked, already_sent=already_sent, missing=missing)
    return {"ok": True, "marked": marked, "already_sent": already_sent, "missing": missing}
