import base64
import os

import pytest

from worker.crypto import CryptoError, StaticKeyProvider, credential_aad, decrypt, encrypt


def provider(version: int = 1, keks: dict[int, bytes] | None = None) -> StaticKeyProvider:
    return StaticKeyProvider(keks or {1: os.urandom(32)}, version)


def test_roundtrip_and_fresh_dek_each_time() -> None:
    kp = provider()
    aad = credential_aad("cred-1")
    a, b = encrypt(b"secret", kp, aad), encrypt(b"secret", kp, aad)
    assert a.ciphertext != b.ciphertext and a.wrapped_dek != b.wrapped_dek
    assert decrypt(a, kp, aad) == b"secret"
    assert b"secret" not in a.ciphertext


def test_bound_to_row() -> None:
    kp = provider()
    enc = encrypt(b"secret", kp, credential_aad("cred-1"))
    with pytest.raises(CryptoError):
        decrypt(enc, kp, credential_aad("cred-2"))


def test_rotation_keeps_old_versions_readable() -> None:
    k1, k2 = os.urandom(32), os.urandom(32)
    old = encrypt(b"s", StaticKeyProvider({1: k1}, 1), b"x")
    rotated = StaticKeyProvider({1: k1, 2: k2}, 2)
    assert decrypt(old, rotated, b"x") == b"s"
    assert encrypt(b"s", rotated, b"x").kek_version == 2


def test_wrong_kek_fails_without_leaking() -> None:
    enc = encrypt(b"s", provider(), b"x")
    with pytest.raises(CryptoError) as e:
        decrypt(enc, provider(), b"x")
    assert "s" not in str(e.value).split()


def test_from_env() -> None:
    key = base64.b64encode(os.urandom(32)).decode()
    kp = StaticKeyProvider.from_env({"KEK_V1": key, "KEK_CURRENT_VERSION": "1"})
    assert kp.current_version == 1
    with pytest.raises(CryptoError):
        StaticKeyProvider.from_env({"KEK_V1": key})
    with pytest.raises(CryptoError):
        StaticKeyProvider.from_env({"KEK_V1": base64.b64encode(b"short").decode(), "KEK_CURRENT_VERSION": "1"})
