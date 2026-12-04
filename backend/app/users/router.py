import base64
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.authz import Resource
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import NotFound
from app.users.models import User

router = APIRouter(prefix="/users", tags=["users"])


def _b64(value: bytes | None) -> str | None:
    return base64.b64encode(value).decode() if value is not None else None


class UserMe(BaseModel):
    id: uuid.UUID
    type: str
    name: str
    email: str
    role: str
    clearance: str
    status: str
    created_at: datetime


class PublicKeysOut(BaseModel):
    user_id: uuid.UUID
    name: str
    ecdh: str | None
    mlkem: str | None
    sign: str | None


class KeyBackupOut(BaseModel):
    ciphertext: str | None
    salt: str | None


class DirectoryEntry(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    role: str
    clearance: str
    status: str
    email: str | None = None  # only shown to managers


@router.get("", response_model=list[DirectoryEntry])
async def directory(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> list[DirectoryEntry]:
    """Company directory, used to pick group members and assignees."""
    await require(session, principal, "user.directory")
    show_email = principal.user.role == "manager"
    users = (await session.scalars(select(User).where(User.status != "disabled").order_by(User.name))).all()
    return [
        DirectoryEntry(
            id=u.id, name=u.name, type=u.type, role=u.role, clearance=u.clearance, status=u.status,
            email=u.email if show_email else None,
        )
        for u in users
    ]


@router.get("/me", response_model=UserMe)
async def me(principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)) -> UserMe:
    await require(session, principal, "user.read_self")
    u = principal.user
    return UserMe(
        id=u.id, type=u.type, name=u.name, email=u.email, role=u.role,
        clearance=u.clearance, status=u.status, created_at=u.created_at,
    )


@router.get("/me/key-backup", response_model=KeyBackupOut)
async def my_key_backup(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> KeyBackupOut:
    """The password-encrypted private keys, for recovery on a new phone. Useless without the password."""
    u = principal.user
    await require(session, principal, "user.read_key_backup", Resource("user", u.id, owner_id=u.id))
    return KeyBackupOut(ciphertext=_b64(u.encrypted_key_backup), salt=_b64(u.kdf_salt))


@router.get("/{user_id}/public-keys", response_model=PublicKeysOut)
async def public_keys(
    user_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> PublicKeysOut:
    await require(session, principal, "user.read_public_keys", Resource("user", user_id))
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("Utilizatorul nu există.")
    return PublicKeysOut(
        user_id=user.id, name=user.name, ecdh=_b64(user.ecdh_public_key),
        mlkem=_b64(user.mlkem_public_key), sign=_b64(user.sign_public_key),
    )
