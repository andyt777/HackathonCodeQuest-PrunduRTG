"""Ed25519 signatures on sensitive actions: valid accepted, forged/altered rejected, recorded."""

import base64
import json
import uuid

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core import events
from app.core.config import get_settings
from app.core.signatures import sha256_hex
from tests.helpers import auth, envelope, register_payload, task_body


def b64d(s: str) -> bytes:
    return base64.b64decode(s)


def sign(key: Ed25519PrivateKey, fields: dict) -> str:
    msg = b"RETEAUA-sig-v1\n" + json.dumps(fields, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    return base64.b64encode(key.sign(msg)).decode()


async def signing_user(client: AsyncClient, owner_engine: AsyncEngine, role: str = "leader") -> dict:
    key = Ed25519PrivateKey.generate()
    payload = register_payload()
    payload["public_keys"]["sign"] = base64.b64encode(key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)).decode()
    data = (await client.post("/auth/register", json=payload)).json()
    async with owner_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET role = :r, clearance = 'secret' WHERE id = :i"), {"r": role, "i": data["user_id"]})
    return {**data, "key": key, "headers": auth(data["access_token"])}


def create_fields(body: dict, assignee: str) -> dict:
    return {
        "a": "task.create", "cls": body["classification"], "grp": body.get("group_id") or "",
        "h": sha256_hex(b64d(body["title"]), b64d(body["description"])), "par": "",
        "task": body["id"], "to": assignee, "v": 1,
    }


async def test_signed_creation_is_verified_recorded_and_exposed(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await signing_user(client, owner_engine)
    body = task_body(ana["user_id"])
    body["signature"] = sign(ana["key"], create_fields(body, ana["user_id"]))
    r = await client.post("/tasks", json=body, headers=ana["headers"])
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["content_signature"] == body["signature"] and task["content_signed_by"] == ana["user_id"]
    async with owner_engine.connect() as conn:
        rows = (await conn.execute(text("SELECT action FROM signatures WHERE resource_id = :i"), {"i": body["id"]})).all()
        audit = (await conn.execute(text(
            "SELECT payload_json FROM audit_events WHERE action = 'task.create' AND resource_id = :i"), {"i": body["id"]}
        )).scalar()
    assert [r[0] for r in rows] == ["task.create"]
    assert audit["signature"]["signed"] is True


async def test_forged_signature_is_rejected(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await signing_user(client, owner_engine)
    mallory = Ed25519PrivateKey.generate()
    body = task_body(ana["user_id"])
    body["signature"] = sign(mallory, create_fields(body, ana["user_id"]))
    r = await client.post("/tasks", json=body, headers=ana["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_signature"


async def test_content_swapped_after_signing_is_rejected(client: AsyncClient, owner_engine: AsyncEngine):
    ana = await signing_user(client, owner_engine)
    body = task_body(ana["user_id"])
    body["signature"] = sign(ana["key"], create_fields(body, ana["user_id"]))
    body["title"] = task_body(ana["user_id"])["title"]  # a different ciphertext than the one signed
    assert (await client.post("/tasks", json=body, headers=ana["headers"])).status_code == 422


async def test_delegation_signature_binds_the_envelopes(client: AsyncClient, owner_engine: AsyncEngine):
    from app.core.signatures import envelopes_hash
    from app.tasks.schemas import EnvelopeIn

    ana = await signing_user(client, owner_engine)
    mihai = await signing_user(client, owner_engine, role="member")
    created = (await client.post("/tasks", json=task_body(ana["user_id"]), headers=ana["headers"])).json()
    signed_env = envelope(mihai["user_id"])
    fields = {"a": "task.delegate", "env": envelopes_hash([EnvelopeIn(**signed_env)]), "task": created["id"],
              "to": mihai["user_id"], "v": 1}
    sig = sign(ana["key"], fields)

    swapped = await client.post(f"/tasks/{created['id']}/delegate",
                                json={"to_user_id": mihai["user_id"], "envelopes": [envelope(mihai["user_id"])], "signature": sig},
                                headers=ana["headers"])
    assert swapped.status_code == 422, "an envelope swapped by a compromised server breaks the signature"
    ok = await client.post(f"/tasks/{created['id']}/delegate",
                           json={"to_user_id": mihai["user_id"], "envelopes": [signed_env], "signature": sig},
                           headers=ana["headers"])
    assert ok.status_code == 200, ok.text


async def test_signed_approval_gives_a_verified_seal(client: AsyncClient, owner_engine: AsyncEngine):
    seen: list[events.Event] = []

    @events.in_transaction
    async def _capture(session, ev):
        seen.append(ev)

    try:
        ana = await signing_user(client, owner_engine)
        created = (await client.post("/tasks", json=task_body(ana["user_id"]), headers=ana["headers"])).json()
        for st in ("acceptat", "in_lucru", "in_revizuire", "finalizat"):
            fields = {"a": "task.status", "h": sha256_hex(b""), "st": st, "task": created["id"], "v": 1}
            r = await client.patch(f"/tasks/{created['id']}/status", json={"status": st, "signature": sign(ana["key"], fields)},
                                   headers=ana["headers"])
            assert r.status_code == 200, r.text
        completed = next(e for e in seen if e.type == "task.completed")
        assert completed.data["seal_verified"] is True
    finally:
        events.clear_handlers()


@pytest.fixture
def signatures_required():
    settings = get_settings()
    settings.signatures_required = True
    yield
    settings.signatures_required = False


async def test_unsigned_action_rejected_when_signatures_are_required(
    client: AsyncClient, owner_engine: AsyncEngine, signatures_required
):
    ana = await signing_user(client, owner_engine)
    r = await client.post("/tasks", json=task_body(ana["user_id"], id=str(uuid.uuid4())), headers=ana["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "signature_required"
