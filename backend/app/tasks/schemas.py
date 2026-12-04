import base64
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.auth.schemas import _b64

# AES-GCM output: nonce(12) + ciphertext + tag(16)
EncryptedTitle = Annotated[bytes, _b64(28, 28 + 1024)]
EncryptedText = Annotated[bytes, _b64(28, 28 + 64 * 1024)]

Classification = Literal["nesecret", "confidential", "secret"]
Priority = Literal["scazuta", "normala", "ridicata", "urgenta"]


class EnvelopeIn(BaseModel):
    user_id: uuid.UUID
    key_version: int = Field(ge=1)
    ephemeral_pub: Annotated[bytes, _b64(65, 65)]  # uncompressed P-256 point
    mlkem_ciphertext: Annotated[bytes, _b64(1088, 1088)]  # ML-KEM-768 ciphertext
    nonce: Annotated[bytes, _b64(12, 12)]
    ciphertext: Annotated[bytes, _b64(48, 48)]  # 32-byte key + 16-byte tag


class TaskCreate(BaseModel):
    id: uuid.UUID = Field(description="Generat pe telefon: face parte din datele asociate AES-GCM")
    classification: Classification = "nesecret"
    priority: Priority = "normala"
    deadline: datetime | None = None
    title: EncryptedTitle
    description: EncryptedText
    envelopes: list[EnvelopeIn] = Field(min_length=1, max_length=50)


def b64(value: bytes | None) -> str | None:
    return base64.b64encode(value).decode() if value is not None else None


class EnvelopeOut(BaseModel):
    user_id: uuid.UUID
    key_version: int
    ephemeral_pub: str
    mlkem_ciphertext: str
    nonce: str
    ciphertext: str


class TaskOut(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    creator_id: uuid.UUID
    status: str
    priority: str
    classification: str
    deadline: datetime | None
    delegation_count: int
    key_version: int
    created_at: datetime
    # Ciphertext (base64). Decrypted only on the phone.
    title: str
    description: str
    result: str | None
    # The caller's own envelope for the current key version.
    my_envelope: EnvelopeOut | None
