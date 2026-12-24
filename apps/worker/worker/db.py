"""Postgres access as role carelink_worker through Supavisor (ADR-0016).

All SQL lives here. psycopg runs with prepare_threshold=None because the
transaction pooler does not support prepared statements.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from worker.crypto import EncryptedSecret
from worker.models import Row
from worker.normalize import Normalized


@contextmanager
def connect(database_url: str) -> Iterator[psycopg.Connection[dict[str, Any]]]:
    conn = psycopg.connect(
        database_url,
        autocommit=True,
        prepare_threshold=None,
        row_factory=dict_row,
        connect_timeout=10,
        application_name="carelink-worker",
    )
    try:
        yield conn
    finally:
        conn.close()


Conn = psycopg.Connection[dict[str, Any]]


@dataclass(frozen=True)
class DueLink:
    user_id: UUID
    credential_id: UUID
    account_id: UUID


@dataclass(frozen=True)
class Account:
    id: UUID
    label: str
    country: str
    role: str | None
    consecutive_failures: int
    last_alerted_at: datetime | None


@dataclass(frozen=True)
class Credential:
    id: UUID
    version: int
    secret: EncryptedSecret


@dataclass(frozen=True)
class PendingRequest:
    user_id: UUID
    username_norm: str
    sent_at: datetime


@dataclass(frozen=True)
class LinkTarget:
    user_id: UUID
    patient_username: str
    timezone: str


# -- scheduling & lease ---------------------------------------------------------------
def due_links(conn: Conn, now: datetime) -> list[DueLink]:
    rows = conn.execute(
        "select user_id, credential_id, carepartner_account_id from private.due_links(%s)", (now,)
    ).fetchall()
    return [DueLink(r["user_id"], r["credential_id"], r["carepartner_account_id"]) for r in rows]


def acquire_lease(conn: Conn, account_id: UUID, now: datetime, seconds: int) -> UUID | None:
    token = uuid.uuid4()
    row = conn.execute(
        """
        update private.carepartner_accounts
           set locked_until = %(now)s + make_interval(secs => %(secs)s), lock_token = %(token)s
         where id = %(id)s and status = 'active'
           and (locked_until is null or locked_until < %(now)s)
        returning id
        """,
        {"now": now, "secs": seconds, "token": token, "id": account_id},
    ).fetchone()
    return token if row else None


def release_lease(conn: Conn, account_id: UUID, token: UUID) -> None:
    conn.execute(
        """update private.carepartner_accounts set locked_until = null, lock_token = null
            where id = %s and lock_token = %s""",
        (account_id, token),
    )


# -- accounts & credentials -------------------------------------------------------------
def load_account(conn: Conn, account_id: UUID) -> Account:
    r = conn.execute(
        """select id, label, country, role, consecutive_failures, last_alerted_at
             from private.carepartner_accounts where id = %s""",
        (account_id,),
    ).fetchone()
    if r is None:
        raise LookupError("account not found")
    return Account(r["id"], r["label"], r["country"], r["role"], r["consecutive_failures"], r["last_alerted_at"])


def load_credential(conn: Conn, account_id: UUID) -> Credential:
    r = conn.execute(
        """select id, version, ciphertext, nonce, wrapped_dek, kek_version
             from private.source_credentials
            where carepartner_account_id = %s and status = 'active'""",
        (account_id,),
    ).fetchone()
    if r is None:
        raise LookupError("active credential not found")
    return Credential(
        r["id"],
        r["version"],
        EncryptedSecret(bytes(r["ciphertext"]), bytes(r["nonce"]), bytes(r["wrapped_dek"]), r["kek_version"]),
    )


def cas_store_credential(
    conn: Conn, credential_id: UUID, expected_version: int, secret: EncryptedSecret, now: datetime
) -> bool:
    """Compare-and-swap on version (ADR-0010). False if someone else wrote first."""
    row = conn.execute(
        """
        update private.source_credentials
           set ciphertext = %(ct)s, nonce = %(nonce)s, wrapped_dek = %(wd)s, kek_version = %(kv)s,
               version = version + 1, refreshed_at = %(now)s
         where id = %(id)s and version = %(v)s
        returning version
        """,
        {
            "ct": secret.ciphertext,
            "nonce": secret.nonce,
            "wd": secret.wrapped_dek,
            "kv": secret.kek_version,
            "now": now,
            "id": credential_id,
            "v": expected_version,
        },
    ).fetchone()
    return row is not None


def set_account_role(conn: Conn, account_id: UUID, role: str) -> None:
    conn.execute("update private.carepartner_accounts set role = %s where id = %s", (role, account_id))


def link_targets(conn: Conn, user_ids: Sequence[UUID]) -> list[LinkTarget]:
    rows = conn.execute(
        """select l.user_id, l.patient_username, p.timezone
             from private.user_source_links l join public.profiles p on p.user_id = l.user_id
            where l.user_id = any(%s) and l.status = 'active'""",
        (list(user_ids),),
    ).fetchall()
    return [LinkTarget(r["user_id"], r["patient_username"], r["timezone"]) for r in rows]


def record_account_success(conn: Conn, account_id: UUID) -> None:
    conn.execute(
        """update private.carepartner_accounts
              set consecutive_failures = 0, last_error_code = null, last_alerted_at = null
            where id = %s""",
        (account_id,),
    )


def record_account_failure(conn: Conn, account_id: UUID, error_code: str) -> int:
    row = conn.execute(
        """update private.carepartner_accounts
              set consecutive_failures = consecutive_failures + 1, last_error_code = %s
            where id = %s returning consecutive_failures""",
        (error_code, account_id),
    ).fetchone()
    return int(row["consecutive_failures"]) if row else 0


def mark_alerted(conn: Conn, account_id: UUID, now: datetime) -> None:
    conn.execute("update private.carepartner_accounts set last_alerted_at = %s where id = %s", (now, account_id))


def mark_needs_relogin(conn: Conn, account_id: UUID, credential_id: UUID) -> None:
    """CareLink refused the refresh token: stop all automatic retries (ADR-0010)."""
    with conn.transaction():
        conn.execute(
            """update private.carepartner_accounts
                  set status = 'needs_relogin', last_error_code = 'refresh_refused' where id = %s""",
            (account_id,),
        )
        conn.execute("update private.source_credentials set status = 'needs_relogin' where id = %s", (credential_id,))
        conn.execute(
            """update public.sync_state s set status = 'needs_relogin'
                 from private.user_source_links l
                where l.user_id = s.user_id and l.credential_id = %s""",
            (credential_id,),
        )


# -- per-user sync state ------------------------------------------------------------------
def mark_attempt(conn: Conn, user_id: UUID, now: datetime) -> None:
    conn.execute("update public.sync_state set last_attempt_at = %s where user_id = %s", (now, user_id))


def set_sync_status(conn: Conn, user_id: UUID, status: str) -> None:
    conn.execute("update public.sync_state set status = %s where user_id = %s", (status, user_id))


def _upsert(conn: Conn, rows: Sequence[Row]) -> int:
    if not rows:
        return 0
    model = type(rows[0])
    cols = list(model.model_fields)
    schema, table = model.table.split(".")
    tbl = sql.Identifier(schema, table)
    updates = [c for c in cols if c not in model.conflict]
    set_updates = sql.SQL(", ").join(sql.SQL("{c} = excluded.{c}").format(c=sql.Identifier(c)) for c in updates)
    upsert = sql.SQL("insert into {tbl} ({cols}) {source} on conflict ({conflict}) do {action}").format(
        tbl=tbl,
        cols=sql.SQL(", ").join(map(sql.Identifier, cols)),
        source=(
            sql.SQL("select {vals} where not exists (select 1 from near)")
            if model.ts_tolerance_s
            else sql.SQL("values ({vals})")
        ).format(vals=sql.SQL(", ").join(sql.Placeholder(c) for c in cols)),
        conflict=sql.SQL(", ").join(map(sql.Identifier, model.conflict)),
        action=sql.SQL("update set ") + set_updates if updates else sql.SQL("nothing"),
    )
    query = upsert
    if model.ts_tolerance_s:
        # Same event already stored with a slightly different ts: refresh its
        # values and keep its ts; only insert when there is none.
        keys = [c for c in model.conflict if c != "ts"]
        match = sql.SQL(" and ").join(
            [sql.SQL("{c} = {p}").format(c=sql.Identifier(c), p=sql.Placeholder(c)) for c in keys]
            + [
                sql.SQL(
                    "ts between {ts} - make_interval(secs => {tol}) and {ts} + make_interval(secs => {tol})"
                ).format(ts=sql.Placeholder("ts"), tol=sql.Literal(model.ts_tolerance_s))
            ]
        )
        set_values = sql.SQL(", ").join(
            sql.SQL("{c} = {p}").format(c=sql.Identifier(c), p=sql.Placeholder(c)) for c in updates
        )
        near = (
            sql.SQL("update {tbl} set {set} where {match} returning 1").format(tbl=tbl, set=set_values, match=match)
            if updates
            else sql.SQL("select 1 from {tbl} where {match}").format(tbl=tbl, match=match)
        )
        query = sql.SQL("with near as ({near}) {upsert}").format(near=near, upsert=upsert)
    with conn.cursor() as cur:
        cur.executemany(query, [{c: getattr(r, c) for c in cols} for r in rows])
    return len(rows)


def store_normalized(conn: Conn, user_id: UUID, data: Normalized, now: datetime) -> tuple[int, int]:
    """Idempotent: re-running with the same payload changes nothing."""
    with conn.transaction():
        readings = _upsert(conn, data.glucose)
        events = _upsert(conn, data.insulin) + _upsert(conn, data.meals) + _upsert(conn, data.device_events)
        if data.snapshot is not None:
            _upsert(conn, [data.snapshot])
        if data.metrics is not None:
            _upsert(conn, [data.metrics])
        conn.execute(
            "update public.sync_state set status = 'ok', last_synced_at = %s where user_id = %s",
            (now, user_id),
        )
    return readings, events


def insert_sync_run(
    conn: Conn,
    *,
    account_id: UUID | None,
    user_id: UUID | None,
    started_at: datetime,
    finished_at: datetime,
    outcome: str,
    error_code: str | None = None,
    token_refreshed: bool = False,
    readings: int = 0,
    events: int = 0,
    skipped: int = 0,
    clock_offset_mismatch: bool = False,
) -> None:
    conn.execute(
        """
        insert into private.sync_runs (carepartner_account_id, user_id, started_at, finished_at, outcome,
          error_code, token_refreshed, readings_upserted, events_upserted, skipped_count,
          clock_offset_mismatch, duration_ms)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            account_id,
            user_id,
            started_at,
            finished_at,
            outcome,
            error_code,
            token_refreshed,
            readings,
            events,
            skipped,
            clock_offset_mismatch,
            int((finished_at - started_at).total_seconds() * 1000),
        ),
    )


# -- admin: link a Care Partner account to a user ----------------------------------------------
def profile_exists(conn: Conn, user_id: UUID) -> bool:
    return conn.execute("select 1 from public.profiles where user_id = %s", (user_id,)).fetchone() is not None


def upsert_account(conn: Conn, label: str, country: str, role: str | None, display_name: str | None = None) -> UUID:
    row = conn.execute(
        """
        insert into private.carepartner_accounts (label, country, role, display_name)
        values (%(label)s, %(country)s, %(role)s, coalesce(%(display)s, 'Glico'))
        on conflict (label) do update
           set country = excluded.country, role = coalesce(excluded.role, private.carepartner_accounts.role),
               display_name = coalesce(%(display)s, private.carepartner_accounts.display_name),
               status = 'active', consecutive_failures = 0, last_error_code = null, last_alerted_at = null
        returning id
        """,
        {"label": label, "country": country, "role": role, "display": display_name},
    ).fetchone()
    assert row is not None
    return UUID(str(row["id"]))


def existing_credential_id(conn: Conn, account_id: UUID) -> UUID | None:
    row = conn.execute(
        "select id from private.source_credentials where carepartner_account_id = %s", (account_id,)
    ).fetchone()
    return UUID(str(row["id"])) if row else None


def store_new_credential(
    conn: Conn, credential_id: UUID, account_id: UUID, secret: EncryptedSecret, now: datetime, exists: bool
) -> None:
    params = {
        "id": credential_id,
        "acc": account_id,
        "ct": secret.ciphertext,
        "nonce": secret.nonce,
        "wd": secret.wrapped_dek,
        "kv": secret.kek_version,
        "now": now,
    }
    if exists:
        conn.execute(
            """update private.source_credentials
                  set ciphertext = %(ct)s, nonce = %(nonce)s, wrapped_dek = %(wd)s, kek_version = %(kv)s,
                      version = version + 1, status = 'active', refreshed_at = %(now)s
                where id = %(id)s""",
            params,
        )
    else:
        conn.execute(
            """insert into private.source_credentials
                 (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version, refreshed_at)
               values (%(id)s, 'carepartner_pool', %(acc)s, %(ct)s, %(nonce)s, %(wd)s, %(kv)s, %(now)s)""",
            params,
        )


def upsert_link(conn: Conn, user_id: UUID, credential_id: UUID, patient_username: str, timezone: str) -> None:
    conn.execute(
        """insert into private.user_source_links (user_id, credential_id, patient_username)
           values (%s, %s, %s)
           on conflict (user_id) do update
              set credential_id = excluded.credential_id, patient_username = excluded.patient_username,
                  status = 'active'""",
        (user_id, credential_id, patient_username),
    )
    conn.execute("update public.profiles set timezone = %s where user_id = %s", (timezone, user_id))
    conn.execute(
        "update public.sync_state set status = 'pending', last_attempt_at = null where user_id = %s", (user_id,)
    )


# -- onboarding discovery (ADR-0025) -----------------------------------------------------------
def discovery_due_accounts(conn: Conn, now: datetime) -> list[UUID]:
    rows = conn.execute("select carepartner_account_id from private.discovery_due_accounts(%s)", (now,)).fetchall()
    return [r["carepartner_account_id"] for r in rows]


def touch_discovery(conn: Conn, account_id: UUID, now: datetime) -> None:
    conn.execute("update private.carepartner_accounts set last_discovery_at = %s where id = %s", (now, account_id))


def request_sent_for_account(conn: Conn, account_id: UUID) -> list[PendingRequest]:
    rows = conn.execute(
        """select user_id, lower(btrim(patient_username)) as username_norm, sent_at
             from private.onboarding_requests
            where carepartner_account_id = %s and status = 'request_sent'""",
        (account_id,),
    ).fetchall()
    return [PendingRequest(r["user_id"], r["username_norm"], r["sent_at"]) for r in rows]


def linked_usernames(conn: Conn, credential_id: UUID) -> set[str]:
    """Normalized usernames already followed through this credential (active links)."""
    rows = conn.execute(
        """select lower(btrim(patient_username)) as u from private.user_source_links
            where credential_id = %s and status = 'active'""",
        (credential_id,),
    ).fetchall()
    return {r["u"] for r in rows}


def complete_onboarding(conn: Conn, user_id: UUID, credential_id: UUID, patient_username: str, timezone: str) -> bool:
    """The patient approved the follow request: close the onboarding and create the link.

    The onboarding row goes first: if it is no longer request_sent (the user
    deleted the account or it expired meanwhile) no link is created.
    """
    with conn.transaction():
        cur = conn.execute(
            """update private.onboarding_requests set status = 'linked', linked_at = now()
                where user_id = %s and status = 'request_sent'""",
            (user_id,),
        )
        if cur.rowcount != 1:
            return False
        upsert_link(conn, user_id, credential_id, patient_username, timezone)
    return True


def expire_onboardings(conn: Conn, now: datetime) -> int:
    """request_sent older than 14 days: the patient never approved it."""
    cur = conn.execute(
        """update private.onboarding_requests set status = 'expired'
            where status = 'request_sent'
              and coalesce(sent_at, requested_at) < %(now)s - interval '14 days'""",
        {"now": now},
    )
    return cur.rowcount


# -- admin onboarding tools and ops notices (ADR-0025) -------------------------------------------
@dataclass(frozen=True)
class PoolAccount:
    id: UUID
    label: str
    display_name: str
    status: str
    free_slots: int


def reactivate_link_states(conn: Conn, credential_id: UUID) -> None:
    """After a re-login: users stuck in needs_relogin on this credential are due again. Links untouched."""
    conn.execute(
        """update public.sync_state s set status = 'pending', last_attempt_at = null
             from private.user_source_links l
            where l.user_id = s.user_id and l.credential_id = %s and l.status = 'active'
              and s.status = 'needs_relogin'""",
        (credential_id,),
    )


def assign_waiting(conn: Conn) -> int:
    """no_capacity -> queued on the active account with the most free slots, oldest request first.

    Locks the eligible accounts like request_carelink_link, so it never exceeds capacity.
    """
    assigned = 0
    with conn.transaction():
        conn.execute(
            """select 1 from private.carepartner_accounts
                where status = 'active' and country = 'CL' order by id for update"""
        )
        # skip locked: request_carelink_link locks the user's row before the accounts;
        # waiting on it here (accounts already locked) could deadlock. A skipped row
        # is being replaced by its user right now and is picked up next time.
        waiting = conn.execute(
            """select user_id from private.onboarding_requests
                where status = 'no_capacity' order by requested_at, user_id for update skip locked"""
        ).fetchall()
        for w in waiting:
            acc = conn.execute(
                """select id from private.carepartner_accounts
                    where status = 'active' and country = 'CL' and private.account_free_slots(id) > 0
                    order by private.account_free_slots(id) desc, label limit 1"""
            ).fetchone()
            if acc is None:
                break
            conn.execute(
                """update private.onboarding_requests set status = 'queued', carepartner_account_id = %s
                    where user_id = %s and status = 'no_capacity'""",
                (acc["id"], w["user_id"]),
            )
            assigned += 1
    return assigned


def pool_accounts(conn: Conn) -> list[PoolAccount]:
    rows = conn.execute(
        """select id, label, display_name, status, private.account_free_slots(id) as free_slots
             from private.carepartner_accounts where status <> 'disabled' order by label"""
    ).fetchall()
    return [PoolAccount(r["id"], r["label"], r["display_name"], r["status"], int(r["free_slots"])) for r in rows]


def queued_usernames(conn: Conn, account_id: UUID) -> list[str]:
    """Only for the admin's terminal (/admin/pending). Never log the result."""
    rows = conn.execute(
        """select patient_username from private.onboarding_requests
            where carepartner_account_id = %s and status = 'queued' order by requested_at, user_id""",
        (account_id,),
    ).fetchall()
    return [r["patient_username"] for r in rows]


def waiting_count(conn: Conn) -> int:
    row = conn.execute("select count(*) as n from private.onboarding_requests where status = 'no_capacity'").fetchone()
    return int(row["n"]) if row else 0


def account_id_by_label(conn: Conn, label: str) -> UUID | None:
    row = conn.execute("select id from private.carepartner_accounts where label = %s", (label,)).fetchone()
    return UUID(str(row["id"])) if row else None


def mark_requests_sent(conn: Conn, account_id: UUID, usernames_norm: Sequence[str], now: datetime) -> tuple[int, int]:
    """Listed rows still queued on the account -> request_sent; the account -> relogin_expected.

    Returns (marked, already_sent): already_sent counts listed usernames that were
    request_sent on this account before the call (a re-run of mark_sent.py), so
    they are not reported as missing.

    The admin used the pool account in the CareLink Connect app, which ends the
    worker's session: sync and discovery skip the account until the re-login.
    """
    with conn.transaction():
        row = conn.execute(
            """select count(*)::int as n from private.onboarding_requests
                where carepartner_account_id = %(acc)s and status = 'request_sent'
                  and lower(btrim(patient_username)) = any(%(names)s)""",
            {"acc": account_id, "names": list(usernames_norm)},
        ).fetchone()
        already_sent = int(row["n"]) if row else 0
        cur = conn.execute(
            """update private.onboarding_requests set status = 'request_sent', sent_at = %(now)s
                where carepartner_account_id = %(acc)s and status = 'queued'
                  and lower(btrim(patient_username)) = any(%(names)s)""",
            {"now": now, "acc": account_id, "names": list(usernames_norm)},
        )
        marked = cur.rowcount
        conn.execute(
            """update private.carepartner_accounts set status = 'relogin_expected'
                where id = %s and status <> 'disabled'""",
            (account_id,),
        )
    return marked, already_sent


def queued_by_account(conn: Conn) -> list[tuple[str, int]]:
    rows = conn.execute(
        """select a.label, count(*)::int as n
             from private.onboarding_requests r join private.carepartner_accounts a on a.id = r.carepartner_account_id
            where r.status = 'queued' group by a.label order by a.label"""
    ).fetchall()
    return [(r["label"], int(r["n"])) for r in rows]


def pool_free_slots(conn: Conn) -> int:
    row = conn.execute(
        """select coalesce(sum(greatest(private.account_free_slots(id), 0)), 0)::int as n
             from private.carepartner_accounts where status <> 'disabled'"""
    ).fetchone()
    return int(row["n"]) if row else 0


def should_alert(conn: Conn, kind: str, now: datetime) -> bool:
    """Claim the notice for this kind: True at most once every 24 h (private.ops_alerts).

    Atomic, so two concurrent passes never both send it. Call release_alert if the send failed.
    """
    row = conn.execute(
        """insert into private.ops_alerts as o (kind, last_sent_at) values (%(kind)s, %(now)s)
           on conflict (kind) do update set last_sent_at = excluded.last_sent_at
            where o.last_sent_at is null or o.last_sent_at <= excluded.last_sent_at - interval '24 hours'
           returning kind""",
        {"kind": kind, "now": now},
    ).fetchone()
    return row is not None


def release_alert(conn: Conn, kind: str, claimed_at: datetime) -> None:
    conn.execute(
        "update private.ops_alerts set last_sent_at = null where kind = %s and last_sent_at = %s", (kind, claimed_at)
    )
