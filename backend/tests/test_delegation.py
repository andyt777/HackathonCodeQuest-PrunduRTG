"""Delegation rules (criterion 7), withdrawal and closing the circle (criterion 11, spec §5)."""

from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.helpers import envelope, make_user
from tests.test_groups import make_group
from tests.test_task_flow import create_group_task, move, setup_team


async def delegate(client: AsyncClient, who: dict, task: dict, to: dict, expect: int = 200, **extra) -> dict:
    body = {"to_user_id": to["user_id"], "envelopes": [envelope(to["user_id"], task.get("key_version", 1))], **extra}
    resp = await client.post(f"/tasks/{task['id']}/delegate", json=body, headers=who["headers"])
    assert resp.status_code == expect, resp.text
    return resp.json()


async def chain_team(client: AsyncClient) -> dict:
    team = await setup_team(client)
    team["bogdan"] = await make_user(client, clearance="secret")
    team["elena"] = await make_user(client, clearance="secret")
    for extra in ("bogdan", "elena"):
        await client.post(f"/groups/{team['group']['id']}/members", json={"user_id": team[extra]["user_id"]},
                          headers=team["maria"]["headers"])
    return team


async def test_delegation_chain_and_limit_of_three(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)  # Maria → Ana (initial assignment, not a delegation)
    task = await delegate(client, t["ana"], task, t["mihai"])  # 1
    assert task["delegation_count"] == 1 and task["status"] == "nou"
    await move(client, t["mihai"], task, "acceptat")
    task = await delegate(client, t["mihai"], task, t["ioana"])  # 2
    await move(client, t["ioana"], task, "acceptat")
    task = await delegate(client, t["ioana"], task, t["bogdan"])  # 3
    await move(client, t["bogdan"], task, "acceptat")

    err = await delegate(client, t["bogdan"], task, t["elena"], expect=409)
    assert err["error"]["code"] == "delegation_limit"
    assert "3 ori" in err["error"]["message"]

    chain = (await client.get(f"/tasks/{task['id']}", headers=t["bogdan"]["headers"])).json()["assignments"]
    assert [(a["assignee_id"], a["status"]) for a in chain] == [
        (t["ana"]["user_id"], "delegated"), (t["mihai"]["user_id"], "delegated"),
        (t["ioana"]["user_id"], "delegated"), (t["bogdan"]["user_id"], "accepted"),
    ]
    assert "delegate" not in (await client.get(f"/tasks/{task['id']}", headers=t["bogdan"]["headers"])).json()["allowed_actions"]


async def test_cannot_delegate_to_someone_who_already_received_it(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    await move(client, t["mihai"], task, "acceptat")
    for target in ("ana", "maria", "mihai"):  # previous delegator, creator, himself
        err = await delegate(client, t["mihai"], task, t[target], expect=409)
        assert err["error"]["message"] in ("Nu poți delega cuiva care a primit deja taskul.", "Nu îți poți delega singur taskul.")
    # Refusing does not make you eligible again either.
    task2 = await create_group_task(client, t)
    task2 = await delegate(client, t["ana"], task2, t["ioana"])
    await move(client, t["ioana"], task2, "refuzat", reason="QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=")
    err = await delegate(client, t["ana"], task2, t["ioana"], expect=409)
    assert err["error"]["code"] == "already_received"


async def test_delegation_requires_exact_envelopes_and_clearance(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t, classification="secret")
    wrong = {"to_user_id": t["mihai"]["user_id"], "envelopes": [envelope(t["bogdan"]["user_id"])]}
    r = await client.post(f"/tasks/{task['id']}/delegate", json=wrong, headers=t["ana"]["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_envelopes"
    err = await delegate(client, t["ana"], task, t["ioana"], expect=403)  # Ioana: confidential clearance
    assert "clearance" in err["error"]["message"]


async def test_only_holders_of_the_work_can_delegate(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    # Elena is not in the circle at all.
    r = await client.post(f"/tasks/{task['id']}/delegate",
                          json={"to_user_id": t["bogdan"]["user_id"], "envelopes": [envelope(t["bogdan"]["user_id"])]},
                          headers=t["elena"]["headers"])
    assert r.status_code == 403


async def test_delegate_to_group_gives_every_member_the_key(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    x, y = await make_user(client, clearance="secret"), await make_user(client, clearance="secret")
    other = await make_group(client, t["maria"], x, [y])
    body = {"to_group_id": other["id"], "envelopes": [envelope(x["user_id"]), envelope(y["user_id"])]}
    r = await client.post(f"/tasks/{task['id']}/delegate", json=body, headers=t["ana"]["headers"])
    assert r.status_code == 200, r.text
    assert {a["assignee_id"] for a in r.json()["assignments"] if a["status"] == "pending"} == {x["user_id"], y["user_id"]}
    for member in (x, y):
        assert (await client.get(f"/tasks/{task['id']}", headers=member["headers"])).status_code == 200
    # Missing one member's envelope is rejected.
    task2 = await create_group_task(client, t)
    r = await client.post(f"/tasks/{task2['id']}/delegate",
                          json={"to_group_id": other["id"], "envelopes": [envelope(x["user_id"])]}, headers=t["ana"]["headers"])
    assert r.status_code == 422


async def test_withdraw_unaccepted_delegation_gives_counter_and_key_back(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    aid = next(a["id"] for a in task["assignments"] if a["assignee_id"] == t["mihai"]["user_id"])
    r = await client.post(f"/tasks/{task['id']}/delegations/{aid}/withdraw", headers=t["ana"]["headers"])
    assert r.status_code == 200, r.text
    after = r.json()
    assert after["delegation_count"] == 0
    assert (await client.get(f"/tasks/{task['id']}", headers=t["mihai"]["headers"])).status_code == 403
    assert next(a for a in after["assignments"] if a["assignee_id"] == t["ana"]["user_id"])["status"] == "accepted"
    # Withdrawn people may be delegated to again.
    await delegate(client, t["ana"], after, t["mihai"])


async def test_cannot_withdraw_accepted_or_foreign_delegation(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    aid = next(a["id"] for a in task["assignments"] if a["assignee_id"] == t["mihai"]["user_id"])
    assert (await client.post(f"/tasks/{task['id']}/delegations/{aid}/withdraw", headers=t["maria"]["headers"])).status_code == 403
    await move(client, t["mihai"], task, "acceptat")
    assert (await client.post(f"/tasks/{task['id']}/delegations/{aid}/withdraw", headers=t["ana"]["headers"])).status_code == 403


async def finish_chain(client: AsyncClient, t: dict) -> dict:
    """Maria → Ana → Mihai → Ioana; Ioana does the work, Mihai (her delegator) approves."""
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    await move(client, t["mihai"], task, "acceptat")
    task = await delegate(client, t["mihai"], task, t["ioana"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, t["ioana"], task, status)
    return await move(client, t["mihai"], task, "finalizat")


async def test_closing_the_circle_cuts_off_intermediaries(client: AsyncClient):
    t = await chain_team(client)
    done = await finish_chain(client, t)
    ana_view = (await client.get(f"/tasks/{done['id']}", headers=t["ana"]["headers"])).json()
    assert "rekey" in ana_view["allowed_actions"]
    keep = {t["maria"]["user_id"], t["ana"]["user_id"], t["ioana"]["user_id"]}
    assert set(ana_view["rekey_recipients"]) == keep  # Mihai (intermediary) is not kept

    bad = {"key_version": 2, "title": done["title"], "description": done["description"],
           "envelopes": [envelope(u, 2) for u in keep | {t["mihai"]["user_id"]}]}
    assert (await client.post(f"/tasks/{done['id']}/rekey", json=bad, headers=t["ana"]["headers"])).status_code == 422

    body = {"key_version": 2, "title": done["title"], "description": done["description"],
            "envelopes": [envelope(u, 2) for u in keep]}
    r = await client.post(f"/tasks/{done['id']}/rekey", json=body, headers=t["ana"]["headers"])
    assert r.status_code == 200, r.text
    closed = r.json()
    assert closed["circle_closed"] is True and closed["key_version"] == 2
    assert set(closed["key_holders"]) == keep and t["mihai"]["user_id"] in closed["former_holders"]

    assert (await client.get(f"/tasks/{done['id']}", headers=t["mihai"]["headers"])).status_code == 403
    assert (await client.get(f"/tasks/{done['id']}", headers=t["ioana"]["headers"])).status_code == 200
    again = await client.post(f"/tasks/{done['id']}/rekey", json={**body, "key_version": 3}, headers=t["ana"]["headers"])
    assert again.status_code == 409


async def test_rekey_only_after_completion(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    body = {"key_version": 2, "title": task["title"], "description": task["description"],
            "envelopes": [envelope(t["maria"]["user_id"], 2), envelope(t["ana"]["user_id"], 2)]}
    r = await client.post(f"/tasks/{task['id']}/rekey", json=body, headers=t["maria"]["headers"])
    assert r.status_code in (403, 409)


async def test_delegator_reviews_the_delegated_work(client: AsyncClient):
    t = await chain_team(client)
    done = await finish_chain(client, t)
    assert done["status"] == "finalizat"


async def test_audit_records_delegations(client: AsyncClient, owner_engine: AsyncEngine):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    await delegate(client, t["ana"], task, t["mihai"])
    async with owner_engine.connect() as conn:
        n = (await conn.execute(text(
            "SELECT count(*) FROM audit_events WHERE action = 'task.delegate' AND resource_id = :i"), {"i": task["id"]}
        )).scalar()
    assert n == 1

