"""Device revocation and access control on device endpoints (IDOR)."""

from httpx import AsyncClient
from sqlalchemy import select

from app.audit.models import AuditEvent
from app.core.db import SessionLocal
from tests.helpers import PASSWORD, make_user


async def test_revoked_device_gets_401_device_revoked(client: AsyncClient):
    manager = await make_user(client, role="manager")
    mihai = await make_user(client)

    resp = await client.post(f"/devices/{mihai['device_id']}/revoke", headers=manager["headers"])
    assert resp.status_code == 200 and resp.json()["status"] == "revoked"

    # The still-unexpired access token stops working immediately.
    me = await client.get("/users/me", headers=mihai["headers"])
    assert me.status_code == 401 and me.json()["error"]["code"] == "device_revoked"
    # The refresh token is dead too.
    refresh = await client.post("/auth/refresh", json={"refresh_token": mihai["refresh_token"]})
    assert refresh.status_code == 401


async def test_relogin_after_revocation_creates_new_device(client: AsyncClient):
    manager = await make_user(client, role="manager")
    mihai = await make_user(client)
    await client.post(f"/devices/{mihai['device_id']}/revoke", headers=manager["headers"])
    resp = await client.post(
        "/auth/login",
        json={"email": mihai["email"], "auth_key": PASSWORD,
              "device": {"id": mihai["device_id"], "name": "Telefon", "model": "Pixel"}},
    )
    assert resp.status_code == 200
    assert resp.json()["device_id"] != mihai["device_id"]


async def test_member_cannot_revoke_someone_elses_device(client: AsyncClient):
    attacker = await make_user(client)
    victim = await make_user(client)
    resp = await client.post(f"/devices/{victim['device_id']}/revoke", headers=attacker["headers"])
    assert resp.status_code == 403
    # The victim is unaffected, and the attempt is in the audit log as a denial.
    assert (await client.get("/users/me", headers=victim["headers"])).status_code == 200
    async with SessionLocal() as s:
        last = await s.scalar(select(AuditEvent).order_by(AuditEvent.id.desc()).limit(1))
    assert last.action == "device.revoke" and last.decision == "deny"


async def test_member_can_revoke_own_device(client: AsyncClient):
    user = await make_user(client)
    resp = await client.post(f"/devices/{user['device_id']}/revoke", headers=user["headers"])
    assert resp.status_code == 200


async def test_member_lists_only_own_devices_manager_lists_all(client: AsyncClient):
    member = await make_user(client)
    other = await make_user(client)
    manager = await make_user(client, role="manager")

    mine = (await client.get("/devices", headers=member["headers"])).json()
    assert {d["user_id"] for d in mine} == {member["user_id"]}
    assert mine[0]["is_current"] is True

    everyone = (await client.get("/devices", headers=manager["headers"])).json()
    assert {member["user_id"], other["user_id"], manager["user_id"]} <= {d["user_id"] for d in everyone}


async def test_audit_verify_forbidden_for_members(client: AsyncClient):
    member = await make_user(client)
    assert (await client.get("/audit/verify", headers=member["headers"])).status_code == 403
