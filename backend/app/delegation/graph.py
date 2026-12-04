"""Pânza (the team web): who works with whom, and the circle of one task (spec §14, criterion 8).

GET /graph            -> nodes (people/agents with load, skills, key fingerprint) + edges (delegations)
GET /graph?task_id=X  -> the circle of task X: key holders, former holders, delegation chain
"""

import hashlib
import uuid
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.authz import Decision, Resource, authorize
from app.core.config import get_settings
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.dispatch.service import _active_tasks, _approval_rates
from app.groups.models import Group, GroupMember
from app.skills.service import labels_for
from app.tasks.models import Task, TaskAssignment, TaskKeyEnvelope
from app.users.models import User

router = APIRouter(tags=["graph"])


def key_fingerprint(u: User) -> str | None:
    """Same formula as the phone (spec §5): first 6 bytes of SHA-256 over the three public keys."""
    if not (u.ecdh_public_key and u.mlkem_public_key and u.sign_public_key):
        return None
    h = hashlib.sha256(u.ecdh_public_key + u.mlkem_public_key + u.sign_public_key).hexdigest()[:12].upper()
    return f"{h[0:4]} · {h[4:8]} · {h[8:12]}"


def user_dict(u: User) -> dict[str, Any]:
    return {"id": str(u.id), "type": u.type, "name": u.name, "role": u.role, "clearance": u.clearance}


async def _visible_users(session: AsyncSession, principal: Principal) -> list[User]:
    """Managers see everyone; others see the members of their groups."""
    me = principal.user
    if me.role == "manager":
        return list((await session.scalars(select(User).where(User.status != "disabled").order_by(User.name))).all())
    my_groups = select(GroupMember.group_id).where(GroupMember.user_id == me.id)
    ids = set(await session.scalars(select(GroupMember.user_id).where(GroupMember.group_id.in_(my_groups))))
    ids |= set(await session.scalars(select(Group.leader_id).where(Group.id.in_(my_groups))))
    ids.add(me.id)
    return list((await session.scalars(select(User).where(User.id.in_(ids)).order_by(User.name))).all())


async def team_web(session: AsyncSession, principal: Principal) -> dict[str, Any]:
    users = await _visible_users(session, principal)
    ids = [u.id for u in users]
    # Workload and approval rates are personal performance data: managers and leaders only (audit E4 M4).
    detailed = authorize(principal.user, "dispatch.use") is Decision.ALLOW
    active = await _active_tasks(session, ids) if detailed else {}
    max_active = max(active.values(), default=0)
    rates = await _approval_rates(session, ids) if detailed else {}
    skills = await labels_for(session, ids)

    nodes = [
        {
            "user": user_dict(u),
            "load": round(active.get(u.id, 0) / max_active, 4) if max_active else 0.0,
            "active_tasks": active.get(u.id, 0),
            "approval_rate": round(rates[u.id], 4) if rates.get(u.id) is not None else None,
            "skills": skills.get(u.id, []),
            "fingerprint": key_fingerprint(u),
        }
        for u in users
    ]

    # Threads: delegations between visible people, counted over the tasks the viewer may see
    # (all for a manager, otherwise the tasks whose current key the viewer holds).
    edges_q = (
        select(TaskAssignment.delegated_by, TaskAssignment.assignee_user_id, func.count())
        .where(
            TaskAssignment.delegated_by != TaskAssignment.assignee_user_id,
            TaskAssignment.status != "withdrawn",
            TaskAssignment.delegated_by.in_(ids),
            TaskAssignment.assignee_user_id.in_(ids),
        )
        .group_by(TaskAssignment.delegated_by, TaskAssignment.assignee_user_id)
    )
    if principal.user.role != "manager":
        visible_tasks = (
            select(Task.id)
            .join(TaskKeyEnvelope, (TaskKeyEnvelope.task_id == Task.id) & (TaskKeyEnvelope.key_version == Task.key_version))
            .where(TaskKeyEnvelope.user_id == principal.user.id)
        )
        edges_q = edges_q.where(TaskAssignment.task_id.in_(visible_tasks))
    edges = [{"from": str(a), "to": str(b), "count": n} for a, b, n in (await session.execute(edges_q)).all()]
    return {"nodes": nodes, "edges": edges}


async def task_circle(session: AsyncSession, principal: Principal, task_id: uuid.UUID) -> dict[str, Any]:
    task = await session.get(Task, task_id)
    held = (
        await session.get(TaskKeyEnvelope, (task.id, principal.user.id, task.key_version)) if task else None
    )
    await require(session, principal, "task.read", Resource("task", task_id, attrs={"has_key": held is not None}))
    assert task is not None
    rows = (await session.execute(select(TaskKeyEnvelope.user_id, TaskKeyEnvelope.key_version).where(TaskKeyEnvelope.task_id == task.id))).all()
    holders = sorted({str(u) for u, v in rows if v == task.key_version})
    former = sorted({str(u) for u, v in rows if v != task.key_version} - set(holders))

    creator = await session.get(User, task.creator_id)
    chain: list[dict[str, Any]] = [
        {"user": user_dict(creator), "delegated_by_id": None, "status": "creator", "via_group_name": None,
         "at": task.created_at.isoformat()}
    ]
    assignments = (
        await session.execute(
            select(TaskAssignment, User, Group.name)
            .join(User, User.id == TaskAssignment.assignee_user_id)
            .outerjoin(Group, Group.id == TaskAssignment.assignee_group_id)
            .where(TaskAssignment.task_id == task.id)
            .order_by(TaskAssignment.created_at)
        )
    ).all()
    for a, u, group_name in assignments:
        chain.append({
            "user": user_dict(u), "delegated_by_id": str(a.delegated_by), "status": a.status,
            "via_group_name": group_name, "at": a.created_at.isoformat(),
        })
    return {
        "task_id": str(task.id), "classification": task.classification, "key_version": task.key_version,
        "key_holders": holders, "former_holders": former, "chain": chain,
        "delegation_count": task.delegation_count, "delegation_limit": get_settings().max_delegations,
        "closed": task.circle_closed,
    }


@router.get("/graph")
async def graph(
    task_id: uuid.UUID | None = None,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await require(session, principal, "user.directory")
    if task_id is not None:
        return await task_circle(session, principal, task_id)
    return await team_web(session, principal)
