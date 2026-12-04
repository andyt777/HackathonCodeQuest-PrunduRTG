"""Notifications (criterion 9): who is told what, role-adapted bodies, read receipts,
privacy of the bodies, push only after commit, deadline warnings, device revocation."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import select, update

from app.auth.models import Device
from app.core import events
from app.core.db import SessionLocal
from app.notifications import service as notifications
from app.notifications.models import Notification
from app.realtime.hub import CLOSE, hub
from app.tasks.models import Task
from app.users.models import User
from tests.helpers import encrypted_note, make_user, task_body
from tests.test_task_flow import create_group_task, create_subtask, move, setup_team

NAMES = {"maria": "Maria Pop", "ana": "Ana Popescu", "mihai": "Mihai Ionescu", "ioana": "Ioana Radu"}


async def named_team(client: AsyncClient) -> dict:
    team = await setup_team(client)
    async with SessionLocal() as s:
        for key, name in NAMES.items():
            await s.execute(update(User).where(User.id == uuid.UUID(team[key]["user_id"])).values(name=name))
        await s.commit()
    return team


def uid(user: dict) -> uuid.UUID:
    return uuid.UUID(user["user_id"])


async def inbox(client: AsyncClient, user: dict, **params) -> list[dict]:
    resp = await client.get("/notifications", params=params, headers=user["headers"])
    assert resp.status_code == 200, resp.text
    return resp.json()


async def subtask_due(client: AsyncClient, team: dict, parent: dict, assignee: dict, deadline: str) -> dict:
    body = task_body(team["ana"]["user_id"], assignee["user_id"], assignee_id=assignee["user_id"],
                     classification=parent["classification"], deadline=deadline)
    resp = await client.post(f"/tasks/{parent['id']}/subtasks", json=body, headers=team["ana"]["headers"])
    assert resp.status_code == 201, resp.text
    return resp.json()


async def drain(conn) -> list[dict]:
    # Pushes leave from an after-commit task: let the event loop run it first.
    for _ in range(20):
        await asyncio.sleep(0)
    out = []
    while not conn.queue.empty():
        out.append(conn.queue.get_nowait())
    return out


async def pushed(conn, kind: str = "notification.new") -> list[dict]:
    return [m for m in await drain(conn) if isinstance(m, dict) and m.get("type") == kind]


async def test_chain_is_notified_with_role_messages_and_receipts(client: AsyncClient):
    team = await named_team(client)
    conns = {k: hub.register(uid(team[k]), uuid.uuid4()) for k in NAMES}
    try:
        parent = await create_group_task(client, team)
        assert [n["notification"]["body"] for n in await pushed(conns["ana"])] == ["Ai primit un task nou de la Maria"]

        s1 = await create_subtask(client, team, parent, team["mihai"])
        s2 = await create_subtask(client, team, parent, team["ioana"])
        got = await pushed(conns["mihai"])
        assert len(got) == 1 and got[0]["notification"]["type"] == "task.assigned"
        assert got[0]["notification"]["task_id"] == s1["id"]
        assert got[0]["notification"]["actor"]["name"] == "Ana Popescu"

        await move(client, team["mihai"], s1, "acceptat")
        assert [n["notification"]["body"] for n in await pushed(conns["ana"])] == ["Mihai a acceptat taskul delegat de tine"]
        await move(client, team["mihai"], s1, "in_lucru")
        assert await pushed(conns["ana"]) == []  # starting work is not news
        await move(client, team["mihai"], s1, "in_revizuire", result=encrypted_note())
        # Ana is both the delegator and the group leader: one notification, not two.
        assert [n["notification"]["body"] for n in await pushed(conns["ana"])] == ["Mihai a trimis rezultatul la revizuire"]

        await move(client, team["ana"], s1, "finalizat")
        mihai_new = await pushed(conns["mihai"])
        assert [(n["notification"]["type"], n["notification"]["body"]) for n in mihai_new] == [
            ("task.approved", "Taskul tău a fost aprobat de Ana")
        ]
        assert await pushed(conns["ana"]) == []  # the approver is not pushed their own action

        # ...but keeps a copy, already read, carrying the read receipts.
        ana_copy = next(n for n in await inbox(client, team["ana"]) if n["task_id"] == s1["id"] and n["type"] == "task.completed")
        assert ana_copy["body"] == "Taskul delegat de tine lui Mihai e finalizat"
        assert ana_copy["read_at"] is not None
        assert [(r["user"]["name"], r["read_at"]) for r in ana_copy["receipts"]] == [("Mihai Ionescu", None)]

        # Mihai reads it -> Ana sees the receipt, live and in the list.
        mine = next(n for n in await inbox(client, team["mihai"]) if n["type"] == "task.approved")
        assert mine["receipts"] is None
        assert (await client.post(f"/notifications/{mine['id']}/read", headers=team["mihai"]["headers"])).status_code == 204
        receipt = await pushed(conns["ana"], "notification.receipt")
        assert len(receipt) == 1 and receipt[0]["user_id"] == team["mihai"]["user_id"]
        ana_copy = next(n for n in await inbox(client, team["ana"]) if n["id"] == ana_copy["id"])
        assert ana_copy["receipts"][0]["read_at"] is not None

        # Last subtask approved -> the parent closes and the whole tree hears about it.
        for status in ("acceptat", "in_lucru", "in_revizuire"):
            await move(client, team["ioana"], s2, status)
        await drain(conns["ana"])
        await move(client, team["ana"], s2, "finalizat")
        for key in ("maria", "mihai", "ioana"):
            types = [n["notification"]["type"] for n in await pushed(conns[key])]
            assert "task.parent_completed" in types, (key, types)
        maria_copy = next(n for n in await inbox(client, team["maria"]) if n["type"] == "task.parent_completed")
        assert maria_copy["task_id"] == parent["id"] and maria_copy["actor"] is None
        assert {r["user"]["name"] for r in maria_copy["receipts"]} == {"Ana Popescu", "Mihai Ionescu", "Ioana Radu"}
    finally:
        for c in conns.values():
            hub.unregister(c)


async def test_refusal_notifies_the_delegator(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    await move(client, team["mihai"], sub, "refuzat", reason=encrypted_note())
    refused = [n for n in await inbox(client, team["ana"]) if n["type"] == "task.refused"]
    assert [n["body"] for n in refused] == ["Mihai a refuzat taskul delegat de tine"]
    assert refused[0]["task_id"] == sub["id"]


async def test_bodies_never_carry_task_content(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    async with SessionLocal() as s:
        task = await s.get(Task, uuid.UUID(sub["id"]))
        secrets_ = [task.encrypted_title.hex(), task.encrypted_description.hex()]
        rows = (await s.scalars(select(Notification))).all()
    for row in rows:
        assert all(x not in row.body for x in secrets_)
        assert len(row.body) <= 120


async def test_each_user_sees_and_marks_only_their_own(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    await create_subtask(client, team, parent, team["mihai"])
    await create_subtask(client, team, parent, team["ioana"])

    ana_rows = await inbox(client, team["ana"])
    mihai_rows = await inbox(client, team["mihai"])
    assert ana_rows and mihai_rows and not {n["id"] for n in ana_rows} & {n["id"] for n in mihai_rows}

    # Someone else's notification: 404, indistinguishable from a missing one, and still unread.
    resp = await client.post(f"/notifications/{ana_rows[0]['id']}/read", headers=team["mihai"]["headers"])
    assert resp.status_code == 404
    assert (await client.post(f"/notifications/{uuid.uuid4()}/read", headers=team["mihai"]["headers"])).status_code == 404
    assert (await inbox(client, team["ana"]))[0]["read_at"] is None

    assert (await client.post("/notifications/read-all", headers=team["mihai"]["headers"])).json() == {"updated": 1}
    assert (await client.post("/notifications/read-all", headers=team["mihai"]["headers"])).json() == {"updated": 0}
    assert all(n["read_at"] for n in await inbox(client, team["mihai"]))
    assert (await client.get("/notifications")).status_code == 401


async def test_since_returns_only_what_was_missed(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    first = (await inbox(client, team["ana"]))[0]
    sub = await create_subtask(client, team, parent, team["mihai"])
    await move(client, team["mihai"], sub, "acceptat")
    missed = await inbox(client, team["ana"], since=first["created_at"])
    assert [n["type"] for n in missed] == ["task.accepted"]


async def test_push_leaves_only_after_commit(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    conn = hub.register(uid(team["mihai"]), uuid.uuid4())
    try:
        async with SessionLocal() as s:
            task = await s.get(Task, uuid.UUID(parent["id"]))
            ana = await s.get(User, uid(team["ana"]))
            await events.emit(s, "task.assigned", task_id=task.id, actor_id=ana.id, target_ids=[uid(team["mihai"])])
            assert await drain(conn) == []
            await s.rollback()
        assert await drain(conn) == []
        async with SessionLocal() as s:
            assert await s.scalar(select(Notification).where(Notification.user_id == uid(team["mihai"]))) is None

        async with SessionLocal() as s:
            task = await s.get(Task, uuid.UUID(parent["id"]))
            ana = await s.get(User, uid(team["ana"]))
            await events.emit(s, "task.assigned", task_id=task.id, actor_id=ana.id, target_ids=[uid(team["mihai"])])
            assert await drain(conn) == []
            await s.commit()
        assert [m["notification"]["body"] for m in await drain(conn)] == ["Ai primit un task nou de la Ana"]
    finally:
        hub.unregister(conn)


async def test_agents_and_inactive_users_get_nothing(client: AsyncClient):
    team = await named_team(client)
    parent = await create_group_task(client, team)
    async with SessionLocal() as s:
        task = await s.get(Task, uuid.UUID(parent["id"]))
        maria = await s.get(User, uid(team["maria"]))
        await s.execute(update(User).where(User.id == uid(team["mihai"])).values(type="agent", role="agent"))
        await s.execute(update(User).where(User.id == uid(team["ioana"])).values(status="quarantined"))
        ev = await events.emit(
            s, "task.assigned", task_id=task.id, actor_id=maria.id, target_ids=[uid(team["mihai"]), uid(team["ioana"])]
        )
        await s.flush()
        rows = (await s.scalars(select(Notification).where(Notification.event_id == ev.id))).all()
        await s.rollback()
    assert rows == []


async def test_deadline_warning_once_per_task(client: AsyncClient):
    team = await named_team(client)
    soon = (datetime.now(UTC) + timedelta(hours=3)).isoformat()
    parent = await create_group_task(client, team, deadline=soon)
    sub = await subtask_due(client, team, parent, team["mihai"], soon)
    async with SessionLocal() as s:
        assert await notifications.warn_deadlines(s) >= 2
    async with SessionLocal() as s:
        assert await notifications.warn_deadlines(s) == 0  # never twice for the same task

    mihai = [n for n in await inbox(client, team["mihai"]) if n["type"] == "task.deadline_warning"]
    assert [(n["task_id"], n["body"]) for n in mihai] == [(sub["id"], "Termenul taskului tău e în mai puțin de 24 de ore")]
    ana = {n["task_id"]: n["body"] for n in await inbox(client, team["ana"]) if n["type"] == "task.deadline_warning"}
    assert ana[sub["id"]] == "Un task delegat de tine are termenul în pericol"
    assert ana[parent["id"]] == "Termenul taskului tău e în mai puțin de 24 de ore"


async def test_finished_tasks_get_no_deadline_warning(client: AsyncClient):
    team = await named_team(client)
    soon = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    parent = await create_group_task(client, team, deadline=soon)
    sub = await subtask_due(client, team, parent, team["mihai"], soon)
    await move(client, team["mihai"], sub, "refuzat", reason=encrypted_note())
    async with SessionLocal() as s:
        await notifications.warn_deadlines(s)
    assert not [n for n in await inbox(client, team["mihai"]) if n["type"] == "task.deadline_warning"]


async def test_revoking_a_device_notifies_owner_and_cuts_its_socket(client: AsyncClient):
    manager = await make_user(client, role="manager")
    mihai = await make_user(client)
    conn = hub.register(uid(mihai), uuid.UUID(mihai["device_id"]))
    other = hub.register(uid(mihai), uuid.uuid4())  # another phone of Mihai stays connected
    try:
        resp = await client.post(f"/devices/{mihai['device_id']}/revoke", headers=manager["headers"])
        assert resp.status_code == 200, resp.text
        messages = await drain(conn)
        assert messages[-1] == (CLOSE, 4401)
        assert {"type": "device.revoked", "device_id": mihai["device_id"], "message": "Acces revocat de liderul grupului."} in messages
        assert any(m.get("type") == "notification.new" for m in messages if isinstance(m, dict))
        assert (CLOSE, 4401) not in await drain(other)
    finally:
        hub.unregister(conn)
        hub.unregister(other)
    async with SessionLocal() as s:
        row = await s.scalar(select(Notification).where(Notification.user_id == uid(mihai)))
        device = await s.get(Device, uuid.UUID(mihai["device_id"]))
    assert row.type == "device.revoked" and device.name in row.body


async def test_own_task_notifies_nobody(client: AsyncClient):
    """A task created for oneself (no group) notifies nobody."""
    solo = await make_user(client, role="manager", clearance="secret")
    resp = await client.post("/tasks", json=task_body(solo["user_id"]), headers=solo["headers"])
    assert resp.status_code == 201, resp.text
    assert await inbox(client, solo) == []


async def test_delegation_chain_each_link_gets_its_own_message(client: AsyncClient):
    """Maria → Ana → Mihai: on completion each link hears it in their own words (spec §8)."""
    from tests.test_delegation import delegate

    team = await named_team(client)
    task = await create_group_task(client, team)
    task = await delegate(client, team["ana"], task, team["mihai"])
    assigned = [n for n in await inbox(client, team["mihai"]) if n["type"] == "task.assigned"]
    assert [n["body"] for n in assigned] == ["Ai primit un task nou de la Ana"]

    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, team["mihai"], task, status)
    await move(client, team["ana"], task, "finalizat")

    def done(user_rows):
        return [(n["type"], n["body"]) for n in user_rows if n["type"] in ("task.approved", "task.completed")]

    assert done(await inbox(client, team["mihai"])) == [("task.approved", "Taskul tău a fost aprobat de Ana")]
    assert done(await inbox(client, team["ana"])) == [("task.completed", "Taskul delegat de tine lui Mihai e finalizat")]
    assert done(await inbox(client, team["maria"])) == [("task.completed", "Taskul delegat de tine lui Ana e finalizat")]
    maria_copy = next(n for n in await inbox(client, team["maria"]) if n["type"] == "task.completed")
    assert {r["user"]["name"] for r in maria_copy["receipts"]} == {"Ana Popescu", "Mihai Ionescu"}
