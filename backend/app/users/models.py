import uuid
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, DateTime, LargeBinary, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

USER_TYPES = ("human", "agent")
ROLES = ("manager", "leader", "member", "agent")
CLEARANCES = ("nesecret", "confidential", "secret")
USER_STATUSES = ("active", "quarantined", "disabled")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def utcnow() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(_in("type", USER_TYPES), name="ck_users_type"),
        CheckConstraint(_in("role", ROLES), name="ck_users_role"),
        CheckConstraint(_in("clearance", CLEARANCES), name="ck_users_clearance"),
        CheckConstraint(_in("status", USER_STATUSES), name="ck_users_status"),
    )

    # Random UUIDs instead of sequential ids: identifiers cannot be guessed or enumerated.
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    type: Mapped[str] = mapped_column(String(10), default="human")
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    # NULL for agents: they never log in with a password.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(10), default="member")
    clearance: Mapped[str] = mapped_column(String(15), default="nesecret")

    # Public keys generated on the phone (E2). The server never sees private keys.
    ecdh_public_key: Mapped[bytes | None] = mapped_column(LargeBinary)   # P-256
    mlkem_public_key: Mapped[bytes | None] = mapped_column(LargeBinary)  # ML-KEM-768
    sign_public_key: Mapped[bytes | None] = mapped_column(LargeBinary)   # Ed25519
    # Private keys encrypted on the phone with a password-derived key (PBKDF2 + AES-GCM).
    encrypted_key_backup: Mapped[bytes | None] = mapped_column(LargeBinary)
    kdf_salt: Mapped[bytes | None] = mapped_column(LargeBinary)

    status: Mapped[str] = mapped_column(String(12), default="active")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
