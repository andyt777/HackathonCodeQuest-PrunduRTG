"""Authentication use cases: register, login, refresh (with rotation), logout, device revocation."""

import base64
import hashlib
import hmac
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core import events
from app.auth.models import Device, RefreshToken
from app.auth.schemas import DeviceInfo, LoginRequest, PreloginResponse, RegisterRequest, TokenPair
from app.core.config import get_settings
from app.core.errors import Conflict, Unauthorized
from app.notifications import service as notifications
from app.core.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    password_needs_rehash,
    verify_password,
)
from app.users.models import User

INVALID_CREDENTIALS = "Email sau parolă greșite."


async def prelogin(session: AsyncSession, email: str) -> PreloginResponse:
    """Returns the KDF salt for an email. Unknown emails get a fake salt that is stable
    (HMAC of the email under a server key), so the answer does not reveal whether the
    account exists."""
    salt = await session.scalar(select(User.kdf_salt).where(User.email == email, User.type == "human"))
    if salt is None:
        key = hashlib.sha256(b"RETEAUA-prelogin-v1" + get_settings().require_jwt_secret().encode()).digest()
        salt = hmac.new(key, email.encode(), hashlib.sha256).digest()[:16]
    return PreloginResponse(salt=base64.b64encode(salt).decode())


async def _issue_tokens(session: AsyncSession, user: User, device: Device) -> TokenPair:
    settings = get_settings()
    raw = new_refresh_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            device_id=device.id,
            token_hash=hash_token(raw),
            expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_days),
        )
    )
    return TokenPair(
        access_token=create_access_token(user.id, device.id),
        refresh_token=raw,
        expires_in=settings.access_token_minutes * 60,
        device_id=device.id,
        user_id=user.id,
    )


async def _revoke_device_tokens(session: AsyncSession, device_id: uuid.UUID) -> None:
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.device_id == device_id, RefreshToken.revoked.is_(False))
        .values(revoked=True)
    )


async def _device_for_login(session: AsyncSession, user: User, info: DeviceInfo) -> Device:
    """Reuse the caller's device if it is theirs and not revoked; otherwise register a new one."""
    if info.id is not None:
        device = await session.get(Device, info.id)
        if device is not None and device.user_id == user.id and device.status != "revoked":
            # A fresh login on this device invalidates any refresh token issued before it.
            await _revoke_device_tokens(session, device.id)
            device.status = "active"
            device.name, device.model = info.name, info.model
            device.last_seen = datetime.now(UTC)
            return device
    device = Device(user_id=user.id, name=info.name, model=info.model)
    session.add(device)
    await session.flush()
    return device


async def register(session: AsyncSession, req: RegisterRequest) -> TokenPair:
    user = User(
        name=req.name.strip(),
        email=req.email,
        password_hash=hash_password(req.auth_key),
        ecdh_public_key=req.public_keys.ecdh,
        mlkem_public_key=req.public_keys.mlkem,
        sign_public_key=req.public_keys.sign,
        encrypted_key_backup=req.key_backup.ciphertext,
        kdf_salt=req.key_backup.salt,
    )
    session.add(user)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise Conflict("email_taken", "Există deja un cont cu acest email.") from None

    device = Device(user_id=user.id, name=req.device.name, model=req.device.model)
    session.add(device)
    await session.flush()
    tokens = await _issue_tokens(session, user, device)
    await audit.record(
        session, action="auth.register", actor_id=user.id, device_id=device.id,
        resource_type="user", resource_id=user.id,
    )
    await session.commit()
    return tokens


async def login(session: AsyncSession, req: LoginRequest) -> TokenPair:
    user = await session.scalar(select(User).where(User.email == req.email))
    # verify_password runs a full argon2 check even for unknown emails (constant-ish time).
    if not verify_password(user.password_hash if user else None, req.auth_key) or user is None:
        await audit.record(
            session, action="auth.login", decision="deny",
            actor_id=user.id if user else None, actor_type="human" if user else "anonymous",
            reason="invalid_credentials",
        )
        await session.commit()
        raise Unauthorized("invalid_credentials", INVALID_CREDENTIALS)

    if user.status != "active" or user.type != "human":
        await audit.record(
            session, action="auth.login", decision="deny", actor_id=user.id,
            actor_type=user.type, reason=f"user_{user.status}",
        )
        await session.commit()
        raise Unauthorized("user_inactive", "Contul este suspendat.")

    if password_needs_rehash(user.password_hash or ""):
        user.password_hash = hash_password(req.auth_key)

    device = await _device_for_login(session, user, req.device)
    tokens = await _issue_tokens(session, user, device)
    await audit.record(session, action="auth.login", actor_id=user.id, device_id=device.id)
    await session.commit()
    return tokens


async def refresh(session: AsyncSession, raw_token: str) -> TokenPair:
    # FOR UPDATE: two concurrent refreshes with the same token cannot both succeed.
    token = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)).with_for_update()
    )
    if token is None:
        raise Unauthorized()

    if token.revoked:
        # A rotated token was presented again: it was copied/stolen. Kill the whole device session,
        # including access tokens already issued to whoever rotated it first.
        await _revoke_device_tokens(session, token.device_id)
        device = await session.get(Device, token.device_id)
        if device is not None and device.status == "active":
            device.status = "signed_out"
        await audit.record(
            session, action="auth.refresh", decision="deny", actor_id=token.user_id,
            device_id=token.device_id, reason="refresh_token_reuse",
        )
        await session.commit()
        raise Unauthorized("token_reused", "Sesiunea a fost închisă din motive de securitate.")

    if token.expires_at <= datetime.now(UTC):
        raise Unauthorized("token_expired", "Sesiunea a expirat. Autentifică-te din nou.")

    user = await session.get(User, token.user_id)
    device = await session.get(Device, token.device_id)
    if device is None or device.status == "revoked":
        raise Unauthorized("device_revoked", "Acces revocat de liderul grupului.")
    if user is None or user.status != "active" or device.status != "active":
        raise Unauthorized()

    token.revoked = True  # rotation: every refresh token is single-use
    tokens = await _issue_tokens(session, user, device)
    device.last_seen = datetime.now(UTC)
    await session.commit()
    return tokens


async def logout(session: AsyncSession, user: User, device: Device) -> None:
    await _revoke_device_tokens(session, device.id)
    device.status = "signed_out"  # also invalidates the current access token immediately
    await audit.record(session, action="auth.logout", actor_id=user.id, device_id=device.id)
    await session.commit()


async def revoke_device(session: AsyncSession, actor: User, actor_device: Device, device: Device) -> Device:
    if device.status != "revoked":
        device.status = "revoked"
        device.revoked_at = datetime.now(UTC)
        device.revoked_by = actor.id
        await _revoke_device_tokens(session, device.id)
        await audit.record(
            session, action="device.revoke", actor_id=actor.id, device_id=actor_device.id,
            resource_type="device", resource_id=device.id, payload={"owner_id": str(device.user_id)},
        )
        # The phone wipes its keys on this event (WebSocket) or on its next request (401 device_revoked).
        await events.emit(
            session, "device.revoked", actor_id=actor.id, target_ids=[device.user_id], device_id=str(device.id)
        )
        # Tells the owner and cuts the device's live connection (WS event device.revoked).
        await notifications.device_revoked(session, device, actor)
        await session.commit()
    return device
