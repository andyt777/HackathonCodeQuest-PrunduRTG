import uuid
from datetime import date, datetime

from pydantic import BaseModel, Field


class MeetingCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    participant_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    group_id: uuid.UUID | None = None


class PersonOut(BaseModel):
    id: uuid.UUID
    name: str
    type: str


class SuggestionCounts(BaseModel):
    pending: int = 0
    approved: int = 0
    rejected: int = 0


class MeetingOut(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    organizer: PersonOut
    is_organizer: bool
    group_id: uuid.UUID | None
    participants: list[PersonOut]
    chunk_count: int
    recorded_ms: int
    suggestions: SuggestionCounts
    ai_from_cache: bool
    created_at: datetime
    ended_at: datetime | None


class TranscriptLine(BaseModel):
    seq: int
    start_ms: int
    text: str
    from_cache: bool


class MeetingDetail(MeetingOut):
    transcript: list[TranscriptLine]
    summary: str | None
    decisions: list[str]


class ChunkOut(BaseModel):
    seq: int
    duration_ms: int
    chunk_count: int
    recorded_ms: int
    text: str
    from_cache: bool


class SuggestionOut(BaseModel):
    id: uuid.UUID
    position: int
    status: str
    title: str
    description: str
    responsible: str | None
    assignee: PersonOut | None
    deadline: date | None
    minute: int | None
    quote: str
    quote_verified: bool
    task_id: uuid.UUID | None
    decided_at: datetime | None


class SuggestionApprove(BaseModel):
    """Optional edits made by the organizer before approving."""

    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    assignee_id: uuid.UUID | None = None
    deadline: date | None = None
    # Id of the encrypted task the phone created from this suggestion (E3 integration).
    task_id: uuid.UUID | None = None
