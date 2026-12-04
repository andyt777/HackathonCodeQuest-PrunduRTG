"""WS /ws end to end, through a real WebSocket (Starlette TestClient): authentication at
connect, live notification.new after an HTTP action, cutting off a revoked device."""

import uuid

import pytest
from sqlalchemy import update
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.db import SessionLocal, engine
from app.main import app
from app.users.models import User
from tests.helpers import auth, register_payload, task_body


@pytest.fixture
def tc():
    with TestClient(app) as c:
        yield c
        # The app's DB pool lives on the TestClient's event loop: close it there.
        c.portal.call(engine.dispose)


def register(c: TestClient, role: str | None = None, clearance: str = "secret", name: str = "Utilizator Test") -> dict:
    resp = c.post("/auth/register", json=register_payload(name=name))
    assert resp.status_code == 201, resp.text
    data = resp.json()

    async def set_role() -> None:
        values = {"clearance": clearance, **({"role": role} if role else {})}
        async with SessionLocal() as s:
            await s.execute(update(User).where(User.id == uuid.UUID(data["user_id"])).values(**values))
            await s.commit()

    c.portal.call(set_role)
    return {**data, "headers": auth(data["access_token"])}


def test_connect_with_header_and_receive_a_live_notification(tc: TestClient):
    maria = register(tc, role="manager", name="Maria Pop")
    ana = register(tc, name="Ana Popescu")
    group = tc.post(
        "/groups", json={"name": f"Juridic-{uuid.uuid4().hex[:6]}", "leader_id": ana["user_id"], "member_ids": []},
        headers=maria["headers"],
    )
    assert group.status_code == 201, group.text

    with tc.websocket_connect("/ws", headers=ana["headers"]) as ws:
        assert ws.receive_json() == {"type": "ready", "unread": 0}
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}

        body = task_body(maria["user_id"], ana["user_id"], group_id=group.json()["id"])
        assert tc.post("/tasks", json=body, headers=maria["headers"]).status_code == 201
        msg = ws.receive_json()
        assert msg["type"] == "notification.new"
        n = msg["notification"]
        assert (n["type"], n["task_id"], n["body"]) == ("task.assigned", body["id"], "Ai primit un task nou de la Maria")
        assert n["actor"]["name"] == "Maria Pop" and n["read_at"] is None


def test_connect_with_auth_message(tc: TestClient):
    ana = register(tc)
    with tc.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": ana["access_token"]})
        assert ws.receive_json()["type"] == "ready"


@pytest.mark.parametrize("first", [{"type": "auth", "token": "not-a-jwt"}, {"type": "hello"}, "garbage"])
def test_bad_credentials_are_refused_with_4401(tc: TestClient, first):
    with tc.websocket_connect("/ws") as ws:
        if isinstance(first, dict):
            ws.send_json(first)
        else:
            ws.send_text(first)
        err = ws.receive_json()
        assert err["type"] == "error" and err["code"] in ("token_invalid", "token_missing")
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 4401


def test_revoked_device_is_told_and_disconnected(tc: TestClient):
    maria = register(tc, role="manager")
    mihai = register(tc)
    with tc.websocket_connect("/ws", headers=mihai["headers"]) as ws:
        assert ws.receive_json()["type"] == "ready"
        assert tc.post(f"/devices/{mihai['device_id']}/revoke", headers=maria["headers"]).status_code == 200
        first = ws.receive_json()
        assert first["type"] == "notification.new" and first["notification"]["type"] == "device.revoked"
        assert ws.receive_json() == {
            "type": "device.revoked", "device_id": mihai["device_id"], "message": "Acces revocat de liderul grupului."
        }
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 4401

    # Reconnecting with the same (still unexpired) token is refused.
    with tc.websocket_connect("/ws", headers=mihai["headers"]) as ws:
        assert ws.receive_json()["code"] == "device_revoked"
