"""Groups: the manager creates groups and appoints leaders; leaders manage their members (spec §6)."""

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core.authz import Decision, Resource, authorize
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require
from app.core.errors import AppError, Conflict, NotFound
from app.groups.models import Group, GroupMember
from app.users.models import User

router = APIRouter(prefix="/groups", tags=["groups"])


class GroupCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    leader_id: uuid.UUID
    member_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)


class MemberAdd(BaseModel):
    user_id: uuid.UUID


class MemberOut(BaseModel):
    user_id: uuid.UUID
    name: str
    type: str
    role: str
    role_in_group: str
    clearance: str
    status: str


class GroupOut(BaseModel):
    id: uuid.UUID
    name: str
    leader_id: uuid.UUID
    auto_assign: bool
    created_at: datetime
    members: list[MemberOut]


async def group_members(session: AsyncSession, group_id: uuid.UUID) -> list[MemberOut]:
    rows = (
        await session.execute(
            select(GroupMember, User)
            .join(User, User.id == GroupMember.user_id)
            .where(GroupMember.group_id == group_id)
            .order_by(GroupMember.role_in_group, User.name)
        )
    ).all()
    return [
        MemberOut(
            user_id=u.id, name=u.name, type=u.type, role=u.role, role_in_group=m.role_in_group,
            clearance=u.clearance, status=u.status,
        )
        for m, u in rows
    ]


async def _group_out(session: AsyncSession, g: Group) -> GroupOut:
    return GroupOut(
        id=g.id, name=g.name, leader_id=g.leader_id, auto_assign=g.auto_assign, created_at=g.created_at,
        members=await group_members(session, g.id),
    )


async def _get_group(session: AsyncSession, group_id: uuid.UUID) -> Group:
    group = await session.get(Group, group_id)
    if group is None:
        raise NotFound("Grupul nu există.")
    return group


def _group_resource(group: Group) -> Resource:
    return Resource("group", group.id, attrs={"leader_id": group.leader_id})


@router.post("", response_model=GroupOut, status_code=status.HTTP_201_CREATED)
async def create_group(
    body: GroupCreate, principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> GroupOut:
    await require(session, principal, "group.create")
    leader = await session.get(User, body.leader_id)
    if leader is None or leader.type != "human" or leader.status != "active" or leader.role == "agent":
        raise AppError(422, "invalid_leader", "Liderul trebuie să fie un utilizator uman activ.")

    group = Group(name=body.name.strip(), leader_id=leader.id, created_by=principal.user.id)
    session.add(group)
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise Conflict("group_exists", "Există deja un grup cu acest nume.") from None

    # Appointing a leader grants the global 'leader' role (rights to create tasks and subtasks).
    if leader.role == "member":
        leader.role = "leader"
    session.add(GroupMember(group_id=group.id, user_id=leader.id, role_in_group="leader"))
    for uid in dict.fromkeys(body.member_ids):
        if uid == leader.id:
            continue
        member = await session.get(User, uid)
        if member is None or member.status != "active":
            raise AppError(422, "invalid_member", "Unul dintre membri nu există sau nu este activ.")
        session.add(GroupMember(group_id=group.id, user_id=uid, role_in_group="member"))

    await audit.record(
        session, action="group.create", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="group", resource_id=group.id, payload={"leader_id": str(leader.id)},
    )
    await session.commit()
    return await _group_out(session, group)


@router.get("", response_model=list[GroupOut])
async def list_groups(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> list[GroupOut]:
    """Managers see every group; everyone else sees the groups they belong to."""
    query = select(Group).order_by(Group.name)
    if authorize(principal.user, "group.list_all") is not Decision.ALLOW:
        query = query.join(GroupMember, GroupMember.group_id == Group.id).where(
            GroupMember.user_id == principal.user.id
        )
    groups = (await session.scalars(query)).all()
    return [await _group_out(session, g) for g in groups]


@router.post("/{group_id}/members", response_model=GroupOut)
async def add_member(
    group_id: uuid.UUID,
    body: MemberAdd,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> GroupOut:
    group = await _get_group(session, group_id)
    await require(session, principal, "group.manage_members", _group_resource(group))
    user = await session.get(User, body.user_id)
    if user is None or user.status != "active":
        raise AppError(422, "invalid_member", "Utilizatorul nu există sau nu este activ.")
    # A leader may only recruit ordinary members or agents – never a manager or another leader
    # (membership gives the leader power over that person's devices).
    if principal.user.role != "manager" and user.role not in ("member", "agent"):
        raise AppError(403, "forbidden", "Liderul poate adăuga doar membri sau agenți.")
    if await session.get(GroupMember, (group.id, user.id)) is not None:
        raise Conflict("already_member", "Utilizatorul este deja membru al grupului.")
    session.add(GroupMember(group_id=group.id, user_id=user.id, role_in_group="member"))
    await audit.record(
        session, action="group.add_member", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="group", resource_id=group.id, payload={"user_id": str(user.id)},
    )
    await session.commit()
    return await _group_out(session, group)


@router.delete("/{group_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    group_id: uuid.UUID,
    user_id: uuid.UUID,
    principal: Principal = Depends(get_principal),
    session: AsyncSession = Depends(get_session),
) -> Response:
    group = await _get_group(session, group_id)
    await require(session, principal, "group.manage_members", _group_resource(group))
    if user_id == group.leader_id:
        raise AppError(422, "cannot_remove_leader", "Liderul nu poate fi scos din propriul grup.")
    member = await session.get(GroupMember, (group.id, user_id))
    if member is None:
        raise NotFound("Utilizatorul nu este membru al grupului.")
    await session.delete(member)
    await audit.record(
        session, action="group.remove_member", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="group", resource_id=group.id, payload={"user_id": str(user_id)},
    )
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
