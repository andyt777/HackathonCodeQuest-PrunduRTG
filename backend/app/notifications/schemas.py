import uuid
from datetime import datetime

from pydantic import BaseModel


class PersonOut(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    role: str
    clearance: str


class ReceiptOut(BaseModel):
    user: PersonOut
    read_at: datetime | None


class NotificationOut(BaseModel):
    id: uuid.UUID
    event_id: uuid.UUID
    type: str
    task_id: uuid.UUID | None
    actor: PersonOut | None
    body: str
    created_at: datetime
    read_at: datetime | None
    seal_verified: bool
    # Only on the delegator's copy: who of the other recipients of this event has read it.
    receipts: list[ReceiptOut] | None = None


class ReadAllOut(BaseModel):
    updated: int
