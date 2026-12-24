"""Admin onboarding tools and ops notices against the LOCAL Supabase stack (ADR-0025).

Run: (cd packages/db && supabase start && supabase db reset) then
     uv run pytest -m db
"""

from __future__ import annotations

import io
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
from worker import alerts, db, logs
from worker.admin import LinkError, LinkRequest, MarkSentRequest, link_account, mark_sent, pending
from worker.config import Settings
from worker.crypto import StaticKeyProvider
from worker.discovery import run_discovery
from worker.sync import SyncDeps, send_ops_notices

pytestmark = pytest.mark.db

ADMIN_URL = os.environ.get("TEST_ADMIN_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres")
WORKER_URL = os.environ.get(
    "TEST_WORKER_DATABASE_URL", "postgresql://carelink_worker:local-dev-only@127.0.0.1:54322/postgres"
)
LINKED_USER = uuid.UUID("00000000-0000-4000-8000-0000000ad001")
NEW_USER = uuid.UUID("00000000-0000-4000-8000-0000000ad002")
OTHER_USER = uuid.UUID("00000000-0000-4000-8000-0000000ad003")
NEW_USERNAME = "Synthetic-New"
OTHER_USERNAME = "synthetic-other"

Admin = psycopg.Connection[dict[str, Any]]


@pytest.fixture
def admin() -> Iterator[Admin]:
    with psycopg.connect(ADMIN_URL, autocommit=True, row_factory=dict_row) as conn:
        conn.execute("delete from auth.users where email like '%@admin-onboarding.example.test'")
        conn.execute("delete from private.onboarding_requests")
        conn.execute("delete from private.user_source_links")
        conn.execute("delete from private.source_credentials")
        conn.execute("delete from private.carepartner_accounts")
        conn.execute("delete from private.sync_runs")
        conn.execute("delete from private.ops_alerts")
        conn.execute(
            "insert into auth.users (id, email, aud, role) values"
            " (%s, 'linked@admin-onboarding.example.test', 'authenticated', 'authenticated'),"
            " (%s, 'new@admin-onboarding.example.test', 'authenticated', 'authenticated'),"
            " (%s, 'other@admin-onboarding.example.test', 'authenticated', 'authenticated')",
            (LINKED_USER, NEW_USER, OTHER_USER),
        )
        try:
            yield conn
        finally:
            conn.execute("delete from auth.users where email like '%@admin-onboarding.example.test'")
            conn.execute("delete from private.ops_alerts")


@pytest.fixture
def worker_conn() -> Iterator[db.Conn]:
    with db.connect(WORKER_URL) as conn:
        yield conn


class Env:
    def __init__(self) -> None:
        self.fake = FakeCareLink(payload_for=lambda _: {})
        self.alerts: list[tuple[str, str, str]] = []
        self.alert_ok = True
        self.keys = StaticKeyProvider({1: os.urandom(32)}, 1)
        self.settings = Settings(database_url=WORKER_URL, sync_hmac_secret=b"s", admin_hmac_secret=b"a")
        self.log = io.StringIO()
        self.now = datetime.now(UTC)

    def deps(self) -> SyncDeps:
        def alert(kind: str, label: str, code: str, now: datetime) -> bool:
            self.alerts.append((kind, label, code))
            return self.alert_ok

        return SyncDeps(
            settings=self.settings,
            keys=self.keys,
            carelink=CareLinkClient(self.fake.client(), DISCOVERY_URL),
            now=lambda: self.now,
            send_alert=alert,
        )


@pytest.fixture
def env() -> Iterator[Env]:
    e = Env()
    logs.set_stream(e.log)
    try:
        yield e
    finally:
        logs.set_stream(sys.stdout)


def link_pool(worker_conn: db.Conn, env: Env, label: str = "cp-01", user_id: uuid.UUID | None = LINKED_USER) -> None:
    link_account(worker_conn, env.deps(), LinkRequest(account_label=label, user_id=user_id, token=env.fake.issue()))


def account_id(admin: Admin, label: str = "cp-01") -> uuid.UUID:
    row = admin.execute("select id from private.carepartner_accounts where label = %s", (label,)).fetchone()
    assert row is not None
    return uuid.UUID(str(row["id"]))


def add_request(admin: Admin, user_id: uuid.UUID, username: str, status: str, account: uuid.UUID | None) -> None:
    admin.execute(
        """insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status)
           values (%s, %s, %s, %s)""",
        (user_id, account, username, status),
    )


def request_row(admin: Admin, user_id: uuid.UUID) -> dict[str, Any]:
    row = admin.execute(
        """select r.status, r.sent_at, a.label from private.onboarding_requests r
             left join private.carepartner_accounts a on a.id = r.carepartner_account_id
            where r.user_id = %s""",
        (user_id,),
    ).fetchone()
    assert row is not None
    return row


def account_row(admin: Admin, label: str = "cp-01") -> dict[str, Any]:
    row = admin.execute(
        "select status, consecutive_failures, display_name from private.carepartner_accounts where label = %s",
        (label,),
    ).fetchone()
    assert row is not None
    return row


def link_count(admin: Admin) -> int:
    row = admin.execute("select count(*) as n from private.user_source_links").fetchone()
    assert row is not None
    return int(row["n"])


def make_due(admin: Admin) -> None:
    admin.execute("update public.sync_state set last_attempt_at = null")


# -- /admin/pending ---------------------------------------------------------------------------
def test_pending_reassigns_no_capacity_when_new_account_is_added(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set capacity = 1")
    add_request(admin, NEW_USER, NEW_USERNAME, "no_capacity", None)

    out = pending(worker_conn)
    assert out["ok"] is True and out["waiting"] == 1
    assert [a["label"] for a in out["accounts"]] == ["cp-01"]
    assert out["accounts"][0]["free_slots"] == 0 and out["accounts"][0]["queued"] == []
    assert request_row(admin, NEW_USER)["status"] == "no_capacity"

    # A new pool account, registered with --relogin-only (no user to link).
    link_account(
        worker_conn,
        env.deps(),
        LinkRequest(account_label="cp-02", new_account=True, display_name="Glico 02", token=env.fake.issue()),
    )
    out = pending(worker_conn)
    assert out["waiting"] == 0
    cp02 = next(a for a in out["accounts"] if a["label"] == "cp-02")
    assert cp02 == {
        "label": "cp-02",
        "display_name": "Glico 02",
        "status": "active",
        "free_slots": 4,
        "queued": [NEW_USERNAME],
    }
    row = request_row(admin, NEW_USER)
    assert row["status"] == "queued" and row["label"] == "cp-02"


def test_assign_waiting_never_exceeds_capacity(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set capacity = 2")  # 1 link + 1 free slot
    add_request(admin, NEW_USER, NEW_USERNAME, "no_capacity", None)
    add_request(admin, OTHER_USER, OTHER_USERNAME, "no_capacity", None)
    assert db.assign_waiting(worker_conn) == 1
    statuses = sorted(request_row(admin, u)["status"] for u in (NEW_USER, OTHER_USER))
    assert statuses == ["no_capacity", "queued"]


# -- /admin/mark-sent -------------------------------------------------------------------------
def test_mark_sent_marks_listed_queued_and_expects_relogin(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    acc = account_id(admin)
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", acc)
    add_request(admin, OTHER_USER, OTHER_USERNAME, "queued", acc)  # queued but not in the list
    make_due(admin)
    assert LINKED_USER in {d.user_id for d in db.due_links(worker_conn, datetime.now(UTC))}

    # The user of "synthetic-gone" cancelled between pending.py and mark_sent.py.
    req = MarkSentRequest(account_label="cp-01", usernames=[" synthetic-NEW ", "synthetic-gone"])
    assert mark_sent(worker_conn, req) == {"ok": True, "marked": 1, "already_sent": 0, "missing": 1}

    row = request_row(admin, NEW_USER)
    assert row["status"] == "request_sent" and row["sent_at"] is not None
    assert request_row(admin, OTHER_USER)["status"] == "queued"
    assert account_row(admin)["status"] == "relogin_expected"
    assert LINKED_USER not in {d.user_id for d in db.due_links(worker_conn, datetime.now(UTC))}
    assert db.discovery_due_accounts(worker_conn, datetime.now(UTC)) == []


def test_mark_sent_rerun_counts_already_sent_not_missing(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", account_id(admin))
    req = MarkSentRequest(account_label="cp-01", usernames=[NEW_USERNAME])
    assert mark_sent(worker_conn, req) == {"ok": True, "marked": 1, "already_sent": 0, "missing": 0}
    # A re-run (e.g. the script was cut after the worker answered) must not report it as missing.
    assert mark_sent(worker_conn, req) == {"ok": True, "marked": 0, "already_sent": 1, "missing": 0}
    assert request_row(admin, NEW_USER)["status"] == "request_sent"


def test_mark_sent_unknown_account(worker_conn: db.Conn, admin: Admin) -> None:
    with pytest.raises(LinkError) as e:
        mark_sent(worker_conn, MarkSentRequest(account_label="cp-99", usernames=["synthetic-x"]))
    assert e.value.code == "account_not_found" and e.value.http_status == 404


# -- link_account --relogin-only --------------------------------------------------------------
def test_relogin_only_reactivates_without_touching_links(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    acc = account_id(admin)
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", acc)
    mark_sent(worker_conn, MarkSentRequest(account_label="cp-01", usernames=[NEW_USERNAME]))
    admin.execute("update private.carepartner_accounts set consecutive_failures = 2")
    links_before = admin.execute("select user_id, credential_id, patient_username from private.user_source_links")
    before = links_before.fetchall()

    out = link_account(worker_conn, env.deps(), LinkRequest(account_label="cp-01", token=env.fake.issue()))

    assert out["ok"] is True
    acc_row = account_row(admin)
    assert acc_row["status"] == "active" and acc_row["consecutive_failures"] == 0
    after = admin.execute("select user_id, credential_id, patient_username from private.user_source_links").fetchall()
    assert after == before and link_count(admin) == 1
    assert request_row(admin, NEW_USER)["status"] == "request_sent"
    make_due(admin)
    assert LINKED_USER in {d.user_id for d in db.due_links(worker_conn, datetime.now(UTC))}
    assert db.discovery_due_accounts(worker_conn, datetime.now(UTC)) == [acc]


def test_relogin_only_recovers_needs_relogin_users(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set status = 'needs_relogin'")
    admin.execute("update private.source_credentials set status = 'needs_relogin'")
    admin.execute("update public.sync_state set status = 'needs_relogin' where user_id = %s", (LINKED_USER,))

    link_account(worker_conn, env.deps(), LinkRequest(account_label="cp-01", token=env.fake.issue()))

    state = admin.execute("select status from public.sync_state where user_id = %s", (LINKED_USER,)).fetchone()
    assert state is not None and state["status"] == "pending"
    assert LINKED_USER in {d.user_id for d in db.due_links(worker_conn, datetime.now(UTC))}


# -- ops notices ------------------------------------------------------------------------------
def test_onboarding_queued_notice_once_per_24h(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", account_id(admin))

    send_ops_notices(worker_conn, env.deps())
    assert env.alerts == [("onboarding_queued", "cp-01", "1")]

    env.now += timedelta(hours=23)
    send_ops_notices(worker_conn, env.deps())
    assert len(env.alerts) == 1

    env.now += timedelta(hours=2)
    send_ops_notices(worker_conn, env.deps())
    assert env.alerts == [("onboarding_queued", "cp-01", "1")] * 2


def test_failed_notice_is_retried_next_pass(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", account_id(admin))
    env.alert_ok = False
    send_ops_notices(worker_conn, env.deps())
    env.alert_ok = True
    send_ops_notices(worker_conn, env.deps())
    assert [a[0] for a in env.alerts] == ["onboarding_queued", "onboarding_queued"]


def test_low_capacity_notice(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set capacity = 2")  # 1 link -> 1 free
    send_ops_notices(worker_conn, env.deps())
    assert env.alerts == [("low_capacity", "pool", "1")]
    send_ops_notices(worker_conn, env.deps())
    assert len(env.alerts) == 1


def test_sync_pass_assigns_waiting_requests(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)  # capacity 20, 1 link
    add_request(admin, NEW_USER, NEW_USERNAME, "no_capacity", None)
    send_ops_notices(worker_conn, env.deps())
    row = request_row(admin, NEW_USER)
    assert row["status"] == "queued" and row["label"] == "cp-01"
    assert [a[0] for a in env.alerts] == ["onboarding_queued"]


def test_waiting_not_assigned_to_relogin_expected_and_notified(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set status = 'relogin_expected'")
    add_request(admin, NEW_USER, NEW_USERNAME, "no_capacity", None)
    add_request(admin, OTHER_USER, OTHER_USERNAME, "no_capacity", None)

    send_ops_notices(worker_conn, env.deps())
    assert request_row(admin, NEW_USER)["status"] == "no_capacity"
    assert ("onboarding_waiting", "pool", "2") in env.alerts
    n = len(env.alerts)
    send_ops_notices(worker_conn, env.deps())  # rate limited: once per 24 h
    assert len(env.alerts) == n


def test_unmatched_patients_notice(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    add_request(admin, NEW_USER, NEW_USERNAME, "request_sent", account_id(admin))
    env.fake.patients = [
        {"username": SYNTHETIC_PATIENT, "isDeleted": False},
        {"username": "synthetic-stranger", "isDeleted": False},
    ]
    summary = run_discovery(worker_conn, env.deps())
    assert summary.unmatched == 1
    assert env.alerts == [("unmatched_patients", "pool", "1")]
    admin.execute("update private.carepartner_accounts set last_discovery_at = null")
    run_discovery(worker_conn, env.deps())
    assert len(env.alerts) == 1


def test_notices_never_carry_usernames(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    admin.execute("update private.carepartner_accounts set capacity = 2")
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", account_id(admin))
    add_request(admin, OTHER_USER, OTHER_USERNAME, "no_capacity", None)
    send_ops_notices(worker_conn, env.deps())
    assert {a[0] for a in env.alerts} == {"onboarding_queued", "onboarding_waiting", "low_capacity"}
    texts = [alerts.render_alert(kind, label, code, env.now) for kind, label, code in env.alerts]
    blob = repr(env.alerts) + repr(texts) + env.log.getvalue()
    for forbidden in (NEW_USERNAME, NEW_USERNAME.lower(), OTHER_USERNAME, SYNTHETIC_PATIENT):
        assert forbidden not in blob


# -- discovery hardening ----------------------------------------------------------------------
def test_complete_onboarding_needs_a_request_sent_row(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    cred = admin.execute("select id from private.source_credentials").fetchone()
    assert cred is not None
    add_request(admin, NEW_USER, NEW_USERNAME, "queued", account_id(admin))  # not request_sent
    assert db.complete_onboarding(worker_conn, NEW_USER, cred["id"], NEW_USERNAME, "UTC") is False
    assert link_count(admin) == 1
    admin.execute("update private.onboarding_requests set status = 'request_sent'")
    assert db.complete_onboarding(worker_conn, NEW_USER, cred["id"], NEW_USERNAME, "UTC") is True
    assert link_count(admin) == 2 and request_row(admin, NEW_USER)["status"] == "linked"


def test_discovery_releases_lease_when_touch_fails(
    admin: Admin, worker_conn: db.Conn, env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    link_pool(worker_conn, env)
    add_request(admin, NEW_USER, NEW_USERNAME, "request_sent", account_id(admin))

    def boom(*_: object) -> None:
        raise RuntimeError("synthetic")

    monkeypatch.setattr(db, "touch_discovery", boom)
    run_discovery(worker_conn, env.deps())
    row = admin.execute("select locked_until, lock_token from private.carepartner_accounts").fetchone()
    assert row is not None and row["locked_until"] is None and row["lock_token"] is None


# -- relogin-only never creates an account by mistake -------------------------------------------
def test_relogin_only_unknown_label_is_rejected(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    link_pool(worker_conn, env)
    with pytest.raises(LinkError) as e:
        link_account(worker_conn, env.deps(), LinkRequest(account_label="cp-10", token=env.fake.issue()))
    assert e.value.code == "account_not_found" and e.value.http_status == 404
    labels = admin.execute("select label from private.carepartner_accounts").fetchall()
    assert [r["label"] for r in labels] == ["cp-01"]


def test_new_account_requires_display_name_and_a_free_label(admin: Admin, worker_conn: db.Conn, env: Env) -> None:
    with pytest.raises(ValueError):
        LinkRequest(account_label="cp-02", new_account=True, token=env.fake.issue())
    with pytest.raises(ValueError):
        LinkRequest(account_label="cp-02", new_account=True, display_name="Glico 02", user_id=LINKED_USER, token={})
    link_pool(worker_conn, env)
    with pytest.raises(LinkError) as e:
        link_account(
            worker_conn,
            env.deps(),
            LinkRequest(account_label="cp-01", new_account=True, display_name="Glico 09", token=env.fake.issue()),
        )
    assert e.value.code == "account_exists" and e.value.http_status == 409
    assert account_row(admin)["display_name"] != "Glico 09"
