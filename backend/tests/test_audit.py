"""Audit hash chain: formula, chaining and the /audit/verify endpoint."""

from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy import select

from app.audit.models import AuditEvent
from app.audit.service import GENESIS_HASH, canonical_json, compute_hash
from app.core.db import SessionLocal
from tests.helpers import make_user

WRONG_KEY = "d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3c="


def test_canonical_json_is_order_independent():
    assert canonical_json({"b": 1, "a": "ă"}) == canonical_json({"a": "ă", "b": 1}) == '{"a":"ă","b":1}'


def test_hash_changes_when_any_field_changes():
    fields = {"ts": datetime(2026, 1, 1, tzinfo=UTC).isoformat(), "action": "auth.login", "payload": {}}
    h1 = compute_hash(GENESIS_HASH, fields)
    assert h1 != compute_hash(GENESIS_HASH, {**fields, "action": "auth.logout"})
    assert h1 != compute_hash("1" * 64, fields)
    assert len(h1) == 64


async def test_actions_are_chained(client: AsyncClient):
    await make_user(client)
    async with SessionLocal() as s:
        events = (await s.scalars(select(AuditEvent).order_by(AuditEvent.id))).all()
    assert events, "register should have written an audit event"
    assert events[0].prev_hash == GENESIS_HASH or events[0].id > 1
    for prev, cur in zip(events, events[1:]):
        assert cur.prev_hash == prev.hash


async def test_failed_login_is_audited_as_deny(client: AsyncClient):
    user = await make_user(client)
    await client.post(
        "/auth/login", json={"email": user["email"], "auth_key": WRONG_KEY, "device": {"name": "x", "model": "y"}}
    )
    async with SessionLocal() as s:
        last = await s.scalar(select(AuditEvent).order_by(AuditEvent.id.desc()).limit(1))
    assert last.action == "auth.login" and last.decision == "deny" and last.reason == "invalid_credentials"
    assert "password" not in str(last.payload_json)


async def test_verify_reports_ok_for_untouched_chain(client: AsyncClient):
    manager = await make_user(client, role="manager")
    resp = await client.get("/audit/verify", headers=manager["headers"])
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok" and resp.json()["events_checked"] >= 1
