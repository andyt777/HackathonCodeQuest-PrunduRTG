"""Notification centre: history, read / unread, read-all (spec §8)."""

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.authz import Resource
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import NotFound
from app.notifications import service
from app.notifications.models import Notification
from app.notifications.schemas import NotificationOut, ReadAllOut

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=list[NotificationOut])
async def list_notifications(
    since: datetime | None = Query(None, description="Doar notificările create după acest moment (reconectare)."),
    limit: int = Query(100, ge=1, le=200),
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> list[NotificationOut]:
    """The caller's own notifications, newest first."""
    await require(session, principal, "notification.list")
    return await service.list_for(session, principal.user.id, since, limit)


@router.post("/read-all", response_model=ReadAllOut)
async def read_all(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> ReadAllOut:
    await require(session, principal, "notification.list")
    return ReadAllOut(updated=await service.mark_all_read(session, principal.user.id))


@router.post("/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def read_one(
    notification_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> Response:
    row = await session.get(Notification, notification_id)
    # Someone else's notification looks exactly like a missing one (no id enumeration).
    if row is None or row.user_id != principal.user.id:
        raise NotFound("Notificarea nu există.")
    await require(session, principal, "notification.read", Resource("notification", row.id, owner_id=row.user_id))
    await service.mark_read(session, row)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
