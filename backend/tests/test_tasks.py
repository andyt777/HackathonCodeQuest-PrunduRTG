"""Encrypted tasks (E2 scope): the server stores ciphertext and serves it only to key holders."""

import base64
import secrets
import uuid

from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.helpers import make_user


def b64(n: int, prefix: bytes = b"") -> str:
    return base64.b64encode(prefix + secrets.token_bytes(n - len(prefix))).decode()


def envelope(user_id: str, key_version: int = 1) -> dict:
    return {
        "user_id": user_id, "key_version": key_version, "ephemeral_pub": b64(65, b"\x04"),
        "mlkem_ciphertext": b64(1088), "nonce": b64(12), "ciphertext": b64(48),
    }


def task_payload(owner_id: str, **overrides) -> dict:
    payload = {
        "id": str(uuid.uuid4()), "classification": "confidential", "priority": "ridicata",
        "title": b64(12 + 30 + 16), "description": b64(12 + 200 + 16), "envelopes": [envelope(owner_id)],
    }
    payload.update(overrides)
    return payload


async def leader_with_clearance(client: AsyncClient, owner_engine: AsyncEngine, clearance: str = "secret") -> dict:
    user = await make_user(client, role="leader")
    async with owner_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET clearance = :c WHERE id = :i"), {"c": clearance, "i": user["user_id"]})
    return user


async def test_leader_creates_task_and_reads_it_back(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    payload = task_payload(ana["user_id"])
    resp = await client.post("/tasks", json=payload, headers=ana["headers"])
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["title"] == payload["title"] and body["status"] == "nou"
    assert body["my_envelope"]["mlkem_ciphertext"] == payload["envelopes"][0]["mlkem_ciphertext"]

    listed = (await client.get("/tasks", headers=ana["headers"])).json()
    assert payload["id"] in {t["id"] for t in listed}


async def test_database_contains_only_ciphertext(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    payload = task_payload(ana["user_id"])
    await client.post("/tasks", json=payload, headers=ana["headers"])
    async with owner_engine.connect() as conn:
        row = (await conn.execute(
            text("SELECT encrypted_title, encrypted_description FROM tasks WHERE id = :i"), {"i": payload["id"]}
        )).one()
    assert bytes(row.encrypted_title) == base64.b64decode(payload["title"])  # stored exactly as sent
    async with owner_engine.connect() as conn:
        cols = (await conn.execute(text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'tasks'"
        ))).scalars().all()
    assert "title" not in cols and "description" not in cols, "no plaintext content columns exist"


async def test_members_cannot_create_tasks(client: AsyncClient):
    member = await make_user(client)
    resp = await client.post("/tasks", json=task_payload(member["user_id"]), headers=member["headers"])
    assert resp.status_code == 403


async def test_cannot_create_above_own_clearance(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine, clearance="confidential")
    resp = await client.post(
        "/tasks", json=task_payload(ana["user_id"], classification="secret"), headers=ana["headers"]
    )
    assert resp.status_code == 403 and resp.json()["error"]["code"] == "clearance_insufficient"


async def test_envelopes_only_for_creator_at_creation(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    other = await make_user(client)
    payload = task_payload(ana["user_id"], envelopes=[envelope(ana["user_id"]), envelope(other["user_id"])])
    assert (await client.post("/tasks", json=payload, headers=ana["headers"])).status_code == 422


async def test_malformed_envelope_rejected(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    bad = envelope(ana["user_id"])
    bad["mlkem_ciphertext"] = b64(100)  # not an ML-KEM-768 ciphertext
    resp = await client.post("/tasks", json=task_payload(ana["user_id"], envelopes=[bad]), headers=ana["headers"])
    assert resp.status_code == 422


async def test_duplicate_task_id_is_conflict(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await leader_with_clearance(client, owner_engine)
    payload = task_payload(ana["user_id"])
    assert (await client.post("/tasks", json=payload, headers=ana["headers"])).status_code == 201
    assert (await client.post("/tasks", json=payload, headers=ana["headers"])).status_code == 409
