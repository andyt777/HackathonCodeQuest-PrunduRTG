"""Encrypted tasks: create, list (views), read, subtasks and status changes.

The server never sees task content; it enforces the rules on clear-text metadata
(who holds the key, who executes, status, deadline, classification).
"""

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.authz import Resource
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.groups.models import GroupMember
from app.core.config import get_settings
from app.dispatch.models import DispatchProposal
from app.skills.models import Skill
from app.tasks import delegation, service
from app.tasks.delegation import rekey_recipients
from app.tasks.models import Task, TaskAssignment, TaskKeyEnvelope
from app.tasks.schemas import (
    AssignmentOut,
    EnvelopeOut,
    Progress,
    DelegateRequest,
    RekeyRequest,
    StatusChange,
    SubtaskCreate,
    SubtaskSummary,
    TaskCreate,
    TaskOut,
    View,
    b64,
)
from app.users.models import User

router = APIRouter(prefix="/tasks", tags=["tasks"])


def _envelope_out(e: TaskKeyEnvelope) -> EnvelopeOut:
    return EnvelopeOut(
        user_id=e.user_id, key_version=e.key_version, ephemeral_pub=b64(e.ephemeral_pub),
        mlkem_ciphertext=b64(e.mlkem_ciphertext), nonce=b64(e.nonce), ciphertext=b64(e.ciphertext),
    )


async def _assignments(session: AsyncSession, task_id: uuid.UUID) -> list[AssignmentOut]:
    rows = (
        await session.execute(
            select(TaskAssignment, User)
            .join(User, User.id == TaskAssignment.assignee_user_id)
            .where(TaskAssignment.task_id == task_id)
            .order_by(TaskAssignment.created_at)
        )
    ).all()
    return [
        AssignmentOut(
            id=a.id, assignee_id=u.id, assignee_name=u.name, assignee_type=u.type, group_id=a.assignee_group_id,
            delegated_by=a.delegated_by, status=a.status, created_at=a.created_at,
            refusal_reason=b64(a.encrypted_refusal_reason),
            handoff_note=b64(a.encrypted_handoff_note),
        )
        for a, u in rows
    ]


async def _subtasks(session: AsyncSession, task_id: uuid.UUID, user_id: uuid.UUID) -> list[SubtaskSummary]:
    children = (await session.scalars(select(Task).where(Task.parent_id == task_id).order_by(Task.created_at))).all()
    out = []
    for c in children:
        assignee = await session.scalar(
            select(User.name)
            .join(TaskAssignment, TaskAssignment.assignee_user_id == User.id)
            .where(TaskAssignment.task_id == c.id, TaskAssignment.status.in_(service.ACTIVE_ASSIGNMENT))
            .limit(1)
        )
        has_key = await session.get(TaskKeyEnvelope, (c.id, user_id, c.key_version)) is not None
        out.append(
            SubtaskSummary(
                id=c.id, status=c.status, classification=c.classification, deadline=c.deadline,
                assignee_name=assignee, i_have_key=has_key,
            )
        )
    return out


async def _circle(session: AsyncSession, task: Task) -> tuple[list[uuid.UUID], list[uuid.UUID]]:
    rows = (
        await session.execute(select(TaskKeyEnvelope.user_id, TaskKeyEnvelope.key_version).where(TaskKeyEnvelope.task_id == task.id))
    ).all()
    current = sorted({u for u, v in rows if v == task.key_version}, key=str)
    former = sorted({u for u, v in rows if v != task.key_version} - set(current), key=str)
    return current, former


async def _task_out(
    session: AsyncSession, task: Task, principal: Principal, with_subtasks: bool = False
) -> TaskOut:
    env = await session.get(TaskKeyEnvelope, (task.id, principal.user.id, task.key_version))
    done, total = await service.progress(session, task.id)
    holders, former = await _circle(session, task)
    actions = await service.allowed_actions(session, task, principal.user)
    category = await session.scalar(select(Skill.name).where(Skill.id == task.category_skill_id)) if task.category_skill_id else None
    return TaskOut(
        id=task.id, parent_id=task.parent_id, group_id=task.group_id, creator_id=task.creator_id,
        status=task.status, priority=task.priority, classification=task.classification, deadline=task.deadline,
        delegation_count=task.delegation_count, key_version=task.key_version, created_at=task.created_at,
        accepted_at=task.accepted_at, completed_at=task.completed_at, title=b64(task.encrypted_title),
        description=b64(task.encrypted_description), result=b64(task.encrypted_result),
        my_envelope=_envelope_out(env) if env else None,
        assignments=await _assignments(session, task.id),
        progress=Progress(done=done, total=total),
        key_holders=holders,
        former_holders=former,
        circle_closed=task.circle_closed,
        rekey_recipients=sorted(await rekey_recipients(session, task), key=str) if "rekey" in actions else None,
        category=category,
        delegation_limit=get_settings().max_delegations,
        returned=task.returned,
        content_signature=b64(task.content_signature),
        content_signed_by=task.content_signed_by,
        content_signed_action=task.content_signed_action,
        allowed_actions=actions,
        subtasks=await _subtasks(session, task.id, principal.user.id) if with_subtasks else None,
    )


async def _readable_task(session: AsyncSession, principal: Principal, task_id: uuid.UUID) -> Task:
    """The task if the caller holds its current key, else 403. A missing task also yields 403,
    so the response does not reveal whether a given task id exists."""
    task = await session.get(Task, task_id)
    held = (
        await session.get(TaskKeyEnvelope, (task.id, principal.user.id, task.key_version)) if task else None
    )
    await require(session, principal, "task.read", Resource("task", task_id, attrs={"has_key": held is not None}))
    assert task is not None
    return task


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    body: TaskCreate, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> TaskOut:
    """Content arrives already encrypted on the phone. For a group task the key is wrapped for
    the creator and the group leader (who receives the assignment)."""
    task = await service.create_task(session, principal, body)
    return await _task_out(session, task, principal)


@router.get("", response_model=list[TaskOut])
async def list_tasks(
    view: View = Query("all", description="all | mine | created | group | overdue | folder"),
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> list[TaskOut]:
    """Only tasks whose current key the caller holds (the caller's 'circle'), filtered by view."""
    uid = principal.user.id
    query = (
        select(Task)
        .join(
            TaskKeyEnvelope,
            (TaskKeyEnvelope.task_id == Task.id)
            & (TaskKeyEnvelope.key_version == Task.key_version)
            & (TaskKeyEnvelope.user_id == uid),
        )
        .order_by(Task.created_at.desc())
    )
    if view == "mine":
        query = query.where(
            Task.id.in_(
                select(TaskAssignment.task_id).where(
                    TaskAssignment.assignee_user_id == uid, TaskAssignment.status.in_(service.ACTIVE_ASSIGNMENT)
                )
            )
        )
    elif view == "created":
        query = query.where(Task.creator_id == uid)
    elif view == "group":
        query = query.where(Task.group_id.in_(select(GroupMember.group_id).where(GroupMember.user_id == uid)))
    elif view == "folder":
        # The leader's Dosar: own top-level tasks not delegated to anyone yet and not waiting
        # for a Dispatcher decision.
        query = query.where(
            Task.creator_id == uid,
            Task.parent_id.is_(None),
            Task.status.not_in(service.FINAL),
            ~Task.id.in_(
                select(TaskAssignment.task_id).where(
                    TaskAssignment.assignee_user_id != uid, TaskAssignment.status.in_(("pending", "accepted"))
                )
            ),
            ~Task.id.in_(select(DispatchProposal.task_id).where(DispatchProposal.status == "pending")),
        )
    elif view == "overdue":
        query = query.where(Task.deadline < datetime.now(UTC), Task.status.not_in((*service.FINAL, "refuzat")))
    tasks = (await session.scalars(query)).all()
    return [await _task_out(session, t, principal) for t in tasks]


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(
    task_id: uuid.UUID, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> TaskOut:
    task = await _readable_task(session, principal, task_id)
    return await _task_out(session, task, principal, with_subtasks=True)


@router.get("/{task_id}/envelopes/me", response_model=EnvelopeOut)
async def my_envelope(
    task_id: uuid.UUID, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> EnvelopeOut:
    task = await _readable_task(session, principal, task_id)
    env = await session.get(TaskKeyEnvelope, (task.id, principal.user.id, task.key_version))
    assert env is not None
    return _envelope_out(env)


@router.post("/{task_id}/subtasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_subtask(
    task_id: uuid.UUID,
    body: SubtaskCreate,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    """The group leader splits a task. Each subtask has its own key, wrapped for the leader
    and the assignee only – the circle does not grow beyond who needs to know."""
    parent = await _readable_task(session, principal, task_id)
    sub = await service.create_subtask(session, principal, parent, body)
    return await _task_out(session, sub, principal)


@router.patch("/{task_id}/status", response_model=TaskOut)
async def change_status(
    task_id: uuid.UUID,
    body: StatusChange,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    task = await _readable_task(session, principal, task_id)
    task = await service.change_status(session, principal, task, body)
    return await _task_out(session, task, principal, with_subtasks=True)


@router.post("/{task_id}/delegate", response_model=TaskOut)
async def delegate_task(
    task_id: uuid.UUID,
    body: DelegateRequest,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    """Delegate to a person or a group (spec §7). The key envelopes for the new recipients are
    produced on the delegator's phone."""
    task = await _readable_task(session, principal, task_id)
    task = await delegation.delegate(session, principal, task, body)
    return await _task_out(session, task, principal, with_subtasks=True)


@router.post("/{task_id}/delegations/{assignment_id}/withdraw", response_model=TaskOut)
async def withdraw_delegation(
    task_id: uuid.UUID,
    assignment_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    task = await _readable_task(session, principal, task_id)
    task = await delegation.withdraw(session, principal, task, assignment_id)
    return await _task_out(session, task, principal, with_subtasks=True)


@router.post("/{task_id}/rekey", response_model=TaskOut)
async def rekey_task(
    task_id: uuid.UUID,
    body: RekeyRequest,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    """Closing the circle (spec §5): new key version, wrapped only for who still needs the task."""
    task = await _readable_task(session, principal, task_id)
    task = await delegation.rekey(session, principal, task, body)
    return await _task_out(session, task, principal, with_subtasks=True)
