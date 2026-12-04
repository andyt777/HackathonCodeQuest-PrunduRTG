"""Integrity of the audit log against an attacker with database access."""

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.db import SessionLocal
from tests.helpers import make_user


async def test_app_role_cannot_update_or_delete_audit_events(client: AsyncClient):
    await make_user(client)
    async with SessionLocal() as s:  # the API's own (restricted) database role
        with pytest.raises(DBAPIError, match="permission denied"):
            await s.execute(text("UPDATE audit_events SET reason = 'x'"))
        await s.rollback()
        with pytest.raises(DBAPIError, match="permission denied"):
            await s.execute(text("DELETE FROM audit_events"))
        await s.rollback()


async def test_trigger_blocks_even_the_owner(client: AsyncClient, owner_engine: AsyncEngine):
    await make_user(client)
    async with owner_engine.connect() as conn:
        with pytest.raises(DBAPIError, match="append-only"):
            await conn.execute(text("UPDATE audit_events SET reason = 'x'"))


async def test_verify_detects_tampering(client: AsyncClient, owner_engine: AsyncEngine):
    manager = await make_user(client, role="manager")
    await make_user(client)
    assert (await client.get("/audit/verify", headers=manager["headers"])).json()["status"] == "ok"

    # Simulate a DBA-level attacker: disable the trigger and rewrite one past event.
    async with owner_engine.begin() as conn:
        victim_id, original = (
            await conn.execute(text("SELECT id, action FROM audit_events ORDER BY id LIMIT 1 OFFSET 1"))
        ).one()
        await conn.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete"))
        await conn.execute(text("UPDATE audit_events SET action = 'auth.nimic' WHERE id = :i"), {"i": victim_id})
    try:
        report = (await client.get("/audit/verify", headers=manager["headers"])).json()
        assert report["status"] == "tampered"
        assert report["first_bad_id"] == victim_id
    finally:
        # Restore the original value so the chain is valid again for the other tests.
        async with owner_engine.begin() as conn:
            await conn.execute(text("UPDATE audit_events SET action = :a WHERE id = :i"), {"a": original, "i": victim_id})
            await conn.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update_delete"))

    assert (await client.get("/audit/verify", headers=manager["headers"])).json()["status"] == "ok"
