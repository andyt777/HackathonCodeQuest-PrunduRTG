"""Group facts used by authorization decisions."""

import uuid

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.groups.models import Group, GroupMember


async def leads_user(session: AsyncSession, leader_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """True if `leader_id` leads a group that `user_id` is a member of."""
    if leader_id == user_id:
        return False
    return bool(
        await session.scalar(
            select(
                exists().where(
                    Group.leader_id == leader_id,
                    GroupMember.group_id == Group.id,
                    GroupMember.user_id == user_id,
                )
            )
        )
    )


async def is_member(session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    return await session.get(GroupMember, (group_id, user_id)) is not None
