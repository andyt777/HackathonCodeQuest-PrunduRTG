"""Credential hashing (argon2id over the client-derived auth key), access tokens (JWT HS256) and opaque refresh tokens."""

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from argon2.low_level import Type

from app.core.config import get_settings

# argon2id with the library's RFC 9106 "low memory" profile (t=3, m=64 MiB, p=4).
_hasher = PasswordHasher(type=Type.ID)

# Verified against when the email is unknown, so a failed login costs the same time
# whether or not the account exists (prevents user enumeration by timing).
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))

JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_TYPE = "access"


def hash_password(password: str | bytes) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str | bytes) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


@dataclass(frozen=True)
class AccessClaims:
    user_id: uuid.UUID
    device_id: uuid.UUID


def create_access_token(user_id: uuid.UUID, device_id: uuid.UUID, now: datetime | None = None) -> str:
    settings = get_settings()
    issued = now or datetime.now(UTC)
    payload = {
        "iss": settings.jwt_issuer,
        "sub": str(user_id),
        "did": str(device_id),
        "typ": ACCESS_TOKEN_TYPE,
        "jti": secrets.token_hex(8),
        "iat": issued,
        "exp": issued + timedelta(minutes=settings.access_token_minutes),
    }
    return jwt.encode(payload, settings.require_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> AccessClaims:
    """Raises jwt.PyJWTError (or ValueError) on any invalid, expired or forged token."""
    settings = get_settings()
    payload = jwt.decode(
        token,
        settings.require_jwt_secret(),
        algorithms=[JWT_ALGORITHM],  # fixed list: rejects "none" and algorithm confusion
        issuer=settings.jwt_issuer,
        options={"require": ["exp", "iat", "sub", "iss"]},
    )
    if payload.get("typ") != ACCESS_TOKEN_TYPE:
        raise ValueError("wrong token type")
    return AccessClaims(user_id=uuid.UUID(payload["sub"]), device_id=uuid.UUID(payload["did"]))


def new_refresh_token() -> str:
    """Opaque 256-bit random token. Only its SHA-256 is stored server-side."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
