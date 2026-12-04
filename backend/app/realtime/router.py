"""WS /ws – live events for the signed-in device (spec §8, §16).

Authentication happens once, at connect: either an `Authorization: Bearer` header or, as the
first message within AUTH_TIMEOUT_S, {"type": "auth", "token": "<access token>"}. The token is
never accepted in the URL (it would end up in proxy logs). The device is re-checked every
RECHECK_S, so a revoked or suspended device is cut off even if the push was missed.
"""

import asyncio
import contextlib
import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.security import HTTPAuthorizationCredentials

from app.auth.models import Device
from app.core.authz import Decision, authorize
from app.core.db import SessionLocal
from app.core.deps import Principal, get_principal
from app.core.errors import AppError
from app.notifications import service as notifications
from app.notifications.service import WS_UNAUTHORIZED
from app.realtime.hub import CLOSE, Connection, hub
from app.users.models import User

router = APIRouter(tags=["realtime"])
log = logging.getLogger(__name__)

AUTH_TIMEOUT_S = 10.0
RECHECK_S = 60.0
MAX_CLIENT_MESSAGE = 4096


class _AuthFailed(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code, self.message = code, message


async def _authenticate(token: str) -> Principal:
    """Same checks as every HTTP request (token, device, user status) plus the connect rule."""
    async with SessionLocal() as session:
        try:
            principal = await get_principal(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token), session)
        except AppError as e:
            raise _AuthFailed(e.code, e.message) from None
        if authorize(principal.user, "realtime.connect") is not Decision.ALLOW:
            raise _AuthFailed("forbidden", "Acces interzis.")
        return principal


async def _read_token(ws: WebSocket) -> str:
    header = ws.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    try:
        raw = await asyncio.wait_for(ws.receive_text(), AUTH_TIMEOUT_S)
    except TimeoutError:
        raise _AuthFailed("token_missing", "Autentificare necesară.") from None
    try:
        msg = json.loads(raw) if len(raw) <= MAX_CLIENT_MESSAGE else {}
    except ValueError:
        msg = {}
    if not isinstance(msg, dict) or msg.get("type") != "auth" or not isinstance(msg.get("token"), str):
        raise _AuthFailed("token_missing", "Autentificare necesară.")
    return msg["token"]


async def _still_allowed(conn: Connection) -> _AuthFailed | None:
    async with SessionLocal() as session:
        device = await session.get(Device, conn.device_id)
        user = await session.get(User, conn.user_id)
    if device is None or device.status == "revoked":
        return _AuthFailed("device_revoked", "Acces revocat de liderul grupului.")
    if device.status != "active":
        return _AuthFailed("signed_out", "Te-ai deconectat de pe acest dispozitiv.")
    if user is None or user.status != "active":
        return _AuthFailed("user_inactive", "Contul este suspendat.")
    return None


async def _sender(ws: WebSocket, conn: Connection) -> None:
    while True:
        message = await conn.queue.get()
        if isinstance(message, tuple) and message[0] == CLOSE:
            await ws.close(code=message[1])
            return
        await ws.send_json(message)


async def _receiver(ws: WebSocket, conn: Connection) -> None:
    while True:
        raw = await ws.receive_text()
        if len(raw) > MAX_CLIENT_MESSAGE:
            continue
        with contextlib.suppress(ValueError):
            msg = json.loads(raw)
            if isinstance(msg, dict) and msg.get("type") == "ping":
                conn.put({"type": "pong"})


async def _watchdog(conn: Connection) -> None:
    while True:
        await asyncio.sleep(RECHECK_S)
        failure = await _still_allowed(conn)
        if failure is not None:
            conn.put({"type": "error", "code": failure.code, "message": failure.message})
            conn.put((CLOSE, WS_UNAUTHORIZED))
            return


@router.websocket("/ws")
async def websocket(ws: WebSocket) -> None:
    await ws.accept()
    try:
        principal = await _authenticate(await _read_token(ws))
    except _AuthFailed as e:
        await ws.send_json({"type": "error", "code": e.code, "message": e.message})
        await ws.close(code=WS_UNAUTHORIZED)
        return
    except WebSocketDisconnect:
        return

    conn = hub.register(principal.user.id, principal.device.id)
    try:
        async with SessionLocal() as session:
            unread = await notifications.unread_count(session, principal.user.id)
        await ws.send_json({"type": "ready", "unread": unread})
        tasks = [
            asyncio.create_task(_sender(ws, conn)),
            asyncio.create_task(_receiver(ws, conn)),
            asyncio.create_task(_watchdog(conn)),
        ]
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        for t in done:
            exc = t.exception()
            if exc is not None and not isinstance(exc, WebSocketDisconnect | RuntimeError):
                log.warning("websocket task failed: %r", exc)
    except WebSocketDisconnect:
        pass
    finally:
        hub.unregister(conn)
