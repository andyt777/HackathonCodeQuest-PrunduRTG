"""Imports every ORM model so Base.metadata is complete (used by Alembic and tests)."""

from app.audit.models import AuditEvent
from app.auth.models import Device, RefreshToken
from app.core.signatures import Signature
from app.dispatch.models import DispatchProposal
from app.groups.models import Group, GroupMember
from app.meetings.models import Meeting, MeetingChunk, MeetingParticipant, MeetingSuggestion
from app.notifications.models import Notification
from app.skills.models import Skill, UserSkill
from app.tasks.models import Task, TaskAssignment, TaskKeyEnvelope
from app.users.models import User

__all__ = [
    "AuditEvent", "Device", "DispatchProposal", "Group", "GroupMember", "Meeting", "MeetingChunk",
    "MeetingParticipant", "MeetingSuggestion", "Notification", "RefreshToken", "Signature", "Skill", "Task",
    "TaskAssignment", "TaskKeyEnvelope", "User", "UserSkill",
]
