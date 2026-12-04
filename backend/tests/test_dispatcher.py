"""The Dispatcher (deterministic recommendation), letters/proposals and skills (spec §7)."""

import uuid

from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.db import SessionLocal
from app.skills import service as skills
from app.skills.models import Skill, UserSkill
from tests.helpers import envelope, make_user, task_body
from tests.test_delegation import chain_team
from tests.test_task_flow import create_group_task, move


async def set_skills(client: AsyncClient, who: dict, target: dict, skills_: list[tuple[str, int]], expect: int = 200):
    r = await client.put(f"/users/{target['user_id']}/skills", json=[{"skill": s, "level": lvl} for s, lvl in skills_],
                         headers=who["headers"])
    assert r.status_code == expect, r.text
    return r.json()


async def test_candidates_ranked_by_skill_with_explanation(client: AsyncClient):
    t = await chain_team(client)
    await set_skills(client, t["ana"], t["mihai"], [("Contracte", 2), ("Litigii", 1)])
    await set_skills(client, t["ana"], t["bogdan"], [("Redactare", 3)])
    task = await create_group_task(client, t, category="Contracte")

    r = await client.get(f"/tasks/{task['id']}/delegation-candidates", headers=t["ana"]["headers"])
    assert r.status_code == 200, r.text
    ranking = r.json()
    assert ranking["best"]["user"]["id"] == t["mihai"]["user_id"]
    assert "Contracte nivel 2" in ranking["best"]["explanation"]
    assert "cerc +1" in ranking["best"]["explanation"]
    assert ranking["best"]["skills"] == ["Contracte 2", "Litigii 1"]
    assert ranking["weights"] == {"skills": 0.35, "load": 0.25, "approval": 0.2, "has_key": 0.2}
    # The caller is never her own candidate.
    ids = [c["user"]["id"] for c in [ranking["best"], *ranking["alternatives"]]]
    assert t["ana"]["user_id"] not in ids
    # Deterministic: same input, same output.
    again = (await client.get(f"/tasks/{task['id']}/delegation-candidates", headers=t["ana"]["headers"])).json()
    assert again == ranking


async def test_strict_filter_explains_ineligible(client: AsyncClient):
    t = await chain_team(client)
    task = await create_group_task(client, t, classification="secret")
    ranking = (await client.get(f"/tasks/{task['id']}/delegation-candidates", headers=t["ana"]["headers"])).json()
    reasons = {i["user"]["id"]: i["reason"] for i in ranking["ineligible"]}
    assert "clearance" in reasons[t["ioana"]["user_id"]]


async def test_has_key_and_load_affect_score(client: AsyncClient):
    t = await chain_team(client)
    busy = await create_group_task(client, t)
    from tests.test_delegation import delegate

    await delegate(client, t["ana"], busy, t["bogdan"])  # Bogdan now has 1 active task
    task = await create_group_task(client, t)
    ranking = (await client.get(f"/tasks/{task['id']}/delegation-candidates", headers=t["ana"]["headers"])).json()
    by_id = {c["user"]["id"]: c for c in [ranking["best"], *ranking["alternatives"]]}
    assert by_id[t["bogdan"]["user_id"]]["active_tasks"] == 1
    assert by_id[t["bogdan"]["user_id"]]["score"] < by_id[t["elena"]["user_id"]]["score"]


async def test_letter_proposals_reject_returns_to_folder_and_approve_delegates(client: AsyncClient):
    t = await chain_team(client)
    ana = t["ana"]
    # A task in Ana's Dosar: her own, without group, not delegated.
    body = task_body(ana["user_id"], category="Contracte", classification="confidential")
    created = (await client.post("/tasks", json=body, headers=ana["headers"])).json()
    folder = {x["id"] for x in (await client.get("/tasks?view=folder", headers=ana["headers"])).json()}
    assert created["id"] in folder

    assert (await client.post("/dispatch/letters", json={"task_ids": [created["id"]]}, headers=ana["headers"])).json() == {"proposals": 1}
    proposals = (await client.get("/dispatch/proposals", headers=ana["headers"])).json()
    assert len(proposals) == 1 and proposals[0]["task_id"] == created["id"]
    assert created["id"] not in {x["id"] for x in (await client.get("/tasks?view=folder", headers=ana["headers"])).json()}

    pid = proposals[0]["id"]
    assert (await client.post(f"/dispatch/proposals/{pid}/reject", headers=ana["headers"])).status_code == 200
    back = (await client.get("/tasks?view=folder", headers=ana["headers"])).json()
    assert next(x for x in back if x["id"] == created["id"])["returned"] is True

    await client.post("/dispatch/letters", json={"task_ids": [created["id"]]}, headers=ana["headers"])
    proposal = (await client.get("/dispatch/proposals", headers=ana["headers"])).json()[0]
    best = proposal["ranking"]["best"]["user"]["id"]
    r = await client.post(f"/tasks/{created['id']}/delegate",
                          json={"to_user_id": best, "envelopes": [envelope(best)], "proposal_id": proposal["id"]},
                          headers=ana["headers"])
    assert r.status_code == 200, r.text
    assert (await client.get("/dispatch/proposals", headers=ana["headers"])).json() == []


async def test_auto_mode_never_for_secret(client: AsyncClient, owner_engine: AsyncEngine):
    t = await chain_team(client)
    async with owner_engine.begin() as conn:
        await conn.execute(text("UPDATE groups SET auto_assign = true WHERE id = :g"), {"g": t["group"]["id"]})
    await set_skills(client, t["ana"], t["mihai"], [("Contracte", 3)])
    normal = await create_group_task(client, t, category="Contracte")
    secret = await create_group_task(client, t, category="Contracte", classification="secret")
    await client.post("/dispatch/letters", json={"task_ids": [normal["id"], secret["id"]]}, headers=t["ana"]["headers"])
    props = {p["task_id"]: p for p in (await client.get("/dispatch/proposals", headers=t["ana"]["headers"])).json()}
    assert props[normal["id"]]["auto"] is True
    assert props[secret["id"]]["auto"] is False


async def test_members_cannot_use_the_dispatcher(client: AsyncClient):
    t = await chain_team(client)
    assert (await client.get("/dispatch/proposals", headers=t["mihai"]["headers"])).status_code == 403


async def test_skill_management_rights(client: AsyncClient):
    t = await chain_team(client)
    await set_skills(client, t["mihai"], t["ioana"], [("Redactare", 2)], expect=403)  # member
    outsider = await make_user(client)
    await set_skills(client, t["ana"], outsider, [("Redactare", 2)], expect=403)  # not her group
    await set_skills(client, t["maria"], outsider, [("Redactare", 2)])  # manager

    proposed = (await client.post("/users/me/skills/propose", json={"skill": "Litigii", "level": 2},
                                  headers=t["mihai"]["headers"])).json()
    pending = next(s for s in proposed if s["name"] == "Litigii")
    assert pending["status"] == "pending"
    approved = (await client.post(f"/users/{t['mihai']['user_id']}/skills/{pending['skill_id']}/approve",
                                  headers=t["ana"]["headers"])).json()
    assert next(s for s in approved if s["name"] == "Litigii")["status"] == "active"

    r = await client.put(f"/users/{t['mihai']['user_id']}/skills", json=[{"skill": "Astrologie", "level": 1}],
                         headers=t["ana"]["headers"])
    assert r.status_code == 422


async def test_clearance_only_by_manager(client: AsyncClient):
    t = await chain_team(client)
    r = await client.patch(f"/users/{t['mihai']['user_id']}/clearance", json={"clearance": "nesecret"}, headers=t["ana"]["headers"])
    assert r.status_code == 403
    r = await client.patch(f"/users/{t['mihai']['user_id']}/clearance", json={"clearance": "confidential"}, headers=t["maria"]["headers"])
    assert r.status_code == 200 and r.json()["clearance"] == "confidential"


async def test_skill_level_adjusts_automatically():
    async with SessionLocal() as s:
        uid = uuid.UUID((await s.execute(text("SELECT id FROM users LIMIT 1"))).scalar().hex)
        skill_id = (await s.execute(text("SELECT id FROM skills WHERE name = 'Achiziții'"))).scalar()
        await s.execute(text("DELETE FROM user_skills WHERE user_id = :u AND skill_id = :s"), {"u": uid, "s": skill_id})
        s.add(UserSkill(user_id=uid, skill_id=skill_id, level=1, evidence_count=0, first_time_approvals=0, history=[]))
        await s.commit()
        for outcome in "AAAAR":  # 5 approvals, 80 % first time -> level 2
            await skills.record_outcome(s, uid, skill_id, outcome)
        await s.commit()
        us = await s.get(UserSkill, (uid, skill_id))
        assert us.level == 2 and us.history == [] and us.evidence_count == 5
        for _ in range(3):  # three failures in a row -> back to level 1
            await skills.record_outcome(s, uid, skill_id, "X")
        await s.commit()
        await s.refresh(us)
        assert us.level == 1
        assert await s.get(Skill, skill_id) is not None


async def test_approval_gives_skill_evidence(client: AsyncClient):
    t = await chain_team(client)
    await set_skills(client, t["ana"], t["mihai"], [("Contracte", 1)])
    from tests.test_delegation import delegate

    task = await create_group_task(client, t, category="Contracte")
    task = await delegate(client, t["ana"], task, t["mihai"])
    for status in ("acceptat", "in_lucru", "in_revizuire"):
        await move(client, t["mihai"], task, status)
    await move(client, t["ana"], task, "finalizat")
    mine = (await client.get(f"/users/{t['mihai']['user_id']}/skills", headers=t["ana"]["headers"])).json()
    assert next(s for s in mine if s["name"] == "Contracte")["evidence_count"] == 1
