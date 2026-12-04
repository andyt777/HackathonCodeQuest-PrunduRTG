"""Domain events (the hook used by notifications/realtime) and chain participants."""

import asyncio

import pytest
from httpx import AsyncClient

from app.core import events
from app.core.db import SessionLocal
from app.tasks.models import Task
from app.tasks.participants import ChainRole, participants
from tests.helpers import encrypted_note
from tests.test_delegation import chain_team, delegate
from tests.test_task_flow import create_group_task, create_subtask, move


@pytest.fixture
def recorded():
    in_tx: list[events.Event] = []
    after: list[events.Event] = []

    @events.in_transaction
    async def _in(session, ev):
        in_tx.append(ev)

    @events.after_commit
    async def _after(ev):
        after.append(ev)

    yield in_tx, after
    # Remove only this fixture's handlers: the notifications listeners stay registered.
    events._in_tx.remove(_in)
    events._after.remove(_after)


async def settle():
    for _ in range(5):
        await asyncio.sleep(0)


async def test_full_flow_emits_events_in_order(client: AsyncClient, recorded):
    in_tx, after = recorded
    t = await chain_team(client)
    parent = await create_group_task(client, t)
    sub = await create_subtask(client, t, parent, t["mihai"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, t["mihai"], sub, status)
    await move(client, t["ana"], sub, "finalizat")
    await settle()

    types = [e.type for e in in_tx]
    assert types == [
        "task.assigned",  # Maria -> Ana (group task)
        "task.assigned",  # Ana -> Mihai (subtask)
        "task.accepted", "task.started", "task.submitted",
        "task.approved", "task.completed",
        "task.parent_completed",
    ]
    submitted = next(e for e in in_tx if e.type == "task.submitted")
    assert [str(u) for u in submitted.target_ids] == [t["ana"]["user_id"]], "goes to whoever delegated"
    assert [e.type for e in after] == types, "every committed event reaches the after-commit handlers"
    assert all("title" not in e.data and "description" not in e.data for e in in_tx), "no content in clear"


async def test_delegation_and_device_events(client: AsyncClient, recorded):
    in_tx, _ = recorded
    t = await chain_team(client)
    task = await create_group_task(client, t)
    in_tx.clear()
    await delegate(client, t["ana"], task, t["mihai"])
    ev = in_tx[-1]
    assert ev.type == "task.delegated" and [str(u) for u in ev.target_ids] == [t["mihai"]["user_id"]]
    assert ev.data["delegation_count"] == 1

    await client.post(f"/devices/{t['mihai']['device_id']}/revoke", headers=t["ana"]["headers"])
    assert in_tx[-1].type == "device.revoked" and [str(u) for u in in_tx[-1].target_ids] == [t["mihai"]["user_id"]]


async def test_rejected_action_emits_nothing(client: AsyncClient, recorded):
    in_tx, after = recorded
    t = await chain_team(client)
    task = await create_group_task(client, t)
    in_tx.clear()
    after.clear()
    # Mihai is not in the circle: the delegation is refused, nothing may be announced.
    r = await client.post(f"/tasks/{task['id']}/delegate",
                          json={"to_user_id": t["ioana"]["user_id"], "envelopes": []}, headers=t["mihai"]["headers"])
    assert r.status_code in (403, 422)
    await settle()
    assert in_tx == [] and after == []


async def test_participants_cover_the_whole_chain(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t)
    task = await delegate(client, t["ana"], task, t["mihai"])
    await move(client, t["mihai"], task, "refuzat", reason=encrypted_note())
    async with SessionLocal() as s:
        roles = await participants(s, await s.get(Task, task["id"]))
    by = {str(k): v for k, v in roles.items()}
    assert ChainRole.CREATOR in by[t["maria"]["user_id"]]
    assert {ChainRole.DELEGATOR, ChainRole.LEADER} <= by[t["ana"]["user_id"]]
    assert t["mihai"]["user_id"] not in by or ChainRole.EXECUTOR not in by[t["mihai"]["user_id"]]
