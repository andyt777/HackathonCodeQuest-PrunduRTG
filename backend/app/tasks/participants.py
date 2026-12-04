"""Everyone in a task's chain, with their role – who must be notified at completion (spec §8)."""

import uuid
from enum import StrEnum

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.groups.models import Group
from app.tasks.models import Task, TaskAssignment


class ChainRole(StrEnum):
    CREATOR = "creator"      # „Taskul creat de tine…”
    DELEGATOR = "delegator"  # „Taskul delegat de tine lui Mihai…”
    EXECUTOR = "executor"    # „Taskul tău a fost aprobat”
    LEADER = "leader"        # „Un task din grupul tău…”


async def participants(session: AsyncSession, task: Task) -> dict[uuid.UUID, set[ChainRole]]:
    """creator + everyone who delegated + every executor + the group leader (a person can have
    several roles). Withdrawn recipients are not part of the chain."""
    out: dict[uuid.UUID, set[ChainRole]] = {task.creator_id: {ChainRole.CREATOR}}
    rows = (
        await session.execute(
            select(TaskAssignment.assignee_user_id, TaskAssignment.delegated_by, TaskAssignment.status).where(
                TaskAssignment.task_id == task.id, TaskAssignment.status != "withdrawn"
            )
        )
    ).all()
    for assignee, delegated_by, status in rows:
        if delegated_by != assignee:
            out.setdefault(delegated_by, set()).add(ChainRole.DELEGATOR)
        if status in ("pending", "accepted"):
            out.setdefault(assignee, set()).add(ChainRole.EXECUTOR)
        elif status == "delegated":
            out.setdefault(assignee, set()).add(ChainRole.DELEGATOR)
    if task.group_id:
        leader = await session.scalar(select(Group.leader_id).where(Group.id == task.group_id))
        if leader:
            out.setdefault(leader, set()).add(ChainRole.LEADER)
    return out
