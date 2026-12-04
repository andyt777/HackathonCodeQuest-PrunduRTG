"""Imports every ORM model so Base.metadata is complete (used by Alembic and tests)."""

from app.audit.models import AuditEvent
from app.auth.models import Device, RefreshToken
from app.meetings.models import Meeting, MeetingChunk, MeetingParticipant, MeetingSuggestion
from app.users.models import User

__all__ = [
    "AuditEvent",
    "Device",
    "Meeting",
    "MeetingChunk",
    "MeetingParticipant",
    "MeetingSuggestion",
    "RefreshToken",
    "User",
]
