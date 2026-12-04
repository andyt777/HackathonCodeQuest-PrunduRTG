"""Registration, login, refresh rotation, logout and profile endpoints."""

import base64

from httpx import AsyncClient

from tests.helpers import PASSWORD, auth, make_user, register_payload

WRONG_KEY = "d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3c="


async def test_register_returns_tokens_and_stores_public_keys(client: AsyncClient):
    payload = register_payload()
    resp = await client.post("/auth/register", json=payload)
    assert resp.status_code == 201
    data = resp.json()
    assert data["token_type"] == "bearer" and data["expires_in"] == 15 * 60

    me = await client.get("/users/me", headers=auth(data["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == payload["email"]
    assert me.json()["role"] == "member" and me.json()["clearance"] == "nesecret"

    keys = await client.get(f"/users/{data['user_id']}/public-keys", headers=auth(data["access_token"]))
    assert keys.json()["sign"] == payload["public_keys"]["sign"]
    assert keys.json()["mlkem"] == payload["public_keys"]["mlkem"]


async def test_register_never_returns_password_or_hash(client: AsyncClient):
    resp = await client.post("/auth/register", json=register_payload())
    me = await client.get("/users/me", headers=auth(resp.json()["access_token"]))
    body = me.text.lower()
    assert "password" not in body and "argon2" not in body


async def test_register_duplicate_email_is_conflict(client: AsyncClient):
    payload = register_payload()
    assert (await client.post("/auth/register", json=payload)).status_code == 201
    payload["email"] = payload["email"].upper()  # emails are case-insensitive
    resp = await client.post("/auth/register", json=payload)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "email_taken"


async def test_register_rejects_plain_password_instead_of_auth_key(client: AsyncClient):
    """The server must never receive the password itself – only the 32-byte derived key."""
    payload = register_payload()
    payload["auth_key"] = base64.b64encode(b"parola-mea-in-clar").decode()
    assert (await client.post("/auth/register", json=payload)).status_code == 422
    payload = register_payload()
    del payload["auth_key"]
    payload["password"] = "parola-mea-in-clar-123"
    assert (await client.post("/auth/register", json=payload)).status_code == 422


async def test_prelogin_returns_real_salt_and_fake_stable_salt_for_unknown(client: AsyncClient):
    payload = register_payload()
    await client.post("/auth/register", json=payload)
    real = (await client.post("/auth/prelogin", json={"email": payload["email"]})).json()
    assert real["salt"] == payload["key_backup"]["salt"]
    assert real["kdf"] == "PBKDF2-HMAC-SHA256" and real["iterations"] == 600_000

    fake1 = (await client.post("/auth/prelogin", json={"email": "nu-exista@test.ro"})).json()
    fake2 = (await client.post("/auth/prelogin", json={"email": "nu-exista@test.ro"})).json()
    assert fake1 == fake2, "same answer every time, so the fake is indistinguishable from a real account"
    assert len(base64.b64decode(fake1["salt"])) == 16


async def test_register_rejects_wrong_key_sizes(client: AsyncClient):
    payload = register_payload()
    payload["public_keys"]["mlkem"] = base64.b64encode(b"x" * 100).decode()  # not 1184 bytes
    assert (await client.post("/auth/register", json=payload)).status_code == 422
    payload = register_payload()
    payload["public_keys"]["sign"] = "nu-e-base64!!"
    assert (await client.post("/auth/register", json=payload)).status_code == 422


async def test_login_success_and_wrong_password(client: AsyncClient):
    user = await make_user(client)
    ok = await client.post(
        "/auth/login",
        json={"email": user["email"], "auth_key": PASSWORD, "device": {"name": "Tabletă", "model": "Tab S9"}},
    )
    assert ok.status_code == 200
    assert ok.json()["device_id"] != user["device_id"]  # new device registered

    bad = await client.post(
        "/auth/login", json={"email": user["email"], "auth_key": WRONG_KEY, "device": {"name": "x", "model": "y"}}
    )
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "invalid_credentials"


async def test_login_unknown_email_same_error_as_wrong_password(client: AsyncClient):
    resp = await client.post(
        "/auth/login", json={"email": "nimeni@test.ro", "auth_key": PASSWORD, "device": {"name": "x", "model": "y"}}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["message"] == "Email sau parolă greșite."


async def test_login_reuses_known_device(client: AsyncClient):
    user = await make_user(client)
    resp = await client.post(
        "/auth/login",
        json={"email": user["email"], "auth_key": PASSWORD,
              "device": {"id": user["device_id"], "name": "Telefon test", "model": "Pixel 8"}},
    )
    assert resp.json()["device_id"] == user["device_id"]


async def test_refresh_rotates_token(client: AsyncClient):
    user = await make_user(client)
    first = await client.post("/auth/refresh", json={"refresh_token": user["refresh_token"]})
    assert first.status_code == 200
    new = first.json()
    assert new["refresh_token"] != user["refresh_token"]
    assert (await client.get("/users/me", headers=auth(new["access_token"]))).status_code == 200


async def test_refresh_token_reuse_kills_device_session(client: AsyncClient):
    user = await make_user(client)
    rotated = (await client.post("/auth/refresh", json={"refresh_token": user["refresh_token"]})).json()

    # Attacker replays the old (already rotated) token.
    replay = await client.post("/auth/refresh", json={"refresh_token": user["refresh_token"]})
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "token_reused"

    # The legitimate new refresh token is revoked too: the whole device session is closed.
    after = await client.post("/auth/refresh", json={"refresh_token": rotated["refresh_token"]})
    assert after.status_code == 401
    # ...and so is the access token issued at rotation (it may be in the attacker's hands).
    me = await client.get("/users/me", headers=auth(rotated["access_token"]))
    assert me.status_code == 401


async def test_relogin_on_same_device_invalidates_old_refresh_token(client: AsyncClient):
    user = await make_user(client)
    await client.post(
        "/auth/login",
        json={"email": user["email"], "auth_key": PASSWORD,
              "device": {"id": user["device_id"], "name": "Telefon test", "model": "Pixel 8"}},
    )
    old = await client.post("/auth/refresh", json={"refresh_token": user["refresh_token"]})
    assert old.status_code == 401


async def test_logout_invalidates_access_and_refresh(client: AsyncClient):
    user = await make_user(client)
    assert (await client.post("/auth/logout", headers=user["headers"])).status_code == 204
    me = await client.get("/users/me", headers=user["headers"])
    assert me.status_code == 401 and me.json()["error"]["code"] == "signed_out"
    assert (await client.post("/auth/refresh", json={"refresh_token": user["refresh_token"]})).status_code == 401


async def test_key_backup_only_for_self(client: AsyncClient):
    user = await make_user(client)
    resp = await client.get("/users/me/key-backup", headers=user["headers"])
    assert resp.status_code == 200
    assert base64.b64decode(resp.json()["salt"]) and len(base64.b64decode(resp.json()["salt"])) == 16
