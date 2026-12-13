import io
import json

from worker import logs


def test_only_allowed_fields_and_safe_values() -> None:
    buf = io.StringIO()
    logs.set_stream(buf)
    try:
        logs.log_event(
            "sync_link",
            outcome="ok",
            readings=288,
            account="cp-01",
            token="synthetic-" + "x" * 30,  # not allowed
            error_code="Bearer abc DEF",  # unsafe value
            mg_dl=123,  # not allowed
            email="someone@example.test",  # not allowed
            reason="x" * 200,  # too long
            ok=True,
        )
    finally:
        logs.set_stream(__import__("sys").stdout)
    rec = json.loads(buf.getvalue())
    assert set(rec) == {"event", "outcome", "readings", "account", "ok", "ts"}


def test_negative_or_huge_ints_dropped() -> None:
    assert logs.sanitize({"readings": -1, "events": 10**9, "links": True}) == {}
