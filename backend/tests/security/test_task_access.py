"""IDOR on tasks: knowing a task id is not enough – you must hold its key envelope."""

import uuid

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine

from app.audit.models import AuditEvent
from app.core.db import SessionLocal
from tests.helpers import make_user
from tests.test_tasks import leader_with_clearance, task_payload


async def test_other_user_gets_403_on_someone_elses_task(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    payload = task_payload(ana["user_id"])
    await client.post("/tasks", json=payload, headers=ana["headers"])

    intruder = await make_user(client, role="manager")  # even a manager is not in the circle
    for path in (f"/tasks/{payload['id']}", f"/tasks/{payload['id']}/envelopes/me"):
        resp = await client.get(path, headers=intruder["headers"])
        assert resp.status_code == 403, path

    assert payload["id"] not in {t["id"] for t in (await client.get("/tasks", headers=intruder["headers"])).json()}

    async with SessionLocal() as s:
        last = await s.scalar(select(AuditEvent).order_by(AuditEvent.id.desc()).limit(1))
    assert last.action == "task.read" and last.decision == "deny" and last.actor_id is not None


async def test_missing_task_looks_the_same_as_a_foreign_one(client: AsyncClient):
    """No 404 vs 403 difference: the API does not confirm whether a task id exists."""
    user = await make_user(client)
    resp = await client.get(f"/tasks/{uuid.uuid4()}", headers=user["headers"])
    assert resp.status_code == 403
