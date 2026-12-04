"""Findings of the E4 security audit, each pinned by a test."""

from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.helpers import envelope, task_body
from tests.test_delegation import chain_team, delegate, finish_chain
from tests.test_task_flow import create_group_task, move


async def test_intermediary_cannot_close_the_circle(client: AsyncClient):
    """H1: Mihai delegated and approved, but he loses access – he must not generate the new key."""
    t = await chain_team(client)
    done = await finish_chain(client, t)
    mihai_view = (await client.get(f"/tasks/{done['id']}", headers=t["mihai"]["headers"])).json()
    assert "rekey" not in mihai_view["allowed_actions"]
    keep = {t["maria"]["user_id"], t["ana"]["user_id"], t["ioana"]["user_id"]}
    body = {"key_version": 2, "title": done["title"], "description": done["description"],
            "envelopes": [envelope(u, 2) for u in keep]}
    r = await client.post(f"/tasks/{done['id']}/rekey", json=body, headers=t["mihai"]["headers"])
    assert r.status_code == 403


async def test_partial_group_withdrawal_does_not_reset_the_counter(client: AsyncClient):
    """H2: withdrawing one member of a group delegation after another accepted keeps the count."""
    t = await chain_team(client)
    task = await create_group_task(client, t)
    from tests.helpers import make_user
    from tests.test_groups import make_group

    x, y = await make_user(client, clearance="secret"), await make_user(client, clearance="secret")
    other = await make_group(client, t["maria"], x, [y])
    r = await client.post(f"/tasks/{task['id']}/delegate",
                          json={"to_group_id": other["id"], "envelopes": [envelope(x["user_id"]), envelope(y["user_id"])]},
                          headers=t["ana"]["headers"])
    task = r.json()
    await move(client, x, task, "acceptat")
    y_aid = next(a["id"] for a in task["assignments"] if a["assignee_id"] == y["user_id"])
    after = (await client.post(f"/tasks/{task['id']}/delegations/{y_aid}/withdraw", headers=t["ana"]["headers"])).json()
    assert after["delegation_count"] == 1
    assert next(a for a in after["assignments"] if a["assignee_id"] == t["ana"]["user_id"])["status"] == "delegated"


async def test_initial_assignment_cannot_be_withdrawn(client: AsyncClient):
    """L2: Maria cannot 'withdraw' the creation assignment to strip the leader's key."""
    t = await chain_team(client)
    task = await create_group_task(client, t)
    aid = task["assignments"][0]["id"]
    r = await client.post(f"/tasks/{task['id']}/delegations/{aid}/withdraw", headers=t["maria"]["headers"])
    assert r.status_code == 403


async def test_proposal_approval_only_for_the_recommended_person(client: AsyncClient):
    """L1: a proposal id cannot be used to delegate to someone else."""
    t = await chain_team(client)
    ana = t["ana"]
    created = (await client.post("/tasks", json=task_body(ana["user_id"]), headers=ana["headers"])).json()
    await client.post("/dispatch/letters", json={"task_ids": [created["id"]]}, headers=ana["headers"])
    proposal = (await client.get("/dispatch/proposals", headers=ana["headers"])).json()[0]
    best = proposal["ranking"]["best"]["user"]["id"]
    other = next(u for u in (t["mihai"]["user_id"], t["bogdan"]["user_id"]) if u != best)
    r = await client.post(f"/tasks/{created['id']}/delegate",
                          json={"to_user_id": other, "envelopes": [envelope(other)], "proposal_id": proposal["id"]},
                          headers=ana["headers"])
    assert r.status_code == 409


async def test_members_cannot_see_the_dispatcher_ranking(client: AsyncClient):
    """M4: colleagues' load and skills are for managers and leaders only."""
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    r = await client.get(f"/tasks/{task['id']}/delegation-candidates", headers=t["mihai"]["headers"])
    assert r.status_code == 403


async def test_suspended_executor_does_not_get_the_new_key(client: AsyncClient, owner_engine: AsyncEngine):
    """M1: rekey recipients are re-checked for eligibility."""
    t = await chain_team(client)
    done = await finish_chain(client, t)
    async with owner_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET status = 'disabled' WHERE id = :u"), {"u": t["ioana"]["user_id"]})
    view = (await client.get(f"/tasks/{done['id']}", headers=t["ana"]["headers"])).json()
    assert t["ioana"]["user_id"] not in view["rekey_recipients"]


async def test_creator_keeps_the_right_to_review(client: AsyncClient):
    """M2: the creator of an ungrouped task still approves after delegating it away."""
    t = await chain_team(client)
    ana = t["ana"]
    created = (await client.post("/tasks", json=task_body(ana["user_id"]), headers=ana["headers"])).json()
    task = await delegate(client, ana, created, t["mihai"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, t["mihai"], task, status)
    assert (await move(client, ana, task, "finalizat"))["status"] == "finalizat"
