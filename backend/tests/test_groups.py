"""Groups and roles (criterion 6): manager creates groups and appoints leaders, leaders manage members."""

from httpx import AsyncClient

from tests.helpers import make_user


async def make_group(client: AsyncClient, manager: dict, leader: dict, members: list[dict], name: str | None = None) -> dict:
    import uuid

    resp = await client.post(
        "/groups",
        json={"name": name or f"Juridic-{uuid.uuid4().hex[:6]}", "leader_id": leader["user_id"],
              "member_ids": [m["user_id"] for m in members]},
        headers=manager["headers"],
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_manager_creates_group_and_leader_gets_role(client: AsyncClient):
    manager = await make_user(client, role="manager")
    ana = await make_user(client)
    mihai = await make_user(client)
    group = await make_group(client, manager, ana, [mihai])

    roles = {m["user_id"]: m["role_in_group"] for m in group["members"]}
    assert roles == {ana["user_id"]: "leader", mihai["user_id"]: "member"}
    me = (await client.get("/users/me", headers=ana["headers"])).json()
    assert me["role"] == "leader", "appointing a leader grants the leader role"


async def test_only_manager_creates_groups(client: AsyncClient):
    leader = await make_user(client, role="leader")
    resp = await client.post("/groups", json={"name": "Grup neautorizat", "leader_id": leader["user_id"]}, headers=leader["headers"])
    assert resp.status_code == 403


async def test_duplicate_group_name_is_conflict(client: AsyncClient):
    manager = await make_user(client, role="manager")
    ana = await make_user(client)
    g = await make_group(client, manager, ana, [])
    resp = await client.post("/groups", json={"name": g["name"], "leader_id": ana["user_id"]}, headers=manager["headers"])
    assert resp.status_code == 409


async def test_leader_manages_own_group_only(client: AsyncClient):
    manager = await make_user(client, role="manager")
    ana = await make_user(client)
    bogdan = await make_user(client)
    g_ana = await make_group(client, manager, ana, [])
    g_bogdan = await make_group(client, manager, bogdan, [])
    ioana = await make_user(client)

    ok = await client.post(f"/groups/{g_ana['id']}/members", json={"user_id": ioana["user_id"]}, headers=ana["headers"])
    assert ok.status_code == 200
    again = await client.post(f"/groups/{g_ana['id']}/members", json={"user_id": ioana["user_id"]}, headers=ana["headers"])
    assert again.status_code == 409
    other = await client.post(f"/groups/{g_bogdan['id']}/members", json={"user_id": ioana["user_id"]}, headers=ana["headers"])
    assert other.status_code == 403

    removed = await client.delete(f"/groups/{g_ana['id']}/members/{ioana['user_id']}", headers=ana["headers"])
    assert removed.status_code == 204
    no_leader_removal = await client.delete(f"/groups/{g_ana['id']}/members/{ana['user_id']}", headers=manager["headers"])
    assert no_leader_removal.status_code == 422


async def test_members_see_only_their_groups(client: AsyncClient):
    manager = await make_user(client, role="manager")
    ana = await make_user(client)
    mihai = await make_user(client)
    outsider = await make_user(client)
    g = await make_group(client, manager, ana, [mihai])

    assert g["id"] in {x["id"] for x in (await client.get("/groups", headers=mihai["headers"])).json()}
    assert g["id"] not in {x["id"] for x in (await client.get("/groups", headers=outsider["headers"])).json()}
    assert g["id"] in {x["id"] for x in (await client.get("/groups", headers=manager["headers"])).json()}


async def test_directory_hides_emails_from_non_managers(client: AsyncClient):
    manager = await make_user(client, role="manager")
    member = await make_user(client)
    assert all(e["email"] is None for e in (await client.get("/users", headers=member["headers"])).json())
    assert any(e["email"] for e in (await client.get("/users", headers=manager["headers"])).json())


async def test_leader_can_revoke_member_device_but_not_outsider(client: AsyncClient):
    manager = await make_user(client, role="manager")
    ana = await make_user(client)
    mihai = await make_user(client)
    outsider = await make_user(client)
    await make_group(client, manager, ana, [mihai])

    assert (await client.post(f"/devices/{mihai['device_id']}/revoke", headers=ana["headers"])).status_code == 200
    assert (await client.post(f"/devices/{outsider['device_id']}/revoke", headers=ana["headers"])).status_code == 403
