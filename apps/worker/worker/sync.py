"""One sync pass (ADR-0002, ADR-0004, ADR-0010, ADR-0016).

Per Care Partner account: take the lease, decrypt the token, refresh it if it
expires within 10 minutes and STORE the rotated token (compare-and-swap)
before anything else, then fetch and store each due patient.
"""

from __future__ import annotations

import time
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from pydantic import ValidationError

from carelink import (
    AuthError,
    CareLinkClient,
    ProtocolError,
    RefreshRefused,
    RegionConfig,
    TokenBundle,
    TransientError,
    access_token_claims,
    access_token_expires_in,
)
from worker import db
from worker.alerts import send_admin_alert
from worker.config import Settings
from worker.crypto import KeyProvider, credential_aad, decrypt, encrypt
from worker.logs import log_event
from worker.normalize import normalize

REFRESH_MARGIN_SECONDS = 600
ALERT_AFTER_FAILURES = 3
CAS_WRITE_ATTEMPTS = 3
LOW_CAPACITY_THRESHOLD = 2  # total free slots in the pool (ADR-0025)


class CasConflict(RuntimeError):
    """Another writer changed the credential: should never happen under the lease."""


def utcnow() -> datetime:
    return datetime.now(UTC)


@dataclass
class SyncDeps:
    settings: Settings
    keys: KeyProvider
    carelink: CareLinkClient
    now: Callable[[], datetime] = utcnow
    send_alert: Callable[[str, str, str, datetime], bool] | None = None

    def alert(self, kind: str, label: str, code: str) -> bool:
        if self.send_alert is not None:
            return self.send_alert(kind, label, code, self.now())
        return send_admin_alert(self.settings, kind, label, code, self.now())


@dataclass
class SyncSummary:
    accounts: int = 0
    links: int = 0
    outcomes: dict[str, int] = field(default_factory=dict)

    def add(self, outcome: str) -> None:
        self.outcomes[outcome] = self.outcomes.get(outcome, 0) + 1


def _role_code(value: object) -> str | None:
    return value if isinstance(value, str) and value.replace("_", "").isalnum() and value.isupper() else None


def run_sync(conn: db.Conn, deps: SyncDeps) -> SyncSummary:
    t0 = time.monotonic()
    due = db.due_links(conn, deps.now())
    by_account: dict[UUID, list[db.DueLink]] = defaultdict(list)
    for link in due:
        by_account[link.account_id].append(link)
    summary = SyncSummary(accounts=len(by_account), links=len(due))
    for account_id, links in by_account.items():
        sync_account(conn, deps, account_id, links, summary)
    log_event(
        "sync_pass",
        accounts=summary.accounts,
        links=summary.links,
        duration_ms=int((time.monotonic() - t0) * 1000),
    )
    return summary


def sync_account(
    conn: db.Conn, deps: SyncDeps, account_id: UUID, links: list[db.DueLink], summary: SyncSummary
) -> None:
    started = deps.now()
    lease = db.acquire_lease(conn, account_id, started, deps.settings.lease_seconds)
    if lease is None:
        db.insert_sync_run(
            conn,
            account_id=account_id,
            user_id=None,
            started_at=started,
            finished_at=deps.now(),
            outcome="skipped_locked",
        )
        summary.add("skipped_locked")
        log_event("sync_account", outcome="skipped_locked")
        return

    account = db.load_account(conn, account_id)
    for link in links:
        db.mark_attempt(conn, link.user_id, started)
    state = AccountRun(conn, deps, account)
    try:
        state.run(links, summary)
    except RefreshRefused as e:
        handle_refresh_refused(
            conn, deps, account, state.credential_id or links[0].credential_id, started, state, e, "sync_account"
        )
        summary.add("refresh_refused")
    except TransientError as e:
        _fail(conn, deps, account, started, "transient_error", "carelink_unreachable", state, summary, e.status_code)
    except CasConflict:
        _fail(conn, deps, account, started, "error", "cas_conflict", state, summary)
    except (ProtocolError, ValidationError):
        _fail(conn, deps, account, started, "data_error", "protocol_error", state, summary)
    except Exception as e:  # noqa: BLE001 — never log str(e): it could contain data
        _fail(conn, deps, account, started, "error", "unexpected_" + type(e).__name__.lower()[:28], state, summary)
    finally:
        db.release_lease(conn, account_id, lease)


class AccountRun:
    def __init__(self, conn: db.Conn, deps: SyncDeps, account: db.Account) -> None:
        self.conn = conn
        self.deps = deps
        self.account = account
        self.credential_id: UUID | None = None
        self.version = 0
        self.refreshed = False
        self.bundle: TokenBundle | None = None

    def _refresh(self, cfg: object) -> None:
        assert self.bundle is not None and self.credential_id is not None
        new = self.deps.carelink.refresh(cfg, self.bundle)  # type: ignore[arg-type]
        secret = encrypt(new.to_json(), self.deps.keys, credential_aad(str(self.credential_id)))
        # The old refresh token is dead now: persist the new one BEFORE continuing.
        for attempt in range(CAS_WRITE_ATTEMPTS):
            try:
                ok = db.cas_store_credential(self.conn, self.credential_id, self.version, secret, self.deps.now())
                break
            except psycopg.OperationalError:
                if attempt == CAS_WRITE_ATTEMPTS - 1:
                    log_event("token_store_failed", account=self.account.label)
                    raise
        if not ok:
            raise CasConflict()
        self.version += 1
        self.bundle = new
        self.refreshed = True
        log_event("token_refreshed", account=self.account.label)

    def open(self) -> RegionConfig:
        """Decrypt the account token and refresh it (stored first, CAS) if it expires soon."""
        cred = db.load_credential(self.conn, self.account.id)
        self.credential_id, self.version = cred.id, cred.version
        self.bundle = TokenBundle.from_json(decrypt(cred.secret, self.deps.keys, credential_aad(str(cred.id))))
        cfg = self.deps.carelink.config(self.account.country)
        if access_token_expires_in(self.bundle) < REFRESH_MARGIN_SECONDS:
            self._refresh(cfg)
        return cfg

    def get_patients(self, cfg: RegionConfig) -> list[dict[str, Any]]:
        """/links/patients, retrying once after a refresh on 401/403."""
        assert self.bundle is not None
        try:
            return self.deps.carelink.get_patients(cfg, self.bundle)
        except AuthError:
            if self.refreshed:
                raise
            self._refresh(cfg)
            return self.deps.carelink.get_patients(cfg, self.bundle)

    def run(self, links: list[db.DueLink], summary: SyncSummary) -> None:
        client = self.deps.carelink
        cfg = self.open()
        assert self.bundle is not None

        role = self.account.role
        if role is None:
            role = _role_code(client.get_user(cfg, self.bundle).get("role"))
            if role is None:
                raise ProtocolError("missing role")
            db.set_account_role(self.conn, self.account.id, role)
        details = access_token_claims(self.bundle.access_token).get("token_details") or {}
        username = details.get("preferred_username") if isinstance(details, dict) else None
        if not isinstance(username, str) or not username:
            raise ProtocolError("missing username claim")

        all_ok = True
        for target in db.link_targets(self.conn, [link.user_id for link in links]):
            started = self.deps.now()
            outcome, code = "ok", None
            readings = events = skipped = 0
            mismatch = False
            try:
                try:
                    payload = client.get_display_message(cfg, self.bundle, username, role, target.patient_username)
                except AuthError:
                    if self.refreshed:
                        raise
                    self._refresh(cfg)
                    payload = client.get_display_message(cfg, self.bundle, username, role, target.patient_username)
                data = normalize(payload, target.user_id, ZoneInfo(target.timezone), started)
                readings, events = db.store_normalized(self.conn, target.user_id, data, started)
                skipped, mismatch = data.skipped, data.clock_offset_mismatch
            except (RefreshRefused, CasConflict):
                raise
            except AuthError as e:
                outcome, code = "auth_error", f"data_auth_{e.status_code}"
            except TransientError:
                outcome, code = "transient_error", "carelink_unreachable"
            except (ProtocolError, ValidationError):
                outcome, code = "data_error", "protocol_error"
            if outcome != "ok":
                all_ok = False
                db.set_sync_status(self.conn, target.user_id, "error")
            db.insert_sync_run(
                self.conn,
                account_id=self.account.id,
                user_id=target.user_id,
                started_at=started,
                finished_at=self.deps.now(),
                outcome=outcome,
                error_code=code,
                token_refreshed=self.refreshed,
                readings=readings,
                events=events,
                skipped=skipped,
                clock_offset_mismatch=mismatch,
            )
            summary.add(outcome)
            log_event(
                "sync_link",
                outcome=outcome,
                error_code=code,
                account=self.account.label,
                readings=readings,
                events=events,
                skipped=skipped,
                clock_offset_mismatch=mismatch,
                token_refreshed=self.refreshed,
            )
        if all_ok:
            db.record_account_success(self.conn, self.account.id)
        else:
            failures = db.record_account_failure(self.conn, self.account.id, "link_error")
            _maybe_alert(self.conn, self.deps, self.account, failures, "link_error")


def handle_refresh_refused(
    conn: db.Conn,
    deps: SyncDeps,
    account: db.Account,
    credential_id: UUID,
    started: datetime,
    state: AccountRun,
    e: RefreshRefused,
    event: str,
) -> None:
    """CareLink refused the refresh token: needs_relogin, one run row, one admin alert (ADR-0010)."""
    db.mark_needs_relogin(conn, account.id, credential_id)
    _account_run_row(conn, deps, account, started, "refresh_refused", f"refresh_refused_{e.status_code}", state)
    log_event(event, outcome="refresh_refused", account=account.label, status_code=e.status_code)
    if deps.alert("needs_relogin", account.label, "refresh_refused"):
        db.mark_alerted(conn, account.id, deps.now())


def _account_run_row(
    conn: db.Conn,
    deps: SyncDeps,
    account: db.Account,
    started: datetime,
    outcome: str,
    code: str,
    state: AccountRun,
) -> None:
    db.insert_sync_run(
        conn,
        account_id=account.id,
        user_id=None,
        started_at=started,
        finished_at=deps.now(),
        outcome=outcome,
        error_code=code,
        token_refreshed=state.refreshed,
    )


def _fail(
    conn: db.Conn,
    deps: SyncDeps,
    account: db.Account,
    started: datetime,
    outcome: str,
    code: str,
    state: AccountRun,
    summary: SyncSummary,
    status_code: int | None = None,
) -> None:
    _account_run_row(conn, deps, account, started, outcome, code, state)
    summary.add(outcome)
    failures = db.record_account_failure(conn, account.id, code)
    log_event(
        "sync_account",
        outcome=outcome,
        error_code=code,
        account=account.label,
        failures=failures,
        status_code=status_code,
    )
    _maybe_alert(conn, deps, account, failures, code)


def _maybe_alert(conn: db.Conn, deps: SyncDeps, account: db.Account, failures: int, code: str) -> None:
    # Exactly once per episode: the counter resets on the first success.
    if failures == ALERT_AFTER_FAILURES and deps.alert("consecutive_failures", account.label, code):
        db.mark_alerted(conn, account.id, deps.now())


# -- ops notices at the end of a pass (ADR-0025) ------------------------------------------------
def notify_once(conn: db.Conn, deps: SyncDeps, kind: str, label: str, code: str) -> bool:
    """Send an admin notice at most once per kind every 24 h. Label and code never carry usernames."""
    claimed_at = deps.now()
    if not db.should_alert(conn, kind, claimed_at):
        return False
    if deps.alert(kind, label, code):
        return True
    db.release_alert(conn, kind, claimed_at)  # failed: try again on the next pass
    return False


def send_ops_notices(conn: db.Conn, deps: SyncDeps) -> None:
    """Onboarding requests waiting for the admin, requests without a slot, and a pool running out of slots.

    First, no_capacity requests move to queued if an active account has room
    (only when there are any: one count query otherwise).
    """
    assigned = 0
    waiting = db.waiting_count(conn)
    if waiting > 0:
        assigned = db.assign_waiting(conn)
        waiting = db.waiting_count(conn) if assigned else waiting
    queued = db.queued_by_account(conn)
    total = sum(n for _, n in queued)
    if total > 0:
        notify_once(conn, deps, "onboarding_queued", ", ".join(label for label, _ in queued), str(total))
    if waiting > 0:
        notify_once(conn, deps, "onboarding_waiting", "pool", str(waiting))
    free = db.pool_free_slots(conn)
    if free < LOW_CAPACITY_THRESHOLD:
        notify_once(conn, deps, "low_capacity", "pool", str(free))
    log_event("ops_notices", queued=total, assigned=assigned, waiting=waiting, free_slots=free)
