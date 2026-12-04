"""Central authorization: authorize(user, action, resource) -> ALLOW | DENY (spec §6).

Every access decision in the API goes through this module. Rules are plain Python,
deterministic and unit-tested; no LLM ever takes part in an access decision.
Unknown actions are denied (default deny).
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, Protocol


class Decision(StrEnum):
    ALLOW = "ALLOW"
    DENY = "DENY"


class Subject(Protocol):
    id: uuid.UUID
    type: str
    role: str
    status: str


@dataclass(frozen=True)
class Resource:
    type: str
    id: Any = None
    owner_id: uuid.UUID | None = None
    attrs: dict[str, Any] = field(default_factory=dict)


def _is_human(u: Subject) -> bool:
    return u.type == "human" and u.role != "agent"


def _is_manager(u: Subject) -> bool:
    return _is_human(u) and u.role == "manager"


def _owns(u: Subject, r: Resource | None) -> bool:
    return r is not None and r.owner_id is not None and r.owner_id == u.id


def _participates(u: Subject, r: Resource | None) -> bool:
    return r is not None and u.id in r.attrs.get("participant_ids", ())


Rule = Callable[[Subject, Resource | None], bool]

POLICIES: dict[str, Rule] = {
    # Own profile and own encrypted key backup.
    "user.read_self": lambda u, r: True,
    "user.read_key_backup": lambda u, r: _is_human(u) and _owns(u, r),
    # Public keys are public by design: needed by anyone who wraps a task key for that user.
    "user.read_public_keys": lambda u, r: True,
    # Devices: everyone sees their own; managers see all.
    "device.list_own": lambda u, r: _is_human(u),
    "device.list_all": lambda u, r: _is_manager(u),
    # Revocation: managers any device, users their own device.
    # Leaders revoking devices of their group members is added with groups (E3).
    "device.revoke": lambda u, r: _is_manager(u) or (_is_human(u) and _owns(u, r)),
    # Verifying the audit chain exposes metadata of all users: managers only.
    "audit.verify": lambda u, r: _is_manager(u),
    # Meetings (spec §6, §11): leaders and managers organise them; participants and
    # managers can read them; only the organizer records, ends and decides on suggestions.
    "meeting.create": lambda u, r: _is_human(u) and u.role in ("leader", "manager"),
    "meeting.list": lambda u, r: _is_human(u),
    "meeting.read": lambda u, r: _is_human(u) and (_owns(u, r) or _is_manager(u) or _participates(u, r)),
    "meeting.record": lambda u, r: _is_human(u) and _owns(u, r),
    "meeting.decide": lambda u, r: _is_human(u) and _owns(u, r),
}


def authorize(user: Subject, action: str, resource: Resource | None = None) -> Decision:
    if user.status != "active":
        return Decision.DENY
    rule = POLICIES.get(action)
    if rule is None:
        return Decision.DENY
    return Decision.ALLOW if rule(user, resource) else Decision.DENY
