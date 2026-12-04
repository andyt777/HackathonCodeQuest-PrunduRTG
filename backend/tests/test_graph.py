"""Pânza: the team web and the circle of a task."""

from httpx import AsyncClient

from tests.test_delegation import chain_team, delegate, finish_chain
from tests.test_task_flow import create_group_task


async def test_team_web_nodes_and_delegation_threads(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    await delegate(client, t["ana"], task, t["mihai"])

    web = (await client.get("/graph", headers=t["ana"]["headers"])).json()
    ids = {n["user"]["id"] for n in web["nodes"]}
    assert {t["ana"]["user_id"], t["mihai"]["user_id"], t["ioana"]["user_id"]} <= ids
    node = next(n for n in web["nodes"] if n["user"]["id"] == t["mihai"]["user_id"])
    assert node["fingerprint"] and node["fingerprint"].count("·") == 2
    assert node["active_tasks"] == 1  # leaders see workload
    assert {"from": t["ana"]["user_id"], "to": t["mihai"]["user_id"], "count": 1} in web["edges"]


async def test_members_do_not_see_colleagues_workload(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    await delegate(client, t["ana"], task, t["mihai"])
    web = (await client.get("/graph", headers=t["ioana"]["headers"])).json()
    assert all(n["active_tasks"] == 0 and n["approval_rate"] is None for n in web["nodes"])
    assert web["edges"] == [], "Ioana holds no key of that task, so its threads are not shown to her"


async def test_task_circle_after_closing(client: AsyncClient):
    t = await chain_team(client)
    done = await finish_chain(client, t)
    circle = (await client.get(f"/graph?task_id={done['id']}", headers=t["ana"]["headers"])).json()
    assert [n["status"] for n in circle["chain"]] == ["creator", "delegated", "delegated", "accepted"]
    assert circle["delegation_count"] == 2 and circle["delegation_limit"] == 3
    outsider = (await client.get(f"/graph?task_id={done['id']}", headers=t["bogdan"]["headers"]))
    assert outsider.status_code == 403
