"""Onboarding discovery against the LOCAL Supabase stack, as role carelink_worker (ADR-0025).

Run: (cd packages/db && supabase start && supabase db reset) then
     uv run pytest -m db
"""

from __future__ import annotations

import io
import json
import os
import sys
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
import pytest
from psycopg.rows import dict_row

from carelink import CareLinkClient
from tests.synthetic import DISCOVERY_URL, SYNTHETIC_PATIENT, FakeCareLink
from worker import db, logs
from worker.admin import LinkRequest, link_account
from worker.config import Settings
from worker.crypto import StaticKeyProvider
from worker.discovery import DiscoverySummary, run_discovery
from worker.sync import SyncDeps

pytestmark = pytest.mark.db

ADMIN_URL = os.environ.get("TEST_ADMIN_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres")
WORKER_URL = os.environ.get(
    "TEST_WORKER_DATABASE_URL", "postgresql://carelink_worker:local-dev-only@127.0.0.1:54322/postgres"
)
LINKED_USER = uuid.UUID("00000000-0000-4000-8000-00000d15c001")
NEW_USER = uuid.UUID("00000000-0000-4000-8000-00000d15c002")
NEW_USERNAME = "synthetic-a"

Admin = psycopg.Connection[dict[str, Any]]


@pytest.fixture
def admin() -> Iterator[Admin]:
    with psycopg.connect(ADMIN_URL, autocommit=True, row_factory=dict_row) as conn:
        conn.execute("delete from auth.users where email like '%@discovery.example.test'")
        conn.execute("delete from private.onboarding_requests")
        conn.execute("delete from private.user_source_links")
        conn.execute("delete from private.source_credentials")
        conn.execute("delete from private.carepartner_accounts")
        conn.execute("delete from private.sync_runs")
        conn.execute("delete from private.ops_alerts")
        conn.execute(
            "insert into auth.users (id, email, aud, role) values"
            " (%s, 'linked@discovery.example.test', 'authenticated', 'authenticated'),"
            " (%s, 'new@discovery.example.test', 'authenticated', 'authenticated')",
            (LINKED_USER, NEW_USER),
        )
        conn.execute("update public.profiles set timezone = 'UTC' where user_id = %s", (NEW_USER,))
        try:
            yield conn
        finally:
            conn.execute("delete from auth.users where email like '%@discovery.example.test'")


@pytest.fixture
def worker_conn() -> Iterator[db.Conn]:
    with db.connect(WORKER_URL) as conn:
        yield conn


class Env:
    def __init__(self) -> None:
        self.fake = FakeCareLink(payload_for=lambda _: {})
        self.alerts: list[tuple[str, str, str]] = []
        self.keys = StaticKeyProvider({1: os.urandom(32)}, 1)
        self.settings = Settings(database_url=WORKER_URL, sync_hmac_secret=b"s", admin_hmac_secret=b"a")
        self.log = io.StringIO()

    def deps(self) -> SyncDeps:
        def alert(kind: str, label: str, code: str, now: datetime) -> bool:
            self.alerts.append((kind, label, code))
            return True

        return SyncDeps(
            settings=self.settings,
            keys=self.keys,
            carelink=CareLinkClient(self.fake.client(), DISCOVERY_URL),
            send_alert=alert,
        )

    def patients_calls(self) -> int:
        return sum(1 for c in self.fake.calls if c.endswith("/links/patients"))


@pytest.fixture
def env() -> Iterator[Env]:
    e = Env()
    logs.set_stream(e.log)
    try:
        yield e
    finally:
        logs.set_stream(sys.stdout)


def setup_pool(admin: Admin, worker_conn: db.Conn, env: Env, sent_ago: timedelta = timedelta(days=1)) -> uuid.UUID:
    """cp-01 follows LINKED_USER; NEW_USER has a request_sent onboarding on it."""
    link_account(
        worker_conn, env.deps(), LinkRequest(account_label="cp-01", user_id=LINKED_USER, token=env.fake.issue())
    )
    account_id: uuid.UUID = admin.execute("select id from private.carepartner_accounts").fetchone()["id"]  # type: ignore[index]
    admin.execute(
        """insert into private.onboarding_requests
             (user_id, carepartner_account_id, patient_username, status, sent_at)
           values (%s, %s, %s, 'request_sent', now() - %s)""",
        (NEW_USER, account_id, NEW_USERNAME, sent_ago),
    )
    return account_id


def onboarding_status(admin: Admin) -> str:
    row = admin.execute("select status from private.onboarding_requests where user_id = %s", (NEW_USER,)).fetchone()
    assert row is not None
    return str(row["status"])


def new_user_link(admin: Admin) -> dict[str, Any] | None:
    return admin.execute(
        "select patient_username, status from private.user_source_links where user_id = %s", (NEW_USER,)
    ).fetchone()


def test_match_links_user_and_marks_linked(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env)
    env.fake.patients = [
        {"username": SYNTHETIC_PATIENT, "isDeleted": False},
        {"username": "Synthetic-A ", "isDeleted": False},
    ]

    summary = run_discovery(worker_conn, env.deps())

    assert summary == DiscoverySummary(accounts=1, matched=1, expired=0)
    link = new_user_link(admin)
    assert link is not None and link["status"] == "active"
    assert link["patient_username"].strip().lower() == NEW_USERNAME
    row = admin.execute(
        "select status, linked_at from private.onboarding_requests where user_id = %s", (NEW_USER,)
    ).fetchone()
    assert row is not None and row["status"] == "linked" and row["linked_at"] is not None
    tz = admin.execute("select timezone from public.profiles where user_id = %s", (NEW_USER,)).fetchone()
    assert tz is not None and tz["timezone"] == "America/Santiago"
    state = admin.execute("select status from public.sync_state where user_id = %s", (NEW_USER,)).fetchone()
    assert state is not None and state["status"] == "pending"
    # The new link is due for its first data sync on the normal path.
    due = {d.user_id for d in db.due_links(worker_conn, datetime.now(UTC))}
    assert NEW_USER in due
    # Throttled: not due for discovery again within 10 minutes.
    assert db.discovery_due_accounts(worker_conn, datetime.now(UTC)) == []


def test_no_match_keeps_request_sent(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env)
    summary = run_discovery(worker_conn, env.deps())
    assert summary == DiscoverySummary(accounts=1, matched=0, expired=0)
    assert onboarding_status(admin) == "request_sent"
    assert new_user_link(admin) is None


def test_deleted_patient_is_ignored(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env)
    env.fake.patients = [
        {"username": SYNTHETIC_PATIENT, "isDeleted": False},
        {"username": NEW_USERNAME, "isDeleted": True},
    ]
    assert run_discovery(worker_conn, env.deps()).matched == 0
    assert onboarding_status(admin) == "request_sent"
    assert new_user_link(admin) is None


def test_expires_after_14_days(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env, sent_ago=timedelta(days=15))
    summary = run_discovery(worker_conn, env.deps())
    assert summary.expired == 1
    assert onboarding_status(admin) == "expired"


def test_relogin_expected_account_is_skipped(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env)
    admin.execute("update private.carepartner_accounts set status = 'relogin_expected'")
    env.fake.patients = [{"username": NEW_USERNAME, "isDeleted": False}]
    before = env.patients_calls()
    summary = run_discovery(worker_conn, env.deps())
    assert summary.accounts == 0
    assert env.patients_calls() == before
    assert onboarding_status(admin) == "request_sent"


def test_refused_refresh_marks_needs_relogin(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    env.fake.access_ttl = 60  # forces a refresh before /links/patients
    setup_pool(admin, worker_conn, env)
    env.fake.refresh_status = 400
    before = env.patients_calls()
    run_discovery(worker_conn, env.deps())
    acc = admin.execute("select status from private.carepartner_accounts").fetchone()
    cred = admin.execute("select status from private.source_credentials").fetchone()
    assert acc is not None and cred is not None
    assert acc["status"] == cred["status"] == "needs_relogin"
    assert env.alerts == [("needs_relogin", "cp-01", "refresh_refused")]
    assert env.patients_calls() == before
    assert onboarding_status(admin) == "request_sent"


def test_logs_have_no_username(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    setup_pool(admin, worker_conn, env)
    env.fake.patients = [
        {"username": SYNTHETIC_PATIENT, "isDeleted": False},
        {"username": "Synthetic-A", "isDeleted": False},
        {"username": "synthetic-stranger", "isDeleted": False},
    ]
    run_discovery(worker_conn, env.deps())
    text = env.log.getvalue()
    for forbidden in ("synthetic-a", "Synthetic-A", "synthetic-stranger", SYNTHETIC_PATIENT, "SYNTHETIC"):
        assert forbidden not in text
    allowed = logs.INT_FIELDS | logs.BOOL_FIELDS | logs.CODE_FIELDS | {"ts"}
    records = [json.loads(line) for line in text.splitlines()]
    for rec in records:
        assert set(rec) <= allowed
    passes = [r for r in records if r["event"] == "discovery_pass"]
    assert passes and passes[-1]["matched"] == 1 and passes[-1]["unmatched"] == 1
    assert passes[-1]["accounts"] == 1 and passes[-1]["expired"] == 0
    per_account = [r for r in records if r["event"] == "discovery_account"]
    assert per_account and per_account[-1]["account"] == "cp-01"
