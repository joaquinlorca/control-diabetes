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


def upsert_account(conn: Conn, label: str, country: str, role: str | None) -> UUID:
    row = conn.execute(
        """
        insert into private.carepartner_accounts (label, country, role) values (%s, %s, %s)
        on conflict (label) do update
           set country = excluded.country, role = coalesce(excluded.role, private.carepartner_accounts.role),
               status = 'active', consecutive_failures = 0, last_error_code = null, last_alerted_at = null
        returning id
        """,
        (label, country, role),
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
