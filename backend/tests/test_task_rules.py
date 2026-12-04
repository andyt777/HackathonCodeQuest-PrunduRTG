"""Edge cases from the E3 code review: authority limits of leaders and state-machine corners."""

from datetime import UTC, datetime, timedelta

from httpx import AsyncClient

from tests.helpers import encrypted_note, make_user, task_body
from tests.test_task_flow import DEADLINE, create_group_task, create_subtask, move, setup_team


async def test_leader_cannot_recruit_a_manager_and_revoke_their_device(client: AsyncClient):
    team = await setup_team(client)
    other_manager = await make_user(client, role="manager")
    add = await client.post(
        f"/groups/{team['group']['id']}/members", json={"user_id": other_manager["user_id"]}, headers=team["ana"]["headers"]
    )
    assert add.status_code == 403

    # Even if a manager puts another manager into Ana's group, Ana gains no power over their devices.
    await client.post(
        f"/groups/{team['group']['id']}/members", json={"user_id": other_manager["user_id"]}, headers=team["maria"]["headers"]
    )
    revoke = await client.post(f"/devices/{other_manager['device_id']}/revoke", headers=team["ana"]["headers"])
    assert revoke.status_code == 403


async def test_leader_cannot_assign_subtask_to_self(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    ana = team["ana"]["user_id"]
    body = task_body(ana, assignee_id=ana, classification="confidential", deadline=DEADLINE)
    resp = await client.post(f"/tasks/{parent['id']}/subtasks", json=body, headers=team["ana"]["headers"])
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "assignee_is_leader"


async def finish(client: AsyncClient, team: dict, sub: dict, worker: dict) -> None:
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, worker, sub, status)
    await move(client, team["ana"], sub, "finalizat")


async def test_cancelling_the_last_open_subtask_closes_the_parent(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    s1 = await create_subtask(client, team, parent, team["mihai"])
    s2 = await create_subtask(client, team, parent, team["ioana"])
    await finish(client, team, s1, team["mihai"])
    await move(client, team["ana"], s2, "anulat")
    closed = (await client.get(f"/tasks/{parent['id']}", headers=team["maria"]["headers"])).json()
    assert closed["status"] == "finalizat"
    assert closed["progress"] == {"done": 1, "total": 1}, "cancelled subtasks do not count"


async def test_refused_subtask_blocks_until_leader_cancels_it(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    s1 = await create_subtask(client, team, parent, team["mihai"])
    s2 = await create_subtask(client, team, parent, team["ioana"])
    await move(client, team["ioana"], s2, "refuzat", reason=encrypted_note())
    await finish(client, team, s1, team["mihai"])
    assert (await client.get(f"/tasks/{parent['id']}", headers=team["maria"]["headers"])).json()["status"] == "nou"

    await move(client, team["ana"], s2, "anulat")
    assert (await client.get(f"/tasks/{parent['id']}", headers=team["maria"]["headers"])).json()["status"] == "finalizat"


async def test_refused_parent_cannot_be_split(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    refused = await move(client, team["ana"], parent, "refuzat", reason=encrypted_note())
    assert "split" not in refused["allowed_actions"]
    body = task_body(team["ana"]["user_id"], team["mihai"]["user_id"], assignee_id=team["mihai"]["user_id"],
                     classification="confidential", deadline=DEADLINE)
    resp = await client.post(f"/tasks/{parent['id']}/subtasks", json=body, headers=team["ana"]["headers"])
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "parent_not_splittable"


async def test_cancelling_parent_cancels_open_subtasks(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)
    sub = await create_subtask(client, team, parent, team["mihai"])
    await move(client, team["maria"], parent, "anulat")
    child = (await client.get(f"/tasks/{sub['id']}", headers=team["mihai"]["headers"])).json()
    assert child["status"] == "anulat" and child["allowed_actions"] == []


async def test_subtask_deadline_rules(client: AsyncClient):
    team = await setup_team(client)
    parent = await create_group_task(client, team)  # parent has a deadline
    body = task_body(team["ana"]["user_id"], team["mihai"]["user_id"], assignee_id=team["mihai"]["user_id"],
                     classification="confidential")  # no deadline -> would outlive the parent
    resp = await client.post(f"/tasks/{parent['id']}/subtasks", json=body, headers=team["ana"]["headers"])
    assert resp.status_code == 422

    no_deadline_parent = await create_group_task(client, team, deadline=None)
    later = (datetime.now(UTC) + timedelta(days=60)).isoformat()
    ok = task_body(team["ana"]["user_id"], team["mihai"]["user_id"], assignee_id=team["mihai"]["user_id"],
                   classification="confidential", deadline=later)
    assert (await client.post(f"/tasks/{no_deadline_parent['id']}/subtasks", json=ok, headers=team["ana"]["headers"])).status_code == 201


async def test_overdue_view_excludes_refused(client: AsyncClient):
    team = await setup_team(client)
    past = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    task = await create_group_task(client, team, deadline=past)
    ids = lambda r: {t["id"] for t in r.json()}  # noqa: E731
    assert task["id"] in ids(await client.get("/tasks?view=overdue", headers=team["ana"]["headers"]))
    await move(client, team["ana"], task, "refuzat", reason=encrypted_note())
    assert task["id"] not in ids(await client.get("/tasks?view=overdue", headers=team["ana"]["headers"]))
