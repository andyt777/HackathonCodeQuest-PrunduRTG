"""Server-side AES-256-GCM sealing for data that an AI agent must process in clear.

Used for meeting transcripts and Scrib suggestions (spec §5, „Agenți AI și criptarea”):
Scrib is a trusted participant, so it sees the audio and the transcript; what it stores
is encrypted with a key that exists only in the environment of the process running Scrib,
never in the database. A database dump or backup therefore contains only ciphertext.

Format: nonce (12 bytes) || ciphertext+tag. The AAD binds each blob to its row, so a
ciphertext copied onto another row fails to decrypt.
"""

import base64
import binascii
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

NONCE_LEN = 12


class SealError(Exception):
    pass


class Sealer:
    def __init__(self, key: bytes) -> None:
        if len(key) != 32:
            raise ValueError("storage key must be 32 bytes (AES-256)")
        self._aead = AESGCM(key)

    @classmethod
    def from_b64(cls, value: str) -> "Sealer":
        try:
            return cls(base64.b64decode(value, validate=True))
        except (binascii.Error, ValueError) as exc:
            raise ValueError("storage key must be 32 random bytes, base64-encoded") from exc

    def seal(self, plaintext: bytes, aad: str) -> bytes:
        nonce = os.urandom(NONCE_LEN)
        return nonce + self._aead.encrypt(nonce, plaintext, aad.encode("utf-8"))

    def open(self, blob: bytes, aad: str) -> bytes:
        try:
            return self._aead.decrypt(blob[:NONCE_LEN], blob[NONCE_LEN:], aad.encode("utf-8"))
        except (InvalidTag, ValueError) as exc:
            raise SealError("ciphertext rejected (altered or wrong row)") from exc
