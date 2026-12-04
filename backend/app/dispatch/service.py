"""The Dispatcher (spec §7): a DETERMINISTIC recommendation of who should get a task.

No LLM is involved. Same data -> same ranking. For every task:
 1. strict filter: insufficient clearance, already received the task, all devices revoked,
    suspended/quarantined, no encryption keys, delegation limit reached;
 2. score = w_skill * skill_match + w_load * (1 - load) + w_approval * approval_rate + w_key * has_key
    (weights from configuration, shown in the UI);
 3. the top candidates with a Romanian explanation.
"""

import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.groups.models import Group, GroupMember
from app.skills.models import Skill
from app.skills.service import labels_for, levels_for
from app.tasks.delegation import ineligibility, received_by
from app.tasks.models import Task, TaskAssignment, TaskKeyEnvelope
from app.users.models import User

TOP = 5
NEUTRAL = 0.5  # used when there is no data (no required skill, no history)


def weights() -> dict[str, float]:
    s = get_settings()
    return {"skills": s.dispatch_w_skill, "load": s.dispatch_w_load, "approval": s.dispatch_w_approval, "has_key": s.dispatch_w_key}


@dataclass
class Ranking:
    candidates: list[dict[str, Any]]
    ineligible: list[dict[str, Any]]
    weights: dict[str, float]

    @property
    def best(self) -> dict[str, Any] | None:
        return self.candidates[0] if self.candidates else None

    def margin(self) -> float:
        if len(self.candidates) < 2:
            return 1.0 if self.candidates else 0.0
        return self.candidates[0]["score"] - self.candidates[1]["score"]

    def as_dict(self) -> dict[str, Any]:
        return {
            "best": self.best,
            "alternatives": self.candidates[1:TOP],
            "ineligible": self.ineligible,
            "weights": self.weights,
        }


def user_dict(u: User) -> dict[str, Any]:
    return {"id": str(u.id), "type": u.type, "name": u.name, "role": u.role, "clearance": u.clearance}


async def candidate_pool(session: AsyncSession, task: Task, actor: User) -> list[User]:
    """People/agents the task may go to: the task's group; for an ungrouped task, the groups the
    actor leads (all active users for a manager)."""
    if task.group_id:
        group_ids = [task.group_id]
    elif actor.role == "manager":
        users = (await session.scalars(select(User).where(User.id != actor.id).order_by(User.name))).all()
        return list(users)
    else:
        group_ids = list(await session.scalars(select(Group.id).where(Group.leader_id == actor.id)))
    ids = set(await session.scalars(select(GroupMember.user_id).where(GroupMember.group_id.in_(group_ids))))
    ids.discard(actor.id)
    if not ids:
        return []
    return list((await session.scalars(select(User).where(User.id.in_(ids)).order_by(User.name))).all())


async def _active_tasks(session: AsyncSession, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(TaskAssignment.assignee_user_id, func.count())
        .join(Task, Task.id == TaskAssignment.task_id)
        .where(
            TaskAssignment.assignee_user_id.in_(user_ids),
            TaskAssignment.status.in_(("pending", "accepted")),
            Task.status.not_in(("finalizat", "anulat")),
        )
        .group_by(TaskAssignment.assignee_user_id)
    )
    return dict(rows.all())


async def _approval_rates(session: AsyncSession, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, float | None]:
    """Share of the user's finished tasks approved without rework (None = no history)."""
    rows = await session.execute(
        select(TaskAssignment.assignee_user_id, func.count(), func.count().filter(Task.rework_count == 0))
        .join(Task, Task.id == TaskAssignment.task_id)
        .where(
            TaskAssignment.assignee_user_id.in_(user_ids),
            TaskAssignment.status == "accepted",
            Task.status == "finalizat",
        )
        .group_by(TaskAssignment.assignee_user_id)
    )
    return {uid: (first / total if total else None) for uid, total, first in rows.all()}


async def rank(session: AsyncSession, task: Task, actor: User, category_name: str | None = None) -> Ranking:
    """category_name: preview the ranking for a would-be subtask of another category."""
    w = weights()
    pool = await candidate_pool(session, task, actor)
    received = await received_by(session, task)
    limit_reached = task.delegation_count >= get_settings().max_delegations

    eligible: list[User] = []
    ineligible: list[dict[str, Any]] = []
    for u in pool:
        reason = "limita de delegări a fost atinsă" if limit_reached else await ineligibility(session, task, u, received)
        if reason:
            ineligible.append({"user": user_dict(u), "reason": reason})
        else:
            eligible.append(u)
    if not eligible:
        return Ranking([], ineligible, w)

    ids = [u.id for u in eligible]
    active = await _active_tasks(session, ids)
    max_active = max(active.values(), default=0)
    rates = await _approval_rates(session, ids)
    levels = await levels_for(session, ids)
    labels = await labels_for(session, ids)
    if category_name:
        category = await session.scalar(select(Skill).where(Skill.name == category_name))
    else:
        category = await session.get(Skill, task.category_skill_id) if task.category_skill_id else None
    holders = set(
        await session.scalars(
            select(TaskKeyEnvelope.user_id).where(
                TaskKeyEnvelope.task_id == task.id, TaskKeyEnvelope.key_version == task.key_version
            )
        )
    )

    out = []
    for u in eligible:
        level = levels.get((u.id, category.id), 0) if category else None
        skill_match = (level / 3) if category else NEUTRAL
        load = (active.get(u.id, 0) / max_active) if max_active else 0.0
        rate = rates.get(u.id)
        has_key = u.id in holders
        score = (
            w["skills"] * skill_match
            + w["load"] * (1 - load)
            + w["approval"] * (rate if rate is not None else NEUTRAL)
            + w["has_key"] * (1.0 if has_key else 0.0)
        )
        first = u.name.split(" ")[0]
        skill_text = (
            f"{category.name} nivel {level}" if category and level else
            (f"fără competența {category.name}" if category else "nicio competență cerută")
        )
        n = active.get(u.id, 0)
        out.append({
            "user": user_dict(u),
            "score": round(score, 4),
            "skill_match": round(skill_match, 4),
            "load": round(load, 4),
            "active_tasks": n,
            "approval_rate": round(rate, 4) if rate is not None else None,
            "already_has_key": has_key,
            "circle_delta": 0 if has_key else 1,
            "skills": labels.get(u.id, []),
            "explanation": (
                f"{first}: {skill_text}, "
                + ("are deja cheia (cerc +0)" if has_key else "nu are cheia (cerc +1)")
                + f", {n} {'task activ' if n == 1 else 'taskuri active'}"
            ),
        })
    # Deterministic order: score, then name, then id.
    out.sort(key=lambda c: (-c["score"], c["user"]["name"], c["user"]["id"]))
    return Ranking(out, ineligible, w)
