"""Unit tests for the central authorize() policy – no database needed."""

import uuid
from dataclasses import dataclass, field

import pytest

from app.core.authz import POLICIES, Decision, Resource, authorize


@dataclass
class FakeUser:
    role: str = "member"
    type: str = "human"
    status: str = "active"
    id: uuid.UUID = field(default_factory=uuid.uuid4)


MANAGER = FakeUser(role="manager")
LEADER = FakeUser(role="leader")
MEMBER = FakeUser(role="member")
AGENT = FakeUser(role="agent", type="agent")


def test_unknown_action_is_denied_by_default():
    assert authorize(MANAGER, "anything.unknown") is Decision.DENY


@pytest.mark.parametrize("status", ["quarantined", "disabled"])
def test_inactive_users_are_denied_everything(status):
    user = FakeUser(role="manager", status=status)
    for action in POLICIES:
        assert authorize(user, action, Resource("x", owner_id=user.id)) is Decision.DENY


@pytest.mark.parametrize(
    ("user", "expected"),
    [(MANAGER, Decision.ALLOW), (LEADER, Decision.DENY), (MEMBER, Decision.DENY), (AGENT, Decision.DENY)],
)
def test_audit_verify_is_manager_only(user, expected):
    assert authorize(user, "audit.verify") is expected


def test_device_revoke_rules():
    other = Resource("device", uuid.uuid4(), owner_id=uuid.uuid4())
    own = Resource("device", uuid.uuid4(), owner_id=MEMBER.id)
    assert authorize(MANAGER, "device.revoke", other) is Decision.ALLOW
    assert authorize(MEMBER, "device.revoke", own) is Decision.ALLOW
    assert authorize(MEMBER, "device.revoke", other) is Decision.DENY
    assert authorize(AGENT, "device.revoke", Resource("device", owner_id=AGENT.id)) is Decision.DENY


def test_key_backup_only_owner_and_never_agents():
    assert authorize(MEMBER, "user.read_key_backup", Resource("user", owner_id=MEMBER.id)) is Decision.ALLOW
    assert authorize(MANAGER, "user.read_key_backup", Resource("user", owner_id=MEMBER.id)) is Decision.DENY
    assert authorize(AGENT, "user.read_key_backup", Resource("user", owner_id=AGENT.id)) is Decision.DENY


def test_listing_all_devices_is_manager_only():
    assert authorize(MANAGER, "device.list_all") is Decision.ALLOW
    assert authorize(LEADER, "device.list_all") is Decision.DENY
    assert authorize(MEMBER, "device.list_own") is Decision.ALLOW


def test_meeting_rules():
    meeting = Resource("meeting", uuid.uuid4(), owner_id=LEADER.id, attrs={"participant_ids": {MEMBER.id}})
    assert authorize(LEADER, "meeting.create") is Decision.ALLOW
    assert authorize(MANAGER, "meeting.create") is Decision.ALLOW
    assert authorize(MEMBER, "meeting.create") is Decision.DENY
    assert authorize(AGENT, "meeting.create") is Decision.DENY
    assert authorize(MEMBER, "meeting.read", meeting) is Decision.ALLOW
    assert authorize(MANAGER, "meeting.read", meeting) is Decision.ALLOW
    assert authorize(FakeUser(), "meeting.read", meeting) is Decision.DENY
    for action in ("meeting.record", "meeting.decide"):
        assert authorize(LEADER, action, meeting) is Decision.ALLOW
        assert authorize(MEMBER, action, meeting) is Decision.DENY
        assert authorize(MANAGER, action, meeting) is Decision.DENY
