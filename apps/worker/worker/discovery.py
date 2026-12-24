"""Onboarding discovery (ADR-0025).

For each pool account with a request_sent onboarding (at most every 10 min):
take the account lease, refresh the token if needed (same CAS path as sync),
read /links/patients and link every user whose patient approved the follow
request. Then expire requests nobody approved within 14 days.

Only get_patients and linking: the first data sync of a new link happens on
the normal due_links path. Usernames are compared normalized and never logged.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from uuid import UUID

from pydantic import ValidationError

from carelink import ProtocolError, RefreshRefused, TransientError
from worker import db
from worker.logs import log_event
from worker.sync import AccountRun, CasConflict, SyncDeps, handle_refresh_refused, notify_once

NEW_LINK_TIMEZONE = "America/Santiago"


@dataclass(frozen=True)
class DiscoverySummary:
    accounts: int = 0
    matched: int = 0
    expired: int = 0
    unmatched: int = 0


@dataclass
class _AccountResult:
    matched: int = 0
    unmatched: int = 0


def run_discovery(conn: db.Conn, deps: SyncDeps) -> DiscoverySummary:
    t0 = time.monotonic()
    accounts = db.discovery_due_accounts(conn, deps.now())
    matched = unmatched = 0
    for account_id in accounts:
        result = discover_account(conn, deps, account_id)
        matched += result.matched
        unmatched += result.unmatched
    # After matching: a late approval found in this pass still wins.
    expired = db.expire_onboardings(conn, deps.now())
    log_event(
        "discovery_pass",
        accounts=len(accounts),
        matched=matched,
        unmatched=unmatched,
        expired=expired,
        duration_ms=int((time.monotonic() - t0) * 1000),
    )
    if unmatched > 0:
        # Count only: who they are stays in CareLink (ADR-0025).
        notify_once(conn, deps, "unmatched_patients", "pool", str(unmatched))
    return DiscoverySummary(accounts=len(accounts), matched=matched, expired=expired, unmatched=unmatched)


def discover_account(conn: db.Conn, deps: SyncDeps, account_id: UUID) -> _AccountResult:
    result = _AccountResult()
    started = deps.now()
    lease = db.acquire_lease(conn, account_id, started, deps.settings.lease_seconds)
    if lease is None:
        log_event("discovery_account", outcome="skipped_locked")
        return result

    account: db.Account | None = None
    state: AccountRun | None = None
    outcome, code = "ok", None
    try:
        # Throttle every attempt, successful or not (10 min per account).
        db.touch_discovery(conn, account_id, started)
        account = db.load_account(conn, account_id)
        state = AccountRun(conn, deps, account)
        cfg = state.open()
        patients = state.get_patients(cfg)
        assert state.credential_id is not None
        _match(conn, state.credential_id, account_id, patients, result)
    except RefreshRefused as e:
        # refresh only happens after the account and credential loaded
        assert account is not None and state is not None and state.credential_id is not None
        handle_refresh_refused(conn, deps, account, state.credential_id, started, state, e, "discovery_account")
        return result
    except TransientError:
        outcome, code = "transient_error", "carelink_unreachable"
    except CasConflict:
        outcome, code = "error", "cas_conflict"
    except (ProtocolError, ValidationError):
        outcome, code = "data_error", "protocol_error"
    except Exception as e:  # noqa: BLE001 — never log str(e): it could contain data
        outcome, code = "error", "unexpected_" + type(e).__name__.lower()[:28]
    finally:
        db.release_lease(conn, account_id, lease)
    log_event(
        "discovery_account",
        outcome=outcome,
        error_code=code,
        account=account.label if account is not None else None,
        matched=result.matched,
        unmatched=result.unmatched,
        token_refreshed=state.refreshed if state is not None else False,
    )
    return result


def _match(
    conn: db.Conn,
    credential_id: UUID,
    account_id: UUID,
    patients: list[dict[str, object]],
    result: _AccountResult,
) -> None:
    pending = {p.username_norm: p for p in db.request_sent_for_account(conn, account_id)}
    linked = db.linked_usernames(conn, credential_id)
    for patient in patients:
        if patient.get("isDeleted"):
            continue
        username = patient.get("username")
        if not isinstance(username, str) or not username.strip():
            continue
        norm = username.strip().lower()
        request = pending.pop(norm, None)
        if request is not None:
            if db.complete_onboarding(conn, request.user_id, credential_id, username.strip(), NEW_LINK_TIMEZONE):
                result.matched += 1
        elif norm not in linked:
            result.unmatched += 1
