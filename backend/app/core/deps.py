"""Request dependencies: the authenticated principal and authorization enforcement."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.auth.models import Device
from app.core.authz import Decision, Resource, authorize
from app.core.db import get_session
from app.core.errors import Forbidden, Unauthorized
from app.core.security import decode_access_token
from app.users.models import User

_bearer = HTTPBearer(auto_error=False)
_LAST_SEEN_RESOLUTION = timedelta(minutes=1)


@dataclass
class Principal:
    user: User
    device: Device


async def get_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
) -> Principal:
    """Validates the access token AND re-reads user/device state on every request,
    so revocation, quarantine or deactivation take effect immediately (not after 15 min)."""
    if credentials is None:
        raise Unauthorized("token_missing", "Autentificare necesară.")
    try:
        claims = decode_access_token(credentials.credentials)
    except (jwt.PyJWTError, ValueError, KeyError):
        raise Unauthorized() from None

    user = await session.get(User, claims.user_id)
    device = await session.get(Device, claims.device_id)
    if user is None or device is None or device.user_id != user.id:
        raise Unauthorized()
    if device.status == "revoked":
        raise Unauthorized("device_revoked", "Acces revocat de liderul grupului.")
    if device.status != "active":
        raise Unauthorized("signed_out", "Te-ai deconectat de pe acest dispozitiv.")
    if user.status != "active":
        raise Unauthorized("user_inactive", "Contul este suspendat.")

    now = datetime.now(UTC)
    if now - device.last_seen > _LAST_SEEN_RESOLUTION:
        device.last_seen = now
        await session.commit()
    return Principal(user=user, device=device)


async def require(
    session: AsyncSession,
    principal: Principal,
    action: str,
    resource: Resource | None = None,
) -> None:
    """Raise 403 unless authorize() allows the action. Every denial is written to the audit log."""
    if authorize(principal.user, action, resource) is Decision.ALLOW:
        return
    await audit.record(
        session,
        action=action,
        decision="deny",
        actor_id=principal.user.id,
        actor_type=principal.user.type,
        device_id=principal.device.id,
        resource_type=resource.type if resource else None,
        resource_id=resource.id if resource else None,
        reason="authorize_denied",
    )
    await session.commit()
    raise Forbidden()
