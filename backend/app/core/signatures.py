"""Ed25519 signatures on sensitive actions (spec §10 "Autenticitate", criterion 5).

The phone signs, with the user's Ed25519 key (generated on the phone, E2), a canonical
description of the action; the server verifies it against the public key registered at sign-up.
The signature binds the action to the exact ciphertext / key envelopes, so a compromised server
can neither forge an action nor swap content or envelopes behind it.

Message format (shared with mobile/src/crypto/signature.ts – keep them identical):

    "RETEAUA-sig-v1\\n" + canonical JSON (sorted keys, no spaces, UTF-8)

    create   {"a":"task.create","cls","grp","h","par","task","to","v":1}
    delegate {"a":"task.delegate","env","task","to","v"}
    status   {"a":"task.status","h","st","task","v"}
    rekey    {"a":"task.rekey","h","task","v"}
"""

import hashlib
import json
import uuid
from collections.abc import Iterable
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from sqlalchemy import DateTime, ForeignKey, LargeBinary, String, Uuid
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.core.config import get_settings
from app.core.db import Base
from app.core.errors import AppError
from app.users.models import User, utcnow

PREFIX = b"RETEAUA-sig-v1\n"


class Signature(Base):
    """Every verified signature, kept as evidence (spec §15 `signatures`)."""

    __tablename__ = "signatures"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    resource_type: Mapped[str] = mapped_column(String(32))
    resource_id: Mapped[str] = mapped_column(String(64), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    action: Mapped[str] = mapped_column(String(32))
    signature: Mapped[bytes] = mapped_column(LargeBinary)
    payload_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[Any] = mapped_column(DateTime(timezone=True), default=utcnow)


def sha256_hex(*parts: bytes) -> str:
    h = hashlib.sha256()
    for p in parts:
        h.update(p)
    return h.hexdigest()


def envelopes_hash(envelopes: Iterable[Any]) -> str:
    """Binds a delegation/rekey signature to the exact key envelopes (sorted by recipient id)."""
    parts: list[bytes] = []
    for e in sorted(envelopes, key=lambda x: str(x.user_id)):
        parts += [str(e.user_id).encode(), e.ephemeral_pub, e.mlkem_ciphertext, e.nonce, e.ciphertext]
    return sha256_hex(*parts)


def message(fields: dict[str, Any]) -> bytes:
    body = json.dumps(fields, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return PREFIX + body.encode("utf-8")


async def verify(
    session: AsyncSession,
    user: User,
    fields: dict[str, Any],
    signature: bytes | None,
    *,
    resource_type: str,
    resource_id: uuid.UUID | str,
) -> dict[str, Any]:
    """Verify (and record) the signature of an action. Returns the audit fragment.

    A missing signature is accepted only while SIGNATURES_REQUIRED is false (until every client
    signs); an INVALID signature is always rejected.
    """
    msg = message(fields)
    payload_hash = hashlib.sha256(msg).hexdigest()
    if signature is None:
        if get_settings().signatures_required:
            raise AppError(422, "signature_required", "Acțiunea trebuie semnată pe telefon.")
        return {"signed": False, "payload_hash": payload_hash}
    if user.sign_public_key is None:
        raise AppError(422, "no_signing_key", "Contul nu are o cheie de semnătură.")
    try:
        Ed25519PublicKey.from_public_bytes(user.sign_public_key).verify(signature, msg)
    except (InvalidSignature, ValueError):
        raise AppError(422, "invalid_signature", "Semnătura acțiunii nu este validă.") from None
    session.add(
        Signature(
            resource_type=resource_type, resource_id=str(resource_id), user_id=user.id,
            action=fields["a"], signature=signature, payload_hash=payload_hash,
        )
    )
    return {"signed": True, "payload_hash": payload_hash}
