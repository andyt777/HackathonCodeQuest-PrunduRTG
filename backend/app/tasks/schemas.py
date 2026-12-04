import base64
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.auth.schemas import _b64

# AES-GCM output: nonce(12) + ciphertext + tag(16)
EncryptedTitle = Annotated[bytes, _b64(28, 28 + 1024)]
EncryptedText = Annotated[bytes, _b64(28, 28 + 64 * 1024)]
EncryptedNote = Annotated[bytes, _b64(29, 28 + 4 * 1024)]  # at least one byte of plaintext

Classification = Literal["nesecret", "confidential", "secret"]
Priority = Literal["scazuta", "normala", "ridicata", "urgenta"]
Status = Literal["nou", "acceptat", "in_lucru", "in_revizuire", "finalizat", "refuzat", "anulat"]
View = Literal["all", "mine", "created", "group", "overdue", "folder"]


class EnvelopeIn(BaseModel):
    user_id: uuid.UUID
    key_version: int = Field(ge=1)
    ephemeral_pub: Annotated[bytes, _b64(65, 65)]  # uncompressed P-256 point
    mlkem_ciphertext: Annotated[bytes, _b64(1088, 1088)]  # ML-KEM-768 ciphertext
    nonce: Annotated[bytes, _b64(12, 12)]
    ciphertext: Annotated[bytes, _b64(48, 48)]  # 32-byte key + 16-byte tag


class TaskCreate(BaseModel):
    id: uuid.UUID = Field(description="Generat pe telefon: face parte din datele asociate AES-GCM")
    group_id: uuid.UUID | None = Field(default=None, description="Grupul căruia i se atribuie taskul")
    classification: Classification = "nesecret"
    priority: Priority = "normala"
    deadline: datetime | None = None
    title: EncryptedTitle
    description: EncryptedText
    category: str | None = Field(default=None, max_length=60, description="Competența (categoria) taskului")
    envelopes: list[EnvelopeIn] = Field(min_length=1, max_length=50)
    signature: Annotated[bytes, _b64(64, 64)] | None = Field(default=None, description="Ed25519, semnată pe telefon")


class SubtaskCreate(BaseModel):
    id: uuid.UUID
    assignee_id: uuid.UUID = Field(description="Membrul grupului care execută subtaskul")
    classification: Classification
    priority: Priority = "normala"
    deadline: datetime | None = None
    title: EncryptedTitle
    description: EncryptedText
    category: str | None = Field(default=None, max_length=60)
    envelopes: list[EnvelopeIn] = Field(min_length=1, max_length=50)
    signature: Annotated[bytes, _b64(64, 64)] | None = Field(default=None, description="Ed25519, semnată pe telefon")


class DelegateRequest(BaseModel):
    """Delegate to ONE user or to ONE group (then every member gets the key)."""

    to_user_id: uuid.UUID | None = None
    to_group_id: uuid.UUID | None = None
    # The task key wrapped on the delegator's phone for every new recipient (current key version).
    envelopes: list[EnvelopeIn] = Field(min_length=1, max_length=50)
    handoff_note: EncryptedNote | None = None
    proposal_id: uuid.UUID | None = Field(default=None, description="Propunerea Dispecerului aprobată")
    signature: Annotated[bytes, _b64(64, 64)] | None = Field(default=None, description="Ed25519, semnată pe telefon")


class RekeyRequest(BaseModel):
    """Closing the circle: content re-encrypted with a NEW task key (version + 1), wrapped only
    for the people who still need it."""

    key_version: int = Field(ge=2)
    title: EncryptedTitle
    description: EncryptedText
    result: EncryptedText | None = None
    envelopes: list[EnvelopeIn] = Field(min_length=1, max_length=50)
    signature: Annotated[bytes, _b64(64, 64)] | None = Field(default=None, description="Ed25519, semnată pe telefon")


class StatusChange(BaseModel):
    status: Status
    # Both encrypted on the phone with the task key.
    reason: EncryptedNote | None = Field(default=None, description="Obligatoriu la refuz")
    result: EncryptedText | None = Field(default=None, description="Rezultatul, la trimiterea spre revizuire")
    signature: Annotated[bytes, _b64(64, 64)] | None = Field(default=None, description="Ed25519, semnată pe telefon")


def b64(value: bytes | None) -> str | None:
    return base64.b64encode(value).decode() if value is not None else None


class EnvelopeOut(BaseModel):
    user_id: uuid.UUID
    key_version: int
    ephemeral_pub: str
    mlkem_ciphertext: str
    nonce: str
    ciphertext: str


class AssignmentOut(BaseModel):
    id: uuid.UUID
    assignee_id: uuid.UUID
    assignee_name: str
    assignee_type: str
    group_id: uuid.UUID | None
    delegated_by: uuid.UUID
    status: str
    created_at: datetime
    refusal_reason: str | None  # ciphertext
    handoff_note: str | None  # ciphertext, encrypted with the task key


class Progress(BaseModel):
    done: int
    total: int


class SubtaskSummary(BaseModel):
    """Metadata only – the subtask content is encrypted with its own key."""

    id: uuid.UUID
    status: str
    classification: str
    deadline: datetime | None
    assignee_name: str | None
    i_have_key: bool


class TaskOut(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    group_id: uuid.UUID | None
    creator_id: uuid.UUID
    status: str
    priority: str
    classification: str
    deadline: datetime | None
    delegation_count: int
    key_version: int
    created_at: datetime
    accepted_at: datetime | None
    completed_at: datetime | None
    # Ciphertext (base64). Decrypted only on the phone.
    title: str
    description: str
    result: str | None
    my_envelope: EnvelopeOut | None
    assignments: list[AssignmentOut]
    progress: Progress
    # The circle (spec §5): who holds the current key, and who held an older one (cut off at rekey).
    key_holders: list[uuid.UUID]
    former_holders: list[uuid.UUID]
    circle_closed: bool
    # Who must receive the new key when the circle is closed (only when "rekey" is allowed).
    rekey_recipients: list[uuid.UUID] | None = None
    category: str | None
    delegation_limit: int
    returned: bool
    # Who signed the current content (creator at creation, or whoever closed the circle) – the
    # phone verifies it with that person's public key before showing the task (spec §10).
    content_signature: str | None
    content_signed_by: uuid.UUID | None
    content_signed_action: str | None
    # What the caller may do now (computed by authorize()); the UI shows only these buttons.
    allowed_actions: list[str]
    subtasks: list[SubtaskSummary] | None = None
