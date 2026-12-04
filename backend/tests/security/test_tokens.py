"""Attacks on access tokens: expiry, forgery, algorithm confusion, missing token."""

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from httpx import AsyncClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.core.security import create_access_token
from tests.helpers import auth, make_user


async def test_missing_token_is_401(client: AsyncClient):
    resp = await client.get("/users/me")
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "token_missing"


async def test_expired_token_is_401(client: AsyncClient):
    user = await make_user(client)
    old = create_access_token(
        uuid.UUID(user["user_id"]), uuid.UUID(user["device_id"]), now=datetime.now(UTC) - timedelta(hours=1)
    )
    resp = await client.get("/users/me", headers=auth(old))
    assert resp.status_code == 401 and resp.json()["error"]["code"] == "token_invalid"


async def test_token_signed_with_other_secret_is_401(client: AsyncClient):
    user = await make_user(client)
    forged = jwt.encode(
        {"iss": "reteaua", "sub": user["user_id"], "did": user["device_id"], "typ": "access",
         "iat": datetime.now(UTC), "exp": datetime.now(UTC) + timedelta(minutes=5)},
        "x" * 64, algorithm="HS256",
    )
    assert (await client.get("/users/me", headers=auth(forged))).status_code == 401


async def test_alg_none_token_is_401(client: AsyncClient):
    user = await make_user(client)
    unsigned = jwt.encode(
        {"iss": "reteaua", "sub": user["user_id"], "did": user["device_id"], "typ": "access",
         "iat": datetime.now(UTC), "exp": datetime.now(UTC) + timedelta(minutes=5)},
        key=None, algorithm="none",
    )
    assert (await client.get("/users/me", headers=auth(unsigned))).status_code == 401


async def test_token_for_someone_elses_device_is_401(client: AsyncClient):
    """A token that pairs user A with device B (forged claim) must not work."""
    a = await make_user(client)
    b = await make_user(client)
    mixed = create_access_token(uuid.UUID(a["user_id"]), uuid.UUID(b["device_id"]))
    assert (await client.get("/users/me", headers=auth(mixed))).status_code == 401


async def test_jwt_secret_is_long():
    assert len(get_settings().require_jwt_secret()) >= 32


@pytest.mark.parametrize("secret", ["CHANGE_ME_TO_A_LONG_RANDOM_VALUE_OF_64_CHARS", "a" * 64, "short"])
def test_placeholder_or_weak_jwt_secret_is_rejected(secret: str):
    with pytest.raises(ValidationError):
        Settings(jwt_secret=secret)
