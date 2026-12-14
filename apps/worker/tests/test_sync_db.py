"""End-to-end sync against the LOCAL Supabase stack, as role carelink_worker.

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

from carelink import CareLinkClient, TokenBundle
from tests.synthetic import DISCOVERY_URL, SANTIAGO, SYNTHETIC_PATIENT, FakeCareLink, make_payload
from worker import db, hmac_auth, logs
from worker.admin import LinkRequest, link_account
from worker.config import Settings
from worker.crypto import StaticKeyProvider, credential_aad, decrypt
from worker.sync import SyncDeps, SyncSummary, run_sync, sync_account

pytestmark = pytest.mark.db

ADMIN_URL = os.environ.get("TEST_ADMIN_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres")
WORKER_URL = os.environ.get(
    "TEST_WORKER_DATABASE_URL", "postgresql://carelink_worker:local-dev-only@127.0.0.1:54322/postgres"
)
USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000aa")


@pytest.fixture
def admin() -> Iterator[psycopg.Connection[dict[str, Any]]]:
    with psycopg.connect(ADMIN_URL, autocommit=True, row_factory=dict_row) as conn:
        conn.execute("delete from auth.users where email like '%@sync.example.test'")
        conn.execute("delete from private.user_source_links")
        conn.execute("delete from private.source_credentials")
        conn.execute("delete from private.carepartner_accounts")
        conn.execute("delete from private.sync_runs")
        conn.execute(
            "insert into auth.users (id, email, aud, role)"
            " values (%s, 'u@sync.example.test', 'authenticated', 'authenticated')",
            (USER_ID,),
        )
        yield conn


@pytest.fixture
def worker_conn() -> Iterator[db.Conn]:
    with db.connect(WORKER_URL) as conn:
        yield conn


class Env:
    def __init__(self) -> None:
        self.fake = FakeCareLink(payload_for=self._payload)
        self.alerts: list[tuple[str, str, str]] = []
        self.keys = StaticKeyProvider({1: os.urandom(32)}, 1)
        self.settings = Settings(database_url=WORKER_URL, sync_hmac_secret=b"s", admin_hmac_secret=b"a")
        self.log = io.StringIO()

    @staticmethod
    def _payload(patient_id: str) -> dict[str, Any]:
        assert patient_id == SYNTHETIC_PATIENT
        end = datetime.now(UTC).replace(second=0, microsecond=0) - timedelta(minutes=1)
        return make_payload(end.astimezone(SANTIAGO).replace(tzinfo=None))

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

    def link(self, conn: db.Conn, token: dict[str, str] | None = None) -> dict[str, Any]:
        req = LinkRequest(account_label="cp-01", user_id=USER_ID, token=token or self.fake.issue())
        return link_account(conn, self.deps(), req)


@pytest.fixture
def env() -> Iterator[Env]:
    e = Env()
    logs.set_stream(e.log)
    try:
        yield e
    finally:
        logs.set_stream(sys.stdout)


def make_due(admin: psycopg.Connection[dict[str, Any]]) -> None:
    admin.execute("update public.sync_state set last_attempt_at = null where user_id = %s", (USER_ID,))


def count(admin: psycopg.Connection[dict[str, Any]], table: str) -> int:
    row = admin.execute(f"select count(*) as n from {table} where user_id = %s", (USER_ID,)).fetchone()  # noqa: S608
    assert row is not None
    return int(row["n"])


def stored_bundle(admin: psycopg.Connection[dict[str, Any]], env: Env) -> tuple[TokenBundle, int]:
    r = admin.execute(
        "select id, version, ciphertext, nonce, wrapped_dek, kek_version from private.source_credentials"
    ).fetchone()
    assert r is not None
    from worker.crypto import EncryptedSecret

    secret = EncryptedSecret(bytes(r["ciphertext"]), bytes(r["nonce"]), bytes(r["wrapped_dek"]), r["kek_version"])
    return TokenBundle.from_json(decrypt(secret, env.keys, credential_aad(str(r["id"])))), int(r["version"])


def test_link_then_sync_end_to_end_and_idempotent(admin: Any, worker_conn: db.Conn, env: Env) -> None:
    token = env.fake.issue()
    assert env.link(worker_conn, token) == {"ok": True, "patients_found": 1, "role_known": True}

    raw = admin.execute("select ciphertext from private.source_credentials").fetchone()["ciphertext"]
    assert token["refresh_token"].encode() not in bytes(raw)

    summary = run_sync(worker_conn, env.deps())
    assert summary.outcomes == {"ok": 1}
    assert count(admin, "public.glucose_readings") == 288
    events = count(admin, "public.insulin_events")
    assert events > 100
    assert count(admin, "public.pump_status_snapshots") == 1
    assert count(admin, "public.carelink_metric_snapshots") == 1
    state = admin.execute(
        "select status, last_synced_at from public.sync_state where user_id = %s", (USER_ID,)
    ).fetchone()
    assert state["status"] == "ok" and state["last_synced_at"] is not None

    # Not due again right away (background user: 30 min).
    assert run_sync(worker_conn, env.deps()).links == 0

    # Idempotent re-run with the same window.
    make_due(admin)
    run_sync(worker_conn, env.deps())
    assert count(admin, "public.glucose_readings") >= 288
    assert count(admin, "public.insulin_events") >= events
    dup = admin.execute(
        "select count(*) - count(distinct ts) as d from public.glucose_readings where user_id = %s", (USER_ID,)
    ).fetchone()
    assert dup["d"] == 0

    # Logs: allow-listed keys only, no tokens, names or patient ids.
    text = env.log.getvalue()
    for forbidden in (token["refresh_token"], token["access_token"][:20], "SYNTHETIC", SYNTHETIC_PATIENT, "eyJ"):
        assert forbidden not in text
    allowed = logs.INT_FIELDS | logs.BOOL_FIELDS | logs.CODE_FIELDS | {"ts"}
    for line in text.splitlines():
        assert set(json.loads(line)) <= allowed


def test_marker_timestamp_jitter_does_not_duplicate_events(admin: Any, worker_conn: db.Conn) -> None:
    """CareLink shifts marker timestamps by 1-2 s between payloads: same event, one row."""
    from worker.normalize import normalize

    end = datetime(2026, 12, 13, 12, 0)
    first = make_payload(end)
    second = make_payload(end)
    for m in second["patientData"]["markers"]:
        t = datetime.fromisoformat(m["timestamp"]) + timedelta(seconds=1)
        m["timestamp"] = t.strftime("%Y-%m-%dT%H:%M:%S")
    captured = end.replace(tzinfo=SANTIAGO).astimezone(UTC)
    tables = ("public.insulin_events", "public.meal_markers", "public.device_events")
    db.store_normalized(worker_conn, USER_ID, normalize(first, USER_ID, SANTIAGO, captured), captured)
    before = {t: count(admin, t) for t in tables}
    assert all(before.values())
    db.store_normalized(worker_conn, USER_ID, normalize(second, USER_ID, SANTIAGO, captured), captured)
    db.store_normalized(worker_conn, USER_ID, normalize(first, USER_ID, SANTIAGO, captured), captured)
    assert {t: count(admin, t) for t in tables} == before


def test_rotated_refresh_token_is_persisted_before_continuing(admin: Any, worker_conn: db.Conn, env: Env) -> None:
    env.link(worker_conn)
    before, v0 = stored_bundle(admin, env)
    env.fake.access_ttl = 60  # every new access token "expires" within the refresh margin
    admin.execute("update private.source_credentials set refreshed_at = null")
    # Force a refresh: replace the stored token with one that expires in 60 s.
    from worker.crypto import encrypt

    short = TokenBundle.from_mapping(env.fake.issue())
    cred_id = admin.execute("select id from private.source_credentials").fetchone()["id"]
    sec = encrypt(short.to_json(), env.keys, credential_aad(str(cred_id)))
    admin.execute(
        "update private.source_credentials set ciphertext=%s, nonce=%s, wrapped_dek=%s where id=%s",
        (sec.ciphertext, sec.nonce, sec.wrapped_dek, cred_id),
    )

    run_sync(worker_conn, env.deps())
    after, v1 = stored_bundle(admin, env)
    assert v1 == v0 + 1
    assert after.refresh_token != short.refresh_token
    assert after.refresh_token in env.fake.valid_refresh
    assert short.refresh_token not in env.fake.valid_refresh  # rotated away

    # The persisted token keeps working on the next run.
    make_due(admin)
    assert run_sync(worker_conn, env.deps()).outcomes == {"ok": 1}
    assert before.refresh_token  # silence unused


def test_refused_refresh_marks_needs_relogin_and_never_retries(admin: Any, worker_conn: db.Conn, env: Env) -> None:
    env.fake.access_ttl = 60
    env.link(worker_conn)
    env.fake.refresh_status = 400

    summary = run_sync(worker_conn, env.deps())
    assert summary.outcomes == {"refresh_refused": 1}
    acc = admin.execute("select status from private.carepartner_accounts").fetchone()
    cred = admin.execute("select status from private.source_credentials").fetchone()
    state = admin.execute("select status from public.sync_state where user_id = %s", (USER_ID,)).fetchone()
    assert acc["status"] == cred["status"] == state["status"] == "needs_relogin"
    assert env.alerts == [("needs_relogin", "cp-01", "refresh_refused")]

    token_calls = sum(1 for c in env.fake.calls if c.endswith("/oauth/token"))
    make_due(admin)
    assert run_sync(worker_conn, env.deps()).links == 0
    assert sum(1 for c in env.fake.calls if c.endswith("/oauth/token")) == token_calls

    # A new login (re-link) brings it back.
    env.fake.refresh_status = None
    env.fake.access_ttl = 10800
    env.link(worker_conn)
    assert run_sync(worker_conn, env.deps()).outcomes == {"ok": 1}


def test_lease_prevents_concurrent_runs(admin: Any, worker_conn: db.Conn, env: Env) -> None:
    env.link(worker_conn)
    account_id = admin.execute("select id from private.carepartner_accounts").fetchone()["id"]
    now = datetime.now(UTC)
    assert db.acquire_lease(worker_conn, account_id, now, 120) is not None
    assert db.acquire_lease(worker_conn, account_id, now, 120) is None
    assert run_sync(worker_conn, env.deps()).links == 0  # due_links skips locked accounts

    summary = SyncSummary()
    links = [db.DueLink(USER_ID, uuid.uuid4(), account_id)]
    sync_account(worker_conn, env.deps(), account_id, links, summary)
    assert summary.outcomes == {"skipped_locked": 1}
    assert not any(c.endswith("/display/message") for c in env.fake.calls)


def test_three_consecutive_failures_alert_once(admin: Any, worker_conn: db.Conn, env: Env) -> None:
    env.link(worker_conn)
    env.fake.data_status = 503
    for _ in range(4):
        make_due(admin)
        run_sync(worker_conn, env.deps())
    assert env.alerts == [("consecutive_failures", "cp-01", "link_error")]
    row = admin.execute("select consecutive_failures from private.carepartner_accounts").fetchone()
    assert row["consecutive_failures"] == 4

    env.fake.data_status = None
    make_due(admin)
    run_sync(worker_conn, env.deps())
    row = admin.execute("select consecutive_failures, last_alerted_at from private.carepartner_accounts").fetchone()
    assert row["consecutive_failures"] == 0 and row["last_alerted_at"] is None


def test_sql_signature_matches_python(admin: Any) -> None:
    body = json.dumps({"reason": "cron"})
    row = admin.execute(
        "select private.sign_sync_body(jsonb_build_object('reason','cron')::text, 1700000000, 'synthetic') as s"
    ).fetchone()
    sql_body = admin.execute("select jsonb_build_object('reason','cron')::text as b").fetchone()["b"]
    assert row["s"] == hmac_auth.sign(sql_body.encode(), b"synthetic", t=1700000000)
    assert body  # jsonb text differs from json.dumps spacing; the worker verifies raw bytes
