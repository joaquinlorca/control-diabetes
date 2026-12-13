"""POST /admin/link: store a freshly obtained Care Partner token and link it to a user.

The token arrives over HTTPS, signed with ADMIN_HMAC_SECRET, and is encrypted
here, so the KEK never leaves the Vercel project "worker" (ADR-0002, ADR-0010).
"""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator

from carelink import TokenBundle, access_token_expires_in
from worker import db
from worker.crypto import credential_aad, encrypt
from worker.logs import log_event
from worker.sync import REFRESH_MARGIN_SECONDS, SyncDeps, _role_code


class LinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_label: str = Field(pattern=r"^[a-z0-9-]{2,32}$")
    country: str = Field(default="CL", pattern=r"^[A-Z]{2}$")
    user_id: UUID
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


class LinkError(Exception):
    def __init__(self, code: str, http_status: int) -> None:
        super().__init__(code)
        self.code = code
        self.http_status = http_status


def link_account(conn: db.Conn, deps: SyncDeps, req: LinkRequest) -> dict[str, Any]:
    if not db.profile_exists(conn, req.user_id):
        raise LinkError("user_not_found", 404)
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
    if req.patient_index >= len(patients):
        raise LinkError("patient_not_found", 404)
    patient_username = patients[req.patient_index].get("username")
    if not isinstance(patient_username, str) or not patient_username:
        raise LinkError("patient_not_found", 404)

    now = deps.now()
    with conn.transaction():
        account_id = db.upsert_account(conn, req.account_label, req.country, role)
        existing = db.existing_credential_id(conn, account_id)
        credential_id = existing or uuid.uuid4()
        secret = encrypt(bundle.to_json(), deps.keys, credential_aad(str(credential_id)))
        db.store_new_credential(conn, credential_id, account_id, secret, now, exists=existing is not None)
        db.upsert_link(conn, req.user_id, credential_id, patient_username, req.timezone)
    log_event("account_linked", account=req.account_label, patients_found=len(patients), kek_version=secret.kek_version)
    return {"ok": True, "patients_found": len(patients), "role_known": role is not None}
