"""Encrypted tasks – E2 scope: create, list and read (only by holders of a key envelope).

Groups, states, subtasks (E3) and delegation (E4) build on these endpoints.
"""

import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core.authz import Resource
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import AppError, Conflict
from app.tasks.models import CLASSIFICATION_RANK, Task, TaskKeyEnvelope
from app.tasks.schemas import EnvelopeOut, TaskCreate, TaskOut, b64

router = APIRouter(prefix="/tasks", tags=["tasks"])


def _envelope_out(e: TaskKeyEnvelope) -> EnvelopeOut:
    return EnvelopeOut(
        user_id=e.user_id, key_version=e.key_version, ephemeral_pub=b64(e.ephemeral_pub),
        mlkem_ciphertext=b64(e.mlkem_ciphertext), nonce=b64(e.nonce), ciphertext=b64(e.ciphertext),
    )


def _task_out(t: Task, env: TaskKeyEnvelope | None) -> TaskOut:
    return TaskOut(
        id=t.id, parent_id=t.parent_id, creator_id=t.creator_id, status=t.status, priority=t.priority,
        classification=t.classification, deadline=t.deadline, delegation_count=t.delegation_count,
        key_version=t.key_version, created_at=t.created_at, title=b64(t.encrypted_title),
        description=b64(t.encrypted_description), result=b64(t.encrypted_result),
        my_envelope=_envelope_out(env) if env else None,
    )


async def _my_envelope(session: AsyncSession, task: Task, user_id: uuid.UUID) -> TaskKeyEnvelope | None:
    return await session.get(TaskKeyEnvelope, (task.id, user_id, task.key_version))


async def _readable_task(
    session: AsyncSession, principal: Principal, task_id: uuid.UUID
) -> tuple[Task, TaskKeyEnvelope]:
    """Returns the task and the caller's envelope, or 403. A missing task also yields 403,
    so the response does not reveal whether a given task id exists."""
    task = await session.get(Task, task_id)
    held = await _my_envelope(session, task, principal.user.id) if task else None
    await require(session, principal, "task.read", Resource("task", task_id, attrs={"has_key": held is not None}))
    assert task is not None and held is not None
    return task, held


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    body: TaskCreate,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    """Content arrives already encrypted on the phone; the server cannot read it."""
    user = principal.user
    await require(session, principal, "task.create", Resource("task", body.id, attrs={"classification": body.classification}))

    if CLASSIFICATION_RANK[body.classification] > CLASSIFICATION_RANK[user.clearance]:
        raise AppError(403, "clearance_insufficient", "Nivelul de clasificare depășește clearance-ul tău.")
    # E2: the creator wraps the key only for themself. Sharing with others is delegation (E4).
    if {e.user_id for e in body.envelopes} != {user.id} or any(e.key_version != 1 for e in body.envelopes):
        raise AppError(422, "invalid_envelopes", "La creare, cheia taskului se împachetează doar pentru creator (versiunea 1).")
    if await session.get(Task, body.id) is not None:
        raise Conflict("task_exists", "Există deja un task cu acest identificator.")

    task = Task(
        id=body.id, creator_id=user.id, classification=body.classification, priority=body.priority,
        deadline=body.deadline, encrypted_title=body.title, encrypted_description=body.description,
    )
    session.add(task)
    await session.flush()
    env = body.envelopes[0]
    envelope = TaskKeyEnvelope(
        task_id=task.id, user_id=env.user_id, key_version=1, ephemeral_pub=env.ephemeral_pub,
        mlkem_ciphertext=env.mlkem_ciphertext, nonce=env.nonce, ciphertext=env.ciphertext, created_by=user.id,
    )
    session.add(envelope)
    await audit.record(
        session, action="task.create", actor_id=user.id, device_id=principal.device.id,
        resource_type="task", resource_id=task.id, payload={"classification": task.classification},
    )
    await session.commit()
    return _task_out(task, envelope)


@router.get("", response_model=list[TaskOut])
async def list_tasks(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> list[TaskOut]:
    """Tasks whose current key the caller holds (the caller's 'circle')."""
    rows = (
        await session.execute(
            select(Task, TaskKeyEnvelope)
            .join(
                TaskKeyEnvelope,
                (TaskKeyEnvelope.task_id == Task.id)
                & (TaskKeyEnvelope.key_version == Task.key_version)
                & (TaskKeyEnvelope.user_id == principal.user.id),
            )
            .order_by(Task.created_at.desc())
        )
    ).all()
    return [_task_out(t, e) for t, e in rows]


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(
    task_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> TaskOut:
    task, env = await _readable_task(session, principal, task_id)
    return _task_out(task, env)


@router.get("/{task_id}/envelopes/me", response_model=EnvelopeOut)
async def my_envelope(
    task_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> EnvelopeOut:
    task, env = await _readable_task(session, principal, task_id)
    return _envelope_out(env)
