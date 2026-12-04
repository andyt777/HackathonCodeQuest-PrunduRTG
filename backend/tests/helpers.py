"""Test helpers (kept out of conftest.py so they can be imported without side effects)."""

import base64
import secrets
import uuid

from httpx import AsyncClient
from sqlalchemy import update

from app.core.db import SessionLocal
from app.users.models import User

# Stand-in for the key the phone derives from the password (PBKDF2 -> HKDF). Tests don't need
# the real derivation: the server only ever sees this 32-byte value.
AUTH_KEY = base64.b64encode(b"k" * 32).decode()
PASSWORD = AUTH_KEY  # backwards-compatible name used by older tests


def b64(n: int, prefix: bytes = b"") -> str:
    return base64.b64encode(prefix + secrets.token_bytes(n - len(prefix))).decode()


def register_payload(email: str | None = None, **overrides) -> dict:
    payload = {
        "name": "Utilizator Test",
        "email": email or f"user-{uuid.uuid4().hex[:10]}@test.ro",
        "auth_key": AUTH_KEY,
        "device": {"name": "Telefon test", "model": "Pixel 8"},
        "public_keys": {"ecdh": b64(65, b"\x04"), "mlkem": b64(1184), "sign": b64(32)},
        "key_backup": {"ciphertext": b64(256), "salt": b64(16)},
    }
    payload.update(overrides)
    return payload


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def make_user(client: AsyncClient, role: str = "member", clearance: str | None = None) -> dict:
    """Register a user through the API, then (if needed) set role/clearance directly in the DB."""
    payload = register_payload()
    resp = await client.post("/auth/register", json=payload)
    assert resp.status_code == 201, resp.text
    data = resp.json()
    values: dict = {}
    if role != "member":
        values["role"] = role
    if clearance:
        values["clearance"] = clearance
    if values:
        async with SessionLocal() as s:
            await s.execute(update(User).where(User.id == uuid.UUID(data["user_id"])).values(**values))
            await s.commit()
    return {**data, "email": payload["email"], "auth_key": AUTH_KEY, "headers": auth(data["access_token"])}


def envelope(user_id: str, key_version: int = 1) -> dict:
    """A structurally valid key envelope (the server cannot – and does not – check the crypto)."""
    return {
        "user_id": user_id, "key_version": key_version, "ephemeral_pub": b64(65, b""),
        "mlkem_ciphertext": b64(1088), "nonce": b64(12), "ciphertext": b64(48),
    }


def task_body(*recipients: str, **overrides) -> dict:
    body = {
        "id": str(uuid.uuid4()), "classification": "confidential", "priority": "normala",
        "title": b64(12 + 30 + 16), "description": b64(12 + 200 + 16),
        "envelopes": [envelope(r) for r in recipients],
    }
    body.update(overrides)
    return body


def encrypted_note() -> str:
    return b64(12 + 20 + 16)
