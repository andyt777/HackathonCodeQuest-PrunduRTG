"""Dispatcher endpoints: candidates for a task, the „letter” of tasks, proposals and decisions."""

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core.authz import Resource
from app.core.config import get_settings
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import AppError, NotFound
from app.dispatch.models import DispatchProposal
from app.dispatch.service import rank
from app.groups.models import Group
from app.tasks.models import Task, TaskKeyEnvelope
from app.tasks.service import task_facts

router = APIRouter(tags=["dispatcher"])


class Letter(BaseModel):
    task_ids: list[uuid.UUID] = Field(min_length=1, max_length=50)


class ProposalOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    status: str
    auto: bool
    created_at: datetime
    ranking: dict[str, Any]


async def _delegatable(session: AsyncSession, principal: Principal, task_id: uuid.UUID) -> Task:
    """The task, if the caller holds its key and may delegate it (403 otherwise)."""
    task = await session.get(Task, task_id)
    facts = await task_facts(session, task, principal.user.id) if task else None
    has_key = bool(facts and facts.has_key)
    await require(session, principal, "task.read", Resource("task", task_id, attrs={"has_key": has_key}))
    assert task is not None and facts is not None
    await require(session, principal, "task.delegate", facts.resource(task))
    return task


@router.get("/tasks/{task_id}/delegation-candidates")
async def delegation_candidates(
    task_id: uuid.UUID,
    category: str | None = None,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Deterministic ranking (spec §7): top candidates with the score broken down, plus who was
    filtered out and why. Colleagues' load and skills are visible only to managers and leaders."""
    await require(session, principal, "dispatch.use")
    task = await _delegatable(session, principal, task_id)
    return (await rank(session, task, principal.user, category)).as_dict()


@router.post("/dispatch/letters")
async def send_letter(
    body: Letter, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> dict[str, int]:
    """The leader seals a letter with tasks from the Dosar: one proposal per task."""
    await require(session, principal, "dispatch.use")
    margin = get_settings().auto_assign_margin
    created = 0
    for task_id in dict.fromkeys(body.task_ids):
        task = await _delegatable(session, principal, task_id)
        ranking = await rank(session, task, principal.user)
        if ranking.best is None:
            raise AppError(422, "no_candidates", "Dispecerul nu a găsit niciun candidat eligibil pentru un task.")
        # Automatic mode (spec §7): group setting, never for 'secret', and only with a clear winner.
        group = await session.get(Group, task.group_id) if task.group_id else None
        if group is None:
            group = await session.scalar(select(Group).where(Group.leader_id == principal.user.id).limit(1))
        auto = bool(group and group.auto_assign) and task.classification != "secret" and ranking.margin() >= margin
        # A newer letter replaces older pending proposals for the same task.
        await session.execute(
            update(DispatchProposal)
            .where(DispatchProposal.task_id == task.id, DispatchProposal.status == "pending")
            .values(status="rejected", decided_at=datetime.now(UTC))
        )
        proposal = DispatchProposal(
            task_id=task.id, created_by=principal.user.id, best_user_id=uuid.UUID(ranking.best["user"]["id"]),
            snapshot=ranking.as_dict(), auto=auto,
        )
        session.add(proposal)
        task.returned = False
        await session.flush()
        await audit.record(
            session, action="dispatch.propose", actor_type="dispatcher", resource_type="task", resource_id=task.id,
            payload={
                "proposal_id": str(proposal.id), "best": ranking.best["user"]["id"],
                "score": ranking.best["score"], "auto": auto,
            },
        )
        created += 1
    await session.commit()
    return {"proposals": created}


@router.get("/dispatch/proposals", response_model=list[ProposalOut])
async def list_proposals(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> list[ProposalOut]:
    await require(session, principal, "dispatch.use")
    rows = (
        await session.scalars(
            select(DispatchProposal)
            .join(Task, Task.id == DispatchProposal.task_id)
            .join(
                TaskKeyEnvelope,
                (TaskKeyEnvelope.task_id == Task.id)
                & (TaskKeyEnvelope.key_version == Task.key_version)
                & (TaskKeyEnvelope.user_id == principal.user.id),
            )
            .where(DispatchProposal.created_by == principal.user.id, DispatchProposal.status == "pending")
            .order_by(DispatchProposal.created_at.desc())
        )
    ).all()
    return [
        ProposalOut(id=p.id, task_id=p.task_id, status=p.status, auto=p.auto, created_at=p.created_at, ranking=p.snapshot)
        for p in rows
    ]


@router.post("/dispatch/proposals/{proposal_id}/reject")
async def reject_proposal(
    proposal_id: uuid.UUID, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> dict[str, str]:
    """The task goes back to the leader's Dosar (marked as returned)."""
    await require(session, principal, "dispatch.use")
    proposal = await session.get(DispatchProposal, proposal_id, with_for_update=True)
    if proposal is None or proposal.created_by != principal.user.id or proposal.status != "pending":
        raise NotFound("Propunerea nu există sau a fost deja decisă.")
    proposal.status, proposal.decided_at = "rejected", datetime.now(UTC)
    task = await session.get(Task, proposal.task_id)
    if task is not None:
        task.returned = True
    await audit.record(
        session, action="dispatch.reject", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="task", resource_id=proposal.task_id, payload={"proposal_id": str(proposal.id)},
    )
    await session.commit()
    return {"status": "rejected"}
