"""Envelope encryption for CareLink tokens (ADR-0010).

Each secret gets its own random DEK (AES-256-GCM). The DEK is wrapped with the
KEK (AES-256-GCM) of the current kek_version. The KEK lives only in the Vercel
project "worker" (env vars KEK_V<n>, KEK_CURRENT_VERSION).
"""

from __future__ import annotations

import base64
import os
from dataclasses import dataclass, field
from typing import Protocol

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

NONCE_BYTES = 12
KEY_BYTES = 32


class CryptoError(RuntimeError):
    pass


class KeyProvider(Protocol):
    """Swap for a KMS-backed provider without touching the schema (ADR-0010)."""

    @property
    def current_version(self) -> int: ...

    def wrap(self, dek: bytes, aad: bytes) -> tuple[bytes, int]: ...

    def unwrap(self, wrapped: bytes, kek_version: int, aad: bytes) -> bytes: ...


class StaticKeyProvider:
    def __init__(self, keks: dict[int, bytes], current_version: int) -> None:
        if current_version not in keks:
            raise CryptoError("current KEK version is not configured")
        for key in keks.values():
            if len(key) != KEY_BYTES:
                raise CryptoError("KEK must be 32 bytes")
        self._keks = dict(keks)
        self._current = current_version

    @classmethod
    def from_env(cls, environ: dict[str, str] | None = None) -> StaticKeyProvider:
        env = dict(os.environ if environ is None else environ)
        try:
            current = int(env.get("KEK_CURRENT_VERSION", ""))
        except ValueError:
            raise CryptoError("KEK_CURRENT_VERSION is missing or invalid") from None
        keks: dict[int, bytes] = {}
        for name, value in env.items():
            if name.startswith("KEK_V") and name[5:].isdigit():
                try:
                    keks[int(name[5:])] = base64.b64decode(value, validate=True)
                except ValueError:
                    raise CryptoError(f"{name} is not valid base64") from None
        return cls(keks, current)

    @property
    def current_version(self) -> int:
        return self._current

    @staticmethod
    def _aad(aad: bytes, version: int) -> bytes:
        return b"cd:dek:v" + str(version).encode() + b":" + aad

    def wrap(self, dek: bytes, aad: bytes) -> tuple[bytes, int]:
        nonce = os.urandom(NONCE_BYTES)
        ct = AESGCM(self._keks[self._current]).encrypt(nonce, dek, self._aad(aad, self._current))
        return nonce + ct, self._current

    def unwrap(self, wrapped: bytes, kek_version: int, aad: bytes) -> bytes:
        key = self._keks.get(kek_version)
        if key is None:
            raise CryptoError("KEK version not available")
        try:
            return AESGCM(key).decrypt(wrapped[:NONCE_BYTES], wrapped[NONCE_BYTES:], self._aad(aad, kek_version))
        except (InvalidTag, ValueError):
            raise CryptoError("could not unwrap DEK") from None


@dataclass(frozen=True)
class EncryptedSecret:
    ciphertext: bytes = field(repr=False)
    nonce: bytes = field(repr=False)
    wrapped_dek: bytes = field(repr=False)
    kek_version: int


def credential_aad(credential_id: str) -> bytes:
    """Binds a ciphertext to its row: a blob copied to another row will not decrypt."""
    return b"cd:cred:" + credential_id.encode()


def encrypt(plaintext: bytes, keys: KeyProvider, aad: bytes) -> EncryptedSecret:
    dek = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(NONCE_BYTES)
    ciphertext = AESGCM(dek).encrypt(nonce, plaintext, aad)
    wrapped, version = keys.wrap(dek, aad)
    return EncryptedSecret(ciphertext=ciphertext, nonce=nonce, wrapped_dek=wrapped, kek_version=version)


def decrypt(secret: EncryptedSecret, keys: KeyProvider, aad: bytes) -> bytes:
    dek = keys.unwrap(secret.wrapped_dek, secret.kek_version, aad)
    try:
        return AESGCM(dek).decrypt(secret.nonce, secret.ciphertext, aad)
    except (InvalidTag, ValueError):
        raise CryptoError("could not decrypt secret") from None
