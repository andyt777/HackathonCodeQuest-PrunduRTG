"""Task use cases: creation (with the key-circle rules), subtasks, state machine, parent auto-close."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core.authz import Decision, Resource, authorize
from app.core import events, signatures
from app.core.config import get_settings
from app.core.deps import Principal, require
from app.core.errors import AppError, Conflict
from app.groups.models import Group, GroupMember
from app.notifications import service as notifications
from app.skills import service as skills
from app.skills.models import Skill
from app.tasks.models import CLASSIFICATION_RANK, Task, TaskAssignment, TaskKeyEnvelope
from app.tasks.schemas import EnvelopeIn, StatusChange, SubtaskCreate, TaskCreate
from app.users.models import User

FINAL = ("finalizat", "anulat")
# A task can be split while its work has not ended or been refused/sent for review.
SPLITTABLE = ("nou", "acceptat", "in_lucru")
ACTIVE_ASSIGNMENT = ("pending", "accepted")

# (from, to) -> authorization action. Anything not listed is an illegal transition.
TRANSITIONS: dict[tuple[str, str], str] = {
    ("nou", "acceptat"): "task.accept",
    ("nou", "refuzat"): "task.refuse",
    ("acceptat", "in_lucru"): "task.start",
    ("in_lucru", "in_revizuire"): "task.submit",
    ("in_revizuire", "finalizat"): "task.approve",
    ("in_revizuire", "in_lucru"): "task.reject",  # sent back for rework
    **{(s, "anulat"): "task.cancel" for s in ("nou", "acceptat", "in_lucru", "in_revizuire", "refuzat")},
}

# (from, to) -> event type for the notifications/realtime layer (spec §8, §16).
STATUS_EVENTS: dict[tuple[str, str], str] = {
    ("nou", "acceptat"): "task.accepted",
    ("nou", "refuzat"): "task.refused",
    ("acceptat", "in_lucru"): "task.started",
    ("in_lucru", "in_revizuire"): "task.submitted",
    ("in_revizuire", "finalizat"): "task.approved",
    ("in_revizuire", "in_lucru"): "task.sent_back",
    **{(s, "anulat"): "task.cancelled" for s in ("nou", "acceptat", "in_lucru", "in_revizuire", "refuzat")},
}

# New status -> notification event (spec §8). Others (start, rework, cancel) notify nobody yet.
NOTIFIED = {
    "acceptat": "task.accepted",
    "refuzat": "task.refused",
    "in_revizuire": "task.submitted",
    "finalizat": "task.completed",
}

STATUS_ERRORS = {
    "refuzat": "Refuzul necesită un motiv.",
}


def _now() -> datetime:
    return datetime.now(UTC)


# --- Facts about a task, relative to one user (inputs for authorize) --------------------------

@dataclass
class TaskFacts:
    has_key: bool
    is_creator: bool
    is_assignee: bool
    is_assigner: bool
    is_self_assigned: bool
    is_group_leader: bool
    is_delegator: bool = False  # delegated the task to someone who has not accepted yet

    def resource(self, task: Task) -> Resource:
        return Resource(
            "task",
            task.id,
            attrs={
                "has_key": self.has_key,
                "is_creator": self.is_creator,
                "is_assignee": self.is_assignee,
                "is_self_assigned": self.is_self_assigned,
                "is_assigner": self.is_assigner,
                "is_group_leader": self.is_group_leader,
                "is_delegator": self.is_delegator,
            },
        )


async def task_facts(session: AsyncSession, task: Task, user_id: uuid.UUID) -> TaskFacts:
    has_key = await session.get(TaskKeyEnvelope, (task.id, user_id, task.key_version)) is not None
    active = (
        await session.scalars(
            select(TaskAssignment).where(
                TaskAssignment.task_id == task.id, TaskAssignment.status.in_(ACTIVE_ASSIGNMENT)
            )
        )
    ).all()
    mine = [a for a in active if a.assignee_user_id == user_id]
    leader_id = await session.scalar(select(Group.leader_id).where(Group.id == task.group_id)) if task.group_id else None
    return TaskFacts(
        has_key=has_key,
        is_creator=task.creator_id == user_id,
        is_assignee=bool(mine),
        is_assigner=any(a.delegated_by == user_id for a in active),
        # Someone who assigned the work to themself may also close it (no second person involved).
        is_self_assigned=bool(mine) and all(a.delegated_by == user_id for a in mine),
        is_group_leader=leader_id == user_id,
        is_delegator=any(a.delegated_by == user_id and a.status == "pending" for a in active),
    )


async def allowed_actions(session: AsyncSession, task: Task, user: User) -> list[str]:
    facts = await task_facts(session, task, user.id)
    resource = facts.resource(task)
    actions = [
        target
        for (src, target), action in TRANSITIONS.items()
        if src == task.status and authorize(user, action, resource) is Decision.ALLOW
    ]
    if (
        task.status in SPLITTABLE
        and task.parent_id is None
        and task.group_id is not None
        and authorize(user, "task.create_subtask", resource) is Decision.ALLOW
    ):
        actions.append("split")
    if (
        task.status not in FINAL
        and task.delegation_count < get_settings().max_delegations
        and authorize(user, "task.delegate", resource) is Decision.ALLOW
    ):
        actions.append("delegate")
    if task.status == "finalizat" and not task.circle_closed and authorize(user, "task.rekey", resource) is Decision.ALLOW:
        actions.append("rekey")
    return actions


# --- Creation ------------------------------------------------------------------------------------

async def _check_envelopes(
    session: AsyncSession, envelopes: list[EnvelopeIn], required: set[uuid.UUID], classification: str
) -> None:
    """The key must be wrapped for EXACTLY the people who need it (minimal circle), version 1,
    and every one of them must have the clearance for this classification."""
    if {e.user_id for e in envelopes} != required or len(envelopes) != len(required):
        raise AppError(
            422, "invalid_envelopes", "Cheia taskului trebuie împachetată exact pentru creator și executant."
        )
    if any(e.key_version != 1 for e in envelopes):
        raise AppError(422, "invalid_envelopes", "La creare, cheia taskului are versiunea 1.")
    for uid in required:
        user = await session.get(User, uid)
        if user is None or user.status != "active":
            raise AppError(422, "invalid_recipient", "Un participant nu există sau nu este activ.")
        if user.ecdh_public_key is None or user.mlkem_public_key is None:
            raise AppError(422, "invalid_recipient", f"{user.name} nu are încă chei de criptare.")
        if CLASSIFICATION_RANK[classification] > CLASSIFICATION_RANK[user.clearance]:
            raise AppError(
                403, "clearance_insufficient", f"{user.name} nu are clearance pentru nivelul „{classification}”."
            )


def _store_envelopes(session: AsyncSession, task_id: uuid.UUID, envelopes: list[EnvelopeIn], by: uuid.UUID) -> None:
    for e in envelopes:
        session.add(
            TaskKeyEnvelope(
                task_id=task_id, user_id=e.user_id, key_version=1, ephemeral_pub=e.ephemeral_pub,
                mlkem_ciphertext=e.mlkem_ciphertext, nonce=e.nonce, ciphertext=e.ciphertext, created_by=by,
            )
        )


def create_fields(
    task_id: uuid.UUID, classification: str, group_id: uuid.UUID | None, parent_id: uuid.UUID | None,
    assignee_id: uuid.UUID, title: bytes, description: bytes,
) -> dict:
    """Signed description of a task creation (see app/core/signatures.py)."""
    return {
        "a": "task.create", "cls": classification, "grp": str(group_id) if group_id else "",
        "h": signatures.sha256_hex(title, description), "par": str(parent_id) if parent_id else "",
        "task": str(task_id), "to": str(assignee_id), "v": 1,
    }


def _sign_content(task: Task, signature: bytes | None, user_id: uuid.UUID, action: str) -> None:
    if signature is not None:
        task.content_signature, task.content_signed_by, task.content_signed_action = signature, user_id, action


async def _category_id(session: AsyncSession, name: str | None) -> uuid.UUID | None:
    if not name:
        return None
    skill_id = await session.scalar(select(Skill.id).where(Skill.name == name))
    if skill_id is None:
        raise AppError(422, "unknown_skill", f"Competența „{name}” nu există în catalog.")
    return skill_id


async def _ensure_new_id(session: AsyncSession, task_id: uuid.UUID) -> None:
    if await session.get(Task, task_id) is not None:
        raise Conflict("task_exists", "Există deja un task cu acest identificator.")


async def _flush_new_task(session: AsyncSession) -> None:
    """Two concurrent creations with the same client-generated id: the loser gets 409, not 500."""
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise Conflict("task_exists", "Există deja un task cu acest identificator.") from None


async def create_task(session: AsyncSession, principal: Principal, body: TaskCreate) -> Task:
    user = principal.user
    group = await session.get(Group, body.group_id) if body.group_id else None
    if body.group_id and group is None:
        raise AppError(422, "invalid_group", "Grupul nu există.")
    await require(
        session, principal, "task.create",
        Resource("task", body.id, attrs={"group_leader_id": group.leader_id if group else None}),
    )
    if CLASSIFICATION_RANK[body.classification] > CLASSIFICATION_RANK[user.clearance]:
        raise AppError(403, "clearance_insufficient", "Nivelul de clasificare depășește clearance-ul tău.")
    await _ensure_new_id(session, body.id)

    # A group task goes to the group's leader; otherwise the creator keeps it.
    assignee_id = group.leader_id if group and group.leader_id != user.id else user.id
    await _check_envelopes(session, body.envelopes, {user.id, assignee_id}, body.classification)

    sig = await signatures.verify(
        session, user, create_fields(body.id, body.classification, body.group_id, None, assignee_id, body.title, body.description),
        body.signature, resource_type="task", resource_id=body.id,
    )
    task = Task(
        id=body.id, creator_id=user.id, group_id=body.group_id, classification=body.classification,
        priority=body.priority, deadline=body.deadline, encrypted_title=body.title,
        encrypted_description=body.description, category_skill_id=await _category_id(session, body.category),
    )
    _sign_content(task, body.signature, user.id, "task.create")
    session.add(task)
    await _flush_new_task(session)
    _store_envelopes(session, task.id, body.envelopes, user.id)
    session.add(
        TaskAssignment(
            task_id=task.id, assignee_user_id=assignee_id, assignee_group_id=body.group_id, delegated_by=user.id,
        )
    )
    await audit.record(
        session, action="task.create", actor_id=user.id, device_id=principal.device.id,
        resource_type="task", resource_id=task.id,
        payload={"classification": task.classification, "group_id": str(body.group_id) if body.group_id else None,
                 "assignee_id": str(assignee_id), "signature": sig},
    )
    if assignee_id != user.id:
        await events.emit(session, "task.assigned", task_id=task.id, actor_id=user.id, target_ids=[assignee_id])
        await notifications.emit(session, "task.assigned", task, user, target_id=assignee_id)
    await session.commit()
    return task


async def create_subtask(session: AsyncSession, principal: Principal, parent: Task, body: SubtaskCreate) -> Task:
    user = principal.user
    facts = await task_facts(session, parent, user.id)
    await require(session, principal, "task.create_subtask", facts.resource(parent))
    if parent.status not in SPLITTABLE:
        raise AppError(422, "parent_not_splittable", "Taskul principal nu mai poate fi împărțit în starea actuală.")
    if parent.parent_id is not None:
        raise AppError(422, "nested_subtask", "Un subtask nu poate fi împărțit mai departe.")
    if parent.deadline and (body.deadline is None or body.deadline > parent.deadline):
        raise AppError(422, "deadline_after_parent", "Termenul subtaskului nu poate depăși termenul taskului principal.")
    if CLASSIFICATION_RANK[body.classification] < CLASSIFICATION_RANK[parent.classification]:
        raise AppError(422, "classification_below_parent", "Un subtask nu poate avea un nivel mai mic decât taskul principal.")
    if parent.group_id is None:
        raise AppError(422, "no_group", "Doar taskurile unui grup se împart în subtaskuri.")
    # Separation of duties: the leader reviews subtasks, so cannot be their executor too
    # (otherwise they could approve their own work and auto-close the manager's task).
    if body.assignee_id == user.id:
        raise AppError(422, "assignee_is_leader", "Liderul nu își poate atribui singur un subtask.")
    if await session.get(GroupMember, (parent.group_id, body.assignee_id)) is None:
        raise AppError(422, "assignee_not_in_group", "Executantul trebuie să fie membru al grupului.")
    await _ensure_new_id(session, body.id)
    await _check_envelopes(session, body.envelopes, {user.id, body.assignee_id}, body.classification)

    sig = await signatures.verify(
        session, user,
        create_fields(body.id, body.classification, parent.group_id, parent.id, body.assignee_id, body.title, body.description),
        body.signature, resource_type="task", resource_id=body.id,
    )
    sub = Task(
        id=body.id, parent_id=parent.id, creator_id=user.id, group_id=parent.group_id,
        classification=body.classification, priority=body.priority, deadline=body.deadline,
        encrypted_title=body.title, encrypted_description=body.description,
        category_skill_id=await _category_id(session, body.category),
    )
    _sign_content(sub, body.signature, user.id, "task.create")
    session.add(sub)
    await _flush_new_task(session)
    _store_envelopes(session, sub.id, body.envelopes, user.id)
    session.add(TaskAssignment(task_id=sub.id, assignee_user_id=body.assignee_id, delegated_by=user.id))
    await audit.record(
        session, action="task.create_subtask", actor_id=user.id, device_id=principal.device.id,
        resource_type="task", resource_id=sub.id,
        payload={"parent_id": str(parent.id), "assignee_id": str(body.assignee_id), "signature": sig},
    )
    await events.emit(
        session, "task.assigned", task_id=sub.id, actor_id=user.id, target_ids=[body.assignee_id],
        parent_id=str(parent.id),
    )
    await notifications.emit(session, "task.assigned", sub, user, target_id=body.assignee_id)
    await session.commit()
    return sub


# --- State machine -------------------------------------------------------------------------------

async def change_status(session: AsyncSession, principal: Principal, task: Task, body: StatusChange) -> Task:
    # Row lock: two concurrent transitions (e.g. approve vs cancel) are serialised, and the
    # second one is re-validated against the state the first one produced.
    await session.refresh(task, with_for_update=True)
    action = TRANSITIONS.get((task.status, body.status))
    if action is None:
        raise AppError(
            409, "invalid_transition", f"Taskul nu poate trece din „{task.status}” în „{body.status}”."
        )
    facts = await task_facts(session, task, principal.user.id)
    await require(session, principal, action, facts.resource(task))
    if body.status == "refuzat" and body.reason is None:
        raise AppError(422, "reason_required", STATUS_ERRORS["refuzat"])
    sig = await signatures.verify(
        session, principal.user,
        {"a": "task.status", "h": signatures.sha256_hex(body.reason or body.result or b""), "st": body.status,
         "task": str(task.id), "v": task.key_version},
        body.signature, resource_type="task", resource_id=task.id,
    )

    now = _now()
    mine = (
        await session.scalars(
            select(TaskAssignment).where(
                TaskAssignment.task_id == task.id,
                TaskAssignment.assignee_user_id == principal.user.id,
                TaskAssignment.status.in_(ACTIVE_ASSIGNMENT),
            )
        )
    ).all()
    if body.status == "acceptat":
        task.accepted_at = now
        for a in mine:
            a.status, a.decided_at = "accepted", now
    elif body.status == "refuzat":
        for a in mine:
            a.status, a.decided_at, a.encrypted_refusal_reason = "refused", now, body.reason
    elif body.status == "in_revizuire" and body.result is not None:
        task.encrypted_result = body.result
    elif body.status == "in_lucru" and task.status == "in_revizuire":
        task.rework_count += 1  # sent back: no longer "approved first time"
    elif body.status == "finalizat":
        task.completed_at = now

    # Skill evidence for the executor(s) in the task's category (spec §7).
    if task.category_skill_id and body.status in ("finalizat", "refuzat"):
        executors = (
            [a.assignee_user_id for a in mine if a.delegated_by != a.assignee_user_id]
            if body.status == "refuzat"
            else list(
                await session.scalars(
                    select(TaskAssignment.assignee_user_id).where(
                        TaskAssignment.task_id == task.id,
                        TaskAssignment.status == "accepted",
                        # Work you assigned to yourself is no evidence of skill.
                        TaskAssignment.delegated_by != TaskAssignment.assignee_user_id,
                    )
                )
            )
        )
        late = task.deadline is not None and now > task.deadline
        if body.status == "refuzat" or late:
            outcome = skills.FAILED
        else:
            outcome = skills.FIRST_TIME if task.rework_count == 0 else skills.AFTER_REWORK
        for uid in executors:
            await skills.record_outcome(session, uid, task.category_skill_id, outcome)

    previous = task.status
    task.status = body.status
    await audit.record(
        session, action=action, actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="task", resource_id=task.id, payload={"from": previous, "to": body.status, "signature": sig},
    )
    delegators = sorted({a.delegated_by for a in mine if a.delegated_by != principal.user.id}, key=str)
    event_type = STATUS_EVENTS.get((previous, body.status))
    if event_type:
        await events.emit(
            session, event_type, task_id=task.id, actor_id=principal.user.id, target_ids=delegators,
            seal_verified=sig["signed"], **{"from": previous, "to": body.status},
        )
    if body.status == "finalizat":
        # "sigiliu verificat" on the completion notification = the approval was signed and verified.
        await events.emit(
            session, "task.completed", task_id=task.id, actor_id=principal.user.id, seal_verified=sig["signed"]
        )
    event = NOTIFIED.get(body.status)
    if event is not None:
        # seal_verified becomes True once the action's Ed25519 signature is checked (E7).
        await notifications.emit(session, event, task, principal.user, seal_verified=sig["signed"])
    if body.status == "anulat":
        await _cascade_cancel(session, task)
    if body.status in FINAL and task.parent_id is not None:
        await _maybe_close_parent(session, task.parent_id)
    await session.commit()
    return task


async def _cascade_cancel(session: AsyncSession, parent: Task) -> None:
    """Cancelling a task cancels its still-open subtasks."""
    children = (
        await session.scalars(
            select(Task).where(Task.parent_id == parent.id, Task.status.not_in(FINAL)).with_for_update()
        )
    ).all()
    for child in children:
        previous = child.status
        child.status = "anulat"
        await audit.record(
            session, action="task.cascade_cancel", actor_type="system", resource_type="task",
            resource_id=child.id, payload={"from": previous, "parent_id": str(parent.id)},
        )
        await events.emit(session, "task.cancelled", task_id=child.id, cascade_from=str(parent.id))


async def _maybe_close_parent(session: AsyncSession, parent_id: uuid.UUID) -> None:
    """Bonus rule (spec §7): when every subtask is finished, the parent closes automatically."""
    parent = await session.get(Task, parent_id, with_for_update=True)
    if parent is None or parent.status in FINAL:
        return
    await session.flush()
    open_children = await session.scalar(
        select(func.count()).select_from(Task).where(
            Task.parent_id == parent_id, Task.status.not_in(FINAL)
        )
    )
    done_children = await session.scalar(
        select(func.count()).select_from(Task).where(Task.parent_id == parent_id, Task.status == "finalizat")
    )
    if open_children or not done_children:
        return
    previous = parent.status
    parent.status = "finalizat"
    parent.completed_at = _now()
    await audit.record(
        session, action="task.auto_complete", actor_type="system", resource_type="task",
        resource_id=parent.id, payload={"from": previous, "subtasks_done": done_children},
    )
    await events.emit(session, "task.parent_completed", task_id=parent.id, subtasks_done=done_children)
    await notifications.emit(session, "task.parent_completed", parent, None)


async def progress(session: AsyncSession, task_id: uuid.UUID) -> tuple[int, int]:
    rows = (
        await session.execute(
            select(Task.status, func.count()).where(Task.parent_id == task_id, Task.status != "anulat")
            .group_by(Task.status)
        )
    ).all()
    total = sum(n for _, n in rows)
    done = sum(n for s, n in rows if s == "finalizat")
    return done, total
