"""Skills catalogue, user skills and clearance (spec §7, §16)."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core.authz import Resource
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import AppError, NotFound
from app.groups.service import leads_user
from app.skills.models import Skill, UserSkill
from app.users.models import User

router = APIRouter(tags=["skills"])


class SkillOut(BaseModel):
    id: uuid.UUID
    name: str


class UserSkillOut(BaseModel):
    skill_id: uuid.UUID
    name: str
    level: int
    evidence_count: int
    first_time_approvals: int
    status: str
    source: str


class SkillLevel(BaseModel):
    skill: str = Field(min_length=2, max_length=60, description="Numele competenței din catalog")
    level: int = Field(ge=1, le=3)


class ClearanceChange(BaseModel):
    clearance: Literal["nesecret", "confidential", "secret"]


async def _skill(session: AsyncSession, name: str) -> Skill:
    skill = await session.scalar(select(Skill).where(Skill.name == name))
    if skill is None:
        raise AppError(422, "unknown_skill", f"Competența „{name}” nu există în catalog.")
    return skill


async def _user_skills(session: AsyncSession, user_id: uuid.UUID) -> list[UserSkillOut]:
    rows = (
        await session.execute(
            select(UserSkill, Skill).join(Skill, Skill.id == UserSkill.skill_id)
            .where(UserSkill.user_id == user_id).order_by(Skill.name)
        )
    ).all()
    return [
        UserSkillOut(
            skill_id=s.id, name=s.name, level=us.level, evidence_count=us.evidence_count,
            first_time_approvals=us.first_time_approvals, status=us.status, source=us.source,
        )
        for us, s in rows
    ]


async def _target(session: AsyncSession, principal: Principal, user_id: uuid.UUID, action: str) -> User:
    user = await session.get(User, user_id)
    if user is None:
        raise NotFound("Utilizatorul nu există.")
    leads = await leads_user(session, principal.user.id, user.id)
    await require(session, principal, action, Resource("user", user.id, owner_id=user.id, attrs={"leads_owner": leads}))
    return user


@router.get("/skills", response_model=list[SkillOut])
async def catalog(principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)):
    await require(session, principal, "user.directory")
    return [SkillOut(id=s.id, name=s.name) for s in (await session.scalars(select(Skill).order_by(Skill.name))).all()]


@router.get("/users/{user_id}/skills", response_model=list[UserSkillOut])
async def user_skills(
    user_id: uuid.UUID, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
):
    await require(session, principal, "user.directory")
    return await _user_skills(session, user_id)


@router.put("/users/{user_id}/skills", response_model=list[UserSkillOut])
async def set_skills(
    user_id: uuid.UUID,
    body: list[SkillLevel],
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
):
    """Manager, or the leader of the user's group, sets skill levels (active immediately)."""
    user = await _target(session, principal, user_id, "skill.manage")
    for item in body:
        skill = await _skill(session, item.skill)
        us = await session.get(UserSkill, (user.id, skill.id))
        if us is None:
            session.add(UserSkill(user_id=user.id, skill_id=skill.id, level=item.level, history=[], source="manual"))
        else:
            us.level, us.status, us.source, us.history = item.level, "active", "manual", []
    await audit.record(
        session, action="skill.set", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="user", resource_id=user.id, payload={"skills": [f"{i.skill} {i.level}" for i in body]},
    )
    await session.commit()
    return await _user_skills(session, user.id)


@router.post("/users/me/skills/propose", response_model=list[UserSkillOut])
async def propose_skill(
    body: SkillLevel, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
):
    """An employee proposes a skill for themself: pending until a leader approves it."""
    await require(session, principal, "skill.propose")
    skill = await _skill(session, body.skill)
    if await session.get(UserSkill, (principal.user.id, skill.id)) is None:
        session.add(
            UserSkill(user_id=principal.user.id, skill_id=skill.id, level=body.level, history=[], status="pending", source="self")
        )
        await audit.record(
            session, action="skill.propose", actor_id=principal.user.id, device_id=principal.device.id,
            resource_type="user", resource_id=principal.user.id, payload={"skill": body.skill, "level": body.level},
        )
        await session.commit()
    return await _user_skills(session, principal.user.id)


@router.post("/users/{user_id}/skills/{skill_id}/approve", response_model=list[UserSkillOut])
async def approve_skill(
    user_id: uuid.UUID,
    skill_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
):
    user = await _target(session, principal, user_id, "skill.manage")
    us = await session.get(UserSkill, (user.id, skill_id))
    if us is None:
        raise NotFound("Propunerea de competență nu există.")
    us.status = "active"
    await audit.record(
        session, action="skill.approve", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="user", resource_id=user.id, payload={"skill_id": str(skill_id)},
    )
    await session.commit()
    return await _user_skills(session, user.id)


@router.patch("/users/{user_id}/clearance", response_model=dict)
async def set_clearance(
    user_id: uuid.UUID,
    body: ClearanceChange,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
):
    """Only the manager changes clearance; never automatically (spec §7). Signed in E7."""
    user = await _target(session, principal, user_id, "user.set_clearance")
    previous = user.clearance
    user.clearance = body.clearance
    await audit.record(
        session, action="user.set_clearance", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="user", resource_id=user.id, payload={"from": previous, "to": body.clearance},
    )
    await session.commit()
    return {"user_id": str(user.id), "clearance": user.clearance}
