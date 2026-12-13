from worker import hmac_auth

SECRET = b"synthetic-secret"


def test_roundtrip() -> None:
    sig = hmac_auth.sign(b'{"reason": "cron"}', SECRET, t=1_000_000)
    assert hmac_auth.verify(sig, b'{"reason": "cron"}', SECRET, now=1_000_100)


def test_rejects_tampered_body_wrong_secret_and_replay() -> None:
    sig = hmac_auth.sign(b"{}", SECRET, t=1_000_000)
    assert not hmac_auth.verify(sig, b"{ }", SECRET, now=1_000_000)
    assert not hmac_auth.verify(sig, b"{}", b"other", now=1_000_000)
    assert not hmac_auth.verify(sig, b"{}", SECRET, now=1_000_000 + 301)
    assert not hmac_auth.verify(sig, b"{}", SECRET, now=1_000_000 - 301)


def test_rejects_garbage() -> None:
    for header in (None, "", "t=abc,v1=00", "v1=" + "0" * 64, "t=1,v1=zz"):
        assert not hmac_auth.verify(header, b"{}", SECRET, now=1)


def test_matches_sql_signature_format() -> None:
    # private.sign_sync_body() in SQL produces the same string (checked in the db test too).
    sig = hmac_auth.sign(b"body", SECRET, t=42)
    assert sig.startswith("t=42,v1=") and len(sig.split("v1=")[1]) == 64
