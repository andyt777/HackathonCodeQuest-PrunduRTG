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


def _attr(r: Resource | None, name: str) -> bool:
    """A boolean fact about the resource, computed by the caller from the database."""
    return r is not None and r.attrs.get(name) is True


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
    # Revocation: managers any device, leaders the devices of their group members, users their own.
    "device.revoke": lambda u, r: _is_manager(u)
    or (_is_human(u) and _owns(u, r))
    or (_is_human(u) and u.role == "leader" and _attr(r, "leads_owner")),
    # Verifying the audit chain exposes metadata of all users: managers only.
    "audit.verify": lambda u, r: _is_manager(u),
    # Directory of colleagues (names/roles) for picking members and assignees.
    "user.directory": lambda u, r: _is_human(u),
    # Groups (spec §6): the manager creates groups and appoints leaders; leaders manage members.
    "group.create": lambda u, r: _is_manager(u),
    "group.list_all": lambda u, r: _is_manager(u),
    "group.manage_members": lambda u, r: _is_manager(u)
    or (_is_human(u) and r is not None and r.attrs.get("leader_id") == u.id),
    # Tasks. Managers create tasks for any group, leaders only for their own group.
    "task.create": lambda u, r: _is_manager(u)
    or (_is_human(u) and u.role == "leader" and (r is None or r.attrs.get("group_leader_id") in (None, u.id))),
    # Reading requires holding the task key: being in the circle is the access rule,
    # enforced here AND cryptographically.
    "task.read": lambda u, r: _attr(r, "has_key"),
    # Only the leader of the task's group splits it into subtasks (spec §7).
    "task.create_subtask": lambda u, r: _is_human(u) and _attr(r, "has_key") and _attr(r, "is_group_leader"),
    # The executor moves their own work forward.
    "task.accept": lambda u, r: _attr(r, "has_key") and _attr(r, "is_assignee"),
    "task.refuse": lambda u, r: _attr(r, "has_key") and _attr(r, "is_assignee"),
    "task.start": lambda u, r: _attr(r, "has_key") and _attr(r, "is_assignee"),
    "task.submit": lambda u, r: _attr(r, "has_key") and _attr(r, "is_assignee"),
    # Review: whoever assigned the task or the group leader – never the executor themself
    # (separation of duties). Agents can never approve (spec §6).
    "task.approve": lambda u, r: _is_human(u) and _attr(r, "has_key") and _can_review(r),
    "task.reject": lambda u, r: _is_human(u) and _attr(r, "has_key") and _can_review(r),
    "task.cancel": lambda u, r: _is_human(u) and (_attr(r, "is_creator") or _is_manager(u)),
    # Delegation (spec §6–7): whoever currently holds the work (executor, its creator or the group
    # leader) and holds the key. Agents never delegate. The numeric rules are checked by the service.
    "task.delegate": lambda u, r: _is_human(u)
    and _attr(r, "has_key")
    and (_attr(r, "is_assignee") or _attr(r, "is_creator") or _attr(r, "is_group_leader")),
    "task.withdraw": lambda u, r: _is_human(u) and _attr(r, "is_delegator"),
    # Closing the circle (rekey after completion): the creator or the group leader – people who
    # keep access anyway (the one who generates the new key knows it).
    "task.rekey": lambda u, r: _is_human(u)
    and _attr(r, "has_key")
    and (_attr(r, "is_creator") or _attr(r, "is_group_leader")),
    # Dispatcher letters and proposals: managers and leaders.
    "dispatch.use": lambda u, r: _is_human(u) and u.role in ("manager", "leader"),
    # Skills (spec §7): manager or the user's group leader sets/approves; anyone proposes for themself.
    "skill.manage": lambda u, r: _is_manager(u) or (_is_human(u) and u.role == "leader" and _attr(r, "leads_owner")),
    "skill.propose": lambda u, r: _is_human(u),
    # Clearance never changes automatically – only the manager (spec §7).
    "user.set_clearance": lambda u, r: _is_manager(u),
    # Meetings (spec §6, §11): leaders and managers organise them; participants and
    # managers can read them; only the organizer records, ends and decides on suggestions.
    "meeting.create": lambda u, r: _is_human(u) and u.role in ("leader", "manager"),
    "meeting.list": lambda u, r: _is_human(u),
    "meeting.read": lambda u, r: _is_human(u) and (_owns(u, r) or _is_manager(u) or _participates(u, r)),
    "meeting.record": lambda u, r: _is_human(u) and _owns(u, r),
    "meeting.decide": lambda u, r: _is_human(u) and _owns(u, r),
    # Notifications: everyone sees and marks only their own.
    "notification.list": lambda u, r: _is_human(u),
    "notification.read": lambda u, r: _is_human(u) and _owns(u, r),
    "realtime.connect": lambda u, r: _is_human(u),
}


def _can_review(r: Resource | None) -> bool:
    # Exception to separation of duties: work you assigned to yourself (nobody else involved).
    not_own_work = not _attr(r, "is_assignee") or _attr(r, "is_self_assigned")
    # The creator always keeps the right to review (otherwise delegating away loses it).
    return (_attr(r, "is_assigner") or _attr(r, "is_group_leader") or _attr(r, "is_creator")) and not_own_work


def authorize(user: Subject, action: str, resource: Resource | None = None) -> Decision:
    if user.status != "active":
        return Decision.DENY
    rule = POLICIES.get(action)
    if rule is None:
        return Decision.DENY
    return Decision.ALLOW if rule(user, resource) else Decision.DENY
