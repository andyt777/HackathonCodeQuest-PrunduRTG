import uuid
from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import service
from app.auth.models import Device
from app.core.authz import Decision, Resource, authorize
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import NotFound
from app.groups.service import leads_user
from app.users.models import User

router = APIRouter(prefix="/devices", tags=["devices"])


class DeviceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    model: str
    status: str
    last_seen: datetime
    created_at: datetime
    revoked_at: datetime | None
    is_current: bool = False


def _out(device: Device, current_id: uuid.UUID) -> DeviceOut:
    out = DeviceOut.model_validate(device)
    out.is_current = device.id == current_id
    return out


@router.get("", response_model=list[DeviceOut])
async def list_devices(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> list[DeviceOut]:
    """Own devices for everyone; all devices for managers."""
    await require(session, principal, "device.list_own")
    query = select(Device).order_by(Device.created_at)
    if authorize(principal.user, "device.list_all") is not Decision.ALLOW:
        query = query.where(Device.user_id == principal.user.id)
    devices = (await session.scalars(query)).all()
    return [_out(d, principal.device.id) for d in devices]


@router.post("/{device_id}/revoke", response_model=DeviceOut)
async def revoke(
    device_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> DeviceOut:
    device = await session.get(Device, device_id)
    if device is None:
        raise NotFound("Dispozitivul nu există.")
    owner = await session.get(User, device.user_id)
    # Leaders may revoke devices of ordinary members/agents of their groups only.
    leads_owner = (
        owner is not None
        and owner.role in ("member", "agent")
        and await leads_user(session, principal.user.id, device.user_id)
    )
    await require(
        session, principal, "device.revoke",
        Resource("device", device.id, owner_id=device.user_id, attrs={"leads_owner": leads_owner}),
    )
    device = await service.revoke_device(session, principal.user, principal.device, device)
    return _out(device, principal.device.id)
