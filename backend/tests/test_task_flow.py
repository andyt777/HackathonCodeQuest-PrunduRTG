"""Group tasks, subtasks, the state machine and automatic closing of the parent (criterion 6 + bonus)."""

from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import select

from app.audit.models import AuditEvent
from app.core.db import SessionLocal
from tests.helpers import encrypted_note, make_user, task_body
from tests.test_groups import make_group

DEADLINE = (datetime.now(UTC) + timedelta(days=10)).isoformat()


async def setup_team(client: AsyncClient) -> dict:
    """Maria (manager) · Juridic: Ana (leader), Mihai & Ioana (members). All with 'secret' clearance
    except Ioana ('confidential')."""
    maria = await make_user(client, role="manager", clearance="secret")
    ana = await make_user(client, clearance="secret")
    mihai = await make_user(client, clearance="secret")
    ioana = await make_user(client, clearance="confidential")
    group = await make_group(client, maria, ana, [mihai, ioana])
    return {"maria": maria, "ana": ana, "mihai": mihai, "ioana": ioana, "group": group}


async def create_group_task(client: AsyncClient, team: dict, **overrides) -> dict:
    body = task_body(team["maria"]["user_id"], team["ana"]["user_id"], group_id=team["group"]["id"],
                     **{"deadline": DEADLINE, **overrides})
    resp = await client.post("/tasks", json=body, headers=team["maria"]["headers"])
    assert resp.status_code == 201, resp.text
    return resp.json()


async def create_subtask(client: AsyncClient, team: dict, parent: dict, assignee: dict, **overrides) -> dict:
    body = task_body(team["ana"]["user_id"], assignee["user_id"], assignee_id=assignee["user_id"],
                     classification=parent["classification"], deadline=DEADLINE, **overrides)
    resp = await client.post(f"/tasks/{parent['id']}/subtasks", json=body, headers=team["ana"]["headers"])
    assert resp.status_code == 201, resp.text
    return resp.json()


async def move(client: AsyncClient, user: dict, task: dict, status: str, **extra) -> dict:
    resp = await client.patch(f"/tasks/{task['id']}/status", json={"status": status, **extra}, headers=user["headers"])
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_group_task_goes_to_leader_with_minimal_circle(client: AsyncClient):
    team = await setup_team(client)
    task = await create_group_task(client, team)
    assert task["group_id"] == team["group"]["id"]
    assert [a["assignee_id"] for a in task["assignments"]] == [team["ana"]["user_id"]]

    # Ana holds the key; Mihai (same group, not assigned) does not.
    assert (await client.get(f"/tasks/{task['id']}", headers=team["ana"]["headers"])).status_code == 200
    assert (await client.get(f"/tasks/{task['id']}", headers=team["mihai"]["headers"])).status_code == 403


async def test_group_task_must_wrap_key_for_leader(client: AsyncClient):
    team = await setup_team(client)
    body = task_body(team["maria"]["user_id"], group_id=team["group"]["id"])  # leader missing
    resp = await client.post("/tasks", json=body, headers=team["maria"]["headers"])
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "invalid_envelopes"


async def test_leader_cannot_create_task_for_another_group(client: AsyncClient):
    team = await setup_team(client)
    other_leader = await make_user(client, clearance="secret")
    other_group = await make_group(client, team["maria"], other_leader, [])
    body = task_body(team["ana"]["user_id"], other_leader["user_id"], group_id=other_group["id"])
    assert (await client.post("/tasks", json=body, headers=team["ana"]["headers"])).status_code == 403


async def test_full_flow_subtasks_close_parent_automatically(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    assert "split" in (await client.get(f"/tasks/{parent['id']}", headers=team["ana"]["headers"])).json()["allowed_actions"]

    s1 = await create_subtask(client, team, parent, team["mihai"])
    s2 = await create_subtask(client, team, parent, team["ioana"])
    detail = (await client.get(f"/tasks/{parent['id']}", headers=team["ana"]["headers"])).json()
    assert detail["progress"] == {"done": 0, "total": 2}
    assert {s["id"] for s in detail["subtasks"]} == {s1["id"], s2["id"]}

    for sub, worker in ((s1, team["mihai"]), (s2, team["ioana"])):
        mine = (await client.get(f"/tasks/{sub['id']}", headers=worker["headers"])).json()
        assert mine["allowed_actions"] == ["acceptat", "refuzat", "delegate"]  # members may delegate (spec §6)
        await move(client, worker, sub, "acceptat")
        await move(client, worker, sub, "in_lucru")
        await move(client, worker, sub, "in_revizuire", result=encrypted_note())

    await move(client, team["ana"], s1, "finalizat")
    mid = (await client.get(f"/tasks/{parent['id']}", headers=team["ana"]["headers"])).json()
    assert mid["progress"] == {"done": 1, "total": 2} and mid["status"] == "nou"

    await move(client, team["ana"], s2, "finalizat")
    closed = (await client.get(f"/tasks/{parent['id']}", headers=team["maria"]["headers"])).json()
    assert closed["status"] == "finalizat" and closed["completed_at"] is not None
    assert closed["progress"] == {"done": 2, "total": 2}

    async with SessionLocal() as s:
        auto = await s.scalar(
            select(AuditEvent).where(AuditEvent.action == "task.auto_complete", AuditEvent.resource_id == parent["id"])
        )
    assert auto is not None and auto.actor_type == "system"


async def test_executor_cannot_approve_own_work(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, team["mihai"], sub, status)
    resp = await client.patch(f"/tasks/{sub['id']}/status", json={"status": "finalizat"}, headers=team["mihai"]["headers"])
    assert resp.status_code == 403


async def test_reviewer_can_send_back_for_rework(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, team["mihai"], sub, status)
    back = await move(client, team["ana"], sub, "in_lucru")
    assert back["status"] == "in_lucru"


async def test_illegal_transition_is_409(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    resp = await client.patch(f"/tasks/{sub['id']}/status", json={"status": "finalizat"}, headers=team["ana"]["headers"])
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "invalid_transition"


async def test_refusal_requires_encrypted_reason(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    no_reason = await client.patch(f"/tasks/{sub['id']}/status", json={"status": "refuzat"}, headers=team["mihai"]["headers"])
    assert no_reason.status_code == 422
    refused = await move(client, team["mihai"], sub, "refuzat", reason=encrypted_note())
    assert refused["status"] == "refuzat"
    assert refused["assignments"][0]["status"] == "refused" and refused["assignments"][0]["refusal_reason"]


async def test_only_assignee_accepts(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    resp = await client.patch(f"/tasks/{sub['id']}/status", json={"status": "acceptat"}, headers=team["ana"]["headers"])
    assert resp.status_code == 403


async def test_subtask_rules(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    ana = team["ana"]

    late = task_body(ana["user_id"], team["mihai"]["user_id"], assignee_id=team["mihai"]["user_id"],
                     classification="confidential", deadline=(datetime.now(UTC) + timedelta(days=30)).isoformat())
    r = await client.post(f"/tasks/{parent['id']}/subtasks", json=late, headers=ana["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "deadline_after_parent"

    lower = task_body(ana["user_id"], team["mihai"]["user_id"], assignee_id=team["mihai"]["user_id"],
                      classification="nesecret", deadline=DEADLINE)
    r = await client.post(f"/tasks/{parent['id']}/subtasks", json=lower, headers=ana["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "classification_below_parent"

    outsider = await make_user(client, clearance="secret")
    foreign = task_body(ana["user_id"], outsider["user_id"], assignee_id=outsider["user_id"],
                        classification="confidential", deadline=DEADLINE)
    r = await client.post(f"/tasks/{parent['id']}/subtasks", json=foreign, headers=ana["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "assignee_not_in_group"

    # Ioana has 'confidential' clearance: a 'secret' subtask cannot be given to her.
    secret = task_body(ana["user_id"], team["ioana"]["user_id"], assignee_id=team["ioana"]["user_id"],
                       classification="secret", deadline=DEADLINE)
    r = await client.post(f"/tasks/{parent['id']}/subtasks", json=secret, headers=ana["headers"])
    assert r.status_code == 403 and r.json()["error"]["code"] == "clearance_insufficient"

    member_try = task_body(team["mihai"]["user_id"], team["ioana"]["user_id"], assignee_id=team["ioana"]["user_id"],
                           classification="confidential", deadline=DEADLINE)
    r = await client.post(f"/tasks/{parent['id']}/subtasks", json=member_try, headers=team["mihai"]["headers"])
    assert r.status_code == 403, "Mihai is not in the parent's circle, and is not the leader"


async def test_views(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])

    ids = lambda r: {t["id"] for t in r.json()}  # noqa: E731
    mihai = team["mihai"]["headers"]
    assert sub["id"] in ids(await client.get("/tasks?view=mine", headers=mihai))
    assert parent["id"] in ids(await client.get("/tasks?view=created", headers=team["maria"]["headers"]))
    assert sub["id"] in ids(await client.get("/tasks?view=group", headers=mihai))
    assert sub["id"] not in ids(await client.get("/tasks?view=overdue", headers=mihai))


async def test_cancel_by_creator(client: AsyncClient):
    team = await setup_team(client)
    task = await create_group_task(client, team)
    cancelled = await move(client, team["maria"], task, "anulat")
    assert cancelled["status"] == "anulat"


async def test_task_reports_its_circle(client: AsyncClient):
    team = await setup_team(client)
    task = await create_group_task(client, team)
    assert set(task["key_holders"]) == {team["maria"]["user_id"], team["ana"]["user_id"]}
    assert task["former_holders"] == []
