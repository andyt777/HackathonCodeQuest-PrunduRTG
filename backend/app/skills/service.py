"""Skill levels and their automatic adjustment from approved work (spec §7 "Competențe").

Rules:
- every approved task gives the executor one piece of evidence in the task's category;
- level +1 after 5 approvals (since the last change) with ≥ 80 % approved first time;
- level −1 when the last 3 outcomes in the category were refused or late;
- an automatic change is audited (and notified to the leader from E5), who can override it;
- nothing becomes active without a human: a category the user has no skill in yet
  becomes a *pending* proposal for the leader to confirm.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core import events
from app.skills.models import Skill, UserSkill

LEVEL_UP_APPROVALS = 5
LEVEL_UP_FIRST_TIME_RATIO = 0.8
LEVEL_DOWN_STREAK = 3

FIRST_TIME, AFTER_REWORK, FAILED = "A", "R", "X"


async def skill_by_name(session: AsyncSession, name: str) -> Skill | None:
    return await session.scalar(select(Skill).where(Skill.name == name))


async def labels_for(session: AsyncSession, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[str]]:
    """Active skills as UI labels, e.g. {"…": ["Contracte 2", "Litigii 1"]}."""
    rows = (
        await session.execute(
            select(UserSkill.user_id, Skill.name, UserSkill.level)
            .join(Skill, Skill.id == UserSkill.skill_id)
            .where(UserSkill.user_id.in_(user_ids), UserSkill.status == "active")
            .order_by(UserSkill.level.desc(), Skill.name)
        )
    ).all()
    out: dict[uuid.UUID, list[str]] = {u: [] for u in user_ids}
    for uid, name, level in rows:
        out[uid].append(f"{name} {level}")
    return out


async def levels_for(session: AsyncSession, user_ids: list[uuid.UUID]) -> dict[tuple[uuid.UUID, uuid.UUID], int]:
    """(user_id, skill_id) -> active level."""
    rows = (
        await session.execute(
            select(UserSkill.user_id, UserSkill.skill_id, UserSkill.level).where(
                UserSkill.user_id.in_(user_ids), UserSkill.status == "active"
            )
        )
    ).all()
    return {(u, s): lvl for u, s, lvl in rows}


def _window_counts(history: list[str]) -> tuple[int, int]:
    approved = [h for h in history if h in (FIRST_TIME, AFTER_REWORK)]
    return len(approved), sum(1 for h in approved if h == FIRST_TIME)


async def record_outcome(session: AsyncSession, user_id: uuid.UUID, skill_id: uuid.UUID, outcome: str) -> None:
    """Called on approval (A/R) and on refusal or late completion (X)."""
    us = await session.get(UserSkill, (user_id, skill_id))
    if us is None:
        if outcome == FAILED:
            return
        # First evidence in a new category: a proposal, not an active skill.
        session.add(
            UserSkill(
                user_id=user_id, skill_id=skill_id, level=1, evidence_count=1,
                first_time_approvals=int(outcome == FIRST_TIME), history=[outcome], status="pending", source="auto",
            )
        )
        return

    history = [*us.history, outcome][-20:]
    if outcome in (FIRST_TIME, AFTER_REWORK):
        us.evidence_count += 1
        us.first_time_approvals += int(outcome == FIRST_TIME)

    before = us.level
    approved, first_time = _window_counts(history)
    if us.status == "active" and approved >= LEVEL_UP_APPROVALS and first_time / approved >= LEVEL_UP_FIRST_TIME_RATIO:
        us.level = min(3, us.level + 1)
    elif us.status == "active" and history[-LEVEL_DOWN_STREAK:] == [FAILED] * LEVEL_DOWN_STREAK:
        us.level = max(1, us.level - 1)

    if us.level != before:
        history = []  # a new level starts a new observation window
        await audit.record(
            session, action="skill.auto_changed", actor_type="system", resource_type="user", resource_id=user_id,
            payload={"skill_id": str(skill_id), "from": before, "to": us.level},
        )
        # The leader is notified and may override (spec §7).
        await events.emit(
            session, "skill.changed", target_ids=[user_id], skill_id=str(skill_id), **{"from": before, "to": us.level}
        )
    us.history = history
    us.updated_at = datetime.now(UTC)
