"""Delegation, withdrawal and closing the circle (spec §5 and §7, criteria 7 and 11).

Delegation rules (all checked here, on the server):
 1. at most MAX_DELEGATIONS delegations per task (withdrawing an unaccepted one gives it back);
 2. never to someone who already received the task (or created it);
 3. to one user, or to a group – then every member of the group gets the key;
 4. a task may have several executors;
 5. every recipient needs clearance >= the task's classification;
 6. every refusal is a clear Romanian message.
The new recipients' key envelopes are produced on the delegator's phone (the server never has
the task key) and must match the recipients exactly.
"""

import hashlib
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service as audit
from app.core import events, signatures
from app.auth.models import Device
from app.core.config import get_settings
from app.core.deps import Principal, require
from app.core.errors import AppError, Conflict, NotFound
from app.dispatch.models import DispatchProposal
from app.groups.models import Group, GroupMember
from app.notifications import service as notifications
from app.tasks.models import CLASSIFICATION_RANK, Task, TaskAssignment, TaskKeyEnvelope
from app.tasks.schemas import DelegateRequest, EnvelopeIn, RekeyRequest
from app.tasks.service import FINAL, task_facts
from app.users.models import User

RECEIVED = ("pending", "accepted", "refused", "delegated")  # "already received the task"


async def received_by(session: AsyncSession, task: Task) -> set[uuid.UUID]:
    """Everyone who already received this task (rule 2): its creator and every non-withdrawn assignee."""
    rows = await session.scalars(
        select(TaskAssignment.assignee_user_id).where(
            TaskAssignment.task_id == task.id, TaskAssignment.status.in_(RECEIVED)
        )
    )
    return {task.creator_id, *rows}


async def ineligibility(session: AsyncSession, task: Task, user: User, received: set[uuid.UUID]) -> str | None:
    """Why `user` cannot receive `task` (None = eligible). Shared with the Dispatcher's strict filter."""
    first = user.name.split(" ")[0]
    if user.id in received:
        return f"{first} a primit deja taskul"
    if user.status != "active":
        return f"{first} este indisponibil momentan"
    if CLASSIFICATION_RANK[task.classification] > CLASSIFICATION_RANK[user.clearance]:
        return f"{first} nu are clearance pentru nivelul „{task.classification}”"
    if user.ecdh_public_key is None or user.mlkem_public_key is None:
        return f"{first} nu are încă chei de criptare"
    if user.type == "human":
        active_device = await session.scalar(
            select(Device.id).where(Device.user_id == user.id, Device.status != "revoked").limit(1)
        )
        if active_device is None:
            return f"{first} este indisponibil momentan"
    return None


def _check_envelopes(envelopes: list[EnvelopeIn], recipients: set[uuid.UUID], key_version: int) -> None:
    if {e.user_id for e in envelopes} != recipients or len(envelopes) != len(recipients):
        raise AppError(422, "invalid_envelopes", "Cheia taskului trebuie împachetată exact pentru noii destinatari.")
    if any(e.key_version != key_version for e in envelopes):
        raise AppError(422, "invalid_envelopes", "Cheia trebuie împachetată pentru versiunea curentă.")


def _store(session: AsyncSession, task: Task, envelopes: list[EnvelopeIn], by: uuid.UUID, version: int) -> None:
    for e in envelopes:
        session.add(
            TaskKeyEnvelope(
                task_id=task.id, user_id=e.user_id, key_version=version, ephemeral_pub=e.ephemeral_pub,
                mlkem_ciphertext=e.mlkem_ciphertext, nonce=e.nonce, ciphertext=e.ciphertext, created_by=by,
            )
        )


async def delegate(session: AsyncSession, principal: Principal, task: Task, body: DelegateRequest) -> Task:
    actor = principal.user
    await session.refresh(task, with_for_update=True)  # serialise concurrent delegations (counter)
    facts = await task_facts(session, task, actor.id)
    await require(session, principal, "task.delegate", facts.resource(task))

    if task.status in FINAL:
        raise AppError(409, "task_closed", "Taskul este închis și nu mai poate fi delegat.")
    max_delegations = get_settings().max_delegations
    if task.delegation_count >= max_delegations:
        raise AppError(409, "delegation_limit", f"Taskul a fost deja delegat de {max_delegations} ori.")
    if (body.to_user_id is None) == (body.to_group_id is None):
        raise AppError(422, "invalid_target", "Alege fie o persoană, fie un grup.")

    received = await received_by(session, task)
    group: Group | None = None
    if body.to_user_id:
        user = await session.get(User, body.to_user_id)
        if user is None:
            raise NotFound("Destinatarul nu există.")
        if user.id in received:
            raise AppError(409, "already_received", "Nu poți delega cuiva care a primit deja taskul.")
        targets = [user]
    else:
        group = await session.get(Group, body.to_group_id)
        if group is None:
            raise NotFound("Grupul nu există.")
        member_ids = list(await session.scalars(select(GroupMember.user_id).where(GroupMember.group_id == group.id)))
        already = [u for u in member_ids if u in received]
        if already:
            names = ", ".join([(await session.get(User, u)).name.split(" ")[0] for u in already])
            raise AppError(409, "already_received", f"Nu poți delega grupului: {names} a primit deja taskul.")
        targets = [await session.get(User, u) for u in member_ids]
        if not targets:
            raise AppError(422, "empty_group", "Grupul nu are membri.")

    for user in targets:
        reason = await ineligibility(session, task, user, received)
        if reason:
            raise AppError(403 if "clearance" in reason else 422, "ineligible", reason)
    if any(u.id == actor.id for u in targets):
        raise AppError(409, "already_received", "Nu îți poți delega singur taskul.")

    _check_envelopes(body.envelopes, {u.id for u in targets}, task.key_version)
    # The signature covers the exact envelopes: the server cannot swap a recipient's key.
    sig = await signatures.verify(
        session, actor,
        {"a": "task.delegate", "env": signatures.envelopes_hash(body.envelopes), "task": str(task.id),
         "to": str(body.to_user_id) if body.to_user_id else f"group:{body.to_group_id}", "v": task.key_version},
        body.signature, resource_type="task", resource_id=task.id,
    )

    proposal: DispatchProposal | None = None
    if body.proposal_id:
        proposal = await session.get(DispatchProposal, body.proposal_id, with_for_update=True)
        if proposal is None or proposal.task_id != task.id or proposal.created_by != actor.id or proposal.status != "pending":
            raise AppError(409, "invalid_proposal", "Propunerea Dispecerului nu mai este valabilă.")
        if body.to_user_id != proposal.best_user_id:
            raise AppError(409, "invalid_proposal", "Aprobarea propunerii deleagă doar persoanei recomandate.")

    # The delegator's own active assignment becomes part of the chain ("delegated").
    now = datetime.now(UTC)
    mine = (
        await session.scalars(
            select(TaskAssignment).where(
                TaskAssignment.task_id == task.id,
                TaskAssignment.assignee_user_id == actor.id,
                TaskAssignment.status.in_(("pending", "accepted")),
            )
        )
    ).all()
    for a in mine:
        a.status, a.decided_at = "delegated", now

    _store(session, task, body.envelopes, actor.id, task.key_version)
    batch = uuid.uuid4()
    for user in targets:
        session.add(
            TaskAssignment(
                task_id=task.id, assignee_user_id=user.id, assignee_group_id=group.id if group else None,
                delegated_by=actor.id, encrypted_handoff_note=body.handoff_note, delegation_batch=batch,
            )
        )
    task.delegation_count += 1
    task.status = "nou"  # waiting for the new executor(s) to accept
    task.returned = False
    if proposal:
        proposal.status, proposal.decided_at = "approved", now

    await audit.record(
        session, action="task.delegate", actor_id=actor.id, device_id=principal.device.id,
        actor_type="dispatcher" if proposal and proposal.auto else "human",
        resource_type="task", resource_id=task.id,
        payload={
            "to": [str(u.id) for u in targets], "group_id": str(group.id) if group else None,
            "delegation_count": task.delegation_count, "proposal_id": str(proposal.id) if proposal else None,
            "signature": sig,
        },
    )
    await events.emit(
        session, "task.delegated", task_id=task.id, actor_id=actor.id, target_ids=[u.id for u in targets],
        group_id=str(group.id) if group else None, delegation_count=task.delegation_count,
        by_dispatcher=bool(proposal and proposal.auto),
    )
    for user in targets:
        await notifications.emit(session, "task.assigned", task, actor, target_id=user.id)
    await session.commit()
    return task


async def withdraw(session: AsyncSession, principal: Principal, task: Task, assignment_id: uuid.UUID) -> Task:
    """Withdraw a delegation the recipient has not accepted yet. Does not count against the limit,
    and the recipient's key envelope is removed."""
    await session.refresh(task, with_for_update=True)
    assignment = await session.get(TaskAssignment, assignment_id, with_for_update=True)
    if assignment is None or assignment.task_id != task.id:
        raise NotFound("Delegarea nu există.")
    facts = await task_facts(session, task, principal.user.id)
    resource = facts.resource(task)
    # Only an unaccepted DELEGATION can be withdrawn – never the initial assignment of a task.
    resource.attrs["is_delegator"] = (
        assignment.delegated_by == principal.user.id
        and assignment.status == "pending"
        and assignment.delegation_batch is not None
    )
    await require(session, principal, "task.withdraw", resource)

    now = datetime.now(UTC)
    assignment.status, assignment.decided_at = "withdrawn", now
    others_in_batch = await session.scalar(
        select(TaskAssignment.id).where(
            TaskAssignment.delegation_batch == assignment.delegation_batch,
            TaskAssignment.status != "withdrawn",
            TaskAssignment.id != assignment.id,
        ).limit(1)
    )
    if others_in_batch is None:
        # The whole delegation was withdrawn before anyone accepted it: the counter is given
        # back and the delegator executes the task again.
        task.delegation_count = max(0, task.delegation_count - 1)
        prev = await session.scalar(
            select(TaskAssignment).where(
                TaskAssignment.task_id == task.id,
                TaskAssignment.assignee_user_id == principal.user.id,
                TaskAssignment.status == "delegated",
            ).order_by(TaskAssignment.decided_at.desc()).limit(1)
        )
        if prev is not None:
            prev.status = "accepted"
    await session.execute(
        delete(TaskKeyEnvelope).where(
            TaskKeyEnvelope.task_id == task.id,
            TaskKeyEnvelope.user_id == assignment.assignee_user_id,
            TaskKeyEnvelope.key_version == task.key_version,
        )
    )
    await audit.record(
        session, action="task.withdraw", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="task", resource_id=task.id, payload={"assignee_id": str(assignment.assignee_user_id)},
    )
    await events.emit(
        session, "task.withdrawn", task_id=task.id, actor_id=principal.user.id, target_ids=[assignment.assignee_user_id]
    )
    await session.commit()
    return task


async def rekey_recipients(session: AsyncSession, task: Task) -> set[uuid.UUID]:
    """Who keeps the key after completion (spec §5): the creator, the group leader and the final
    human executor(s) – each only if still eligible (active, clearance, keys). Intermediaries
    ('delegated') and agents lose access."""
    candidates = {task.creator_id}
    if task.group_id:
        leader = await session.scalar(select(Group.leader_id).where(Group.id == task.group_id))
        if leader:
            candidates.add(leader)
    finals = await session.execute(
        select(TaskAssignment.assignee_user_id, User.type)
        .join(User, User.id == TaskAssignment.assignee_user_id)
        .where(TaskAssignment.task_id == task.id, TaskAssignment.status == "accepted")
    )
    candidates |= {uid for uid, utype in finals if utype == "human"}
    keep = set()
    for uid in candidates:
        user = await session.get(User, uid)
        if user is not None and await ineligibility(session, task, user, received=set()) is None:
            keep.add(uid)
    return keep


async def rekey(session: AsyncSession, principal: Principal, task: Task, body: RekeyRequest) -> Task:
    """Closing the circle: new task key (version + 1), content re-encrypted on the phone, envelopes
    only for the people who still need the task. Older envelopes stay (history) but the content
    on the server is now readable only with the new key."""
    await session.refresh(task, with_for_update=True)
    facts = await task_facts(session, task, principal.user.id)
    await require(session, principal, "task.rekey", facts.resource(task))
    if task.status != "finalizat":
        raise AppError(409, "not_finished", "Cercul se închide doar după finalizarea taskului.")
    if task.circle_closed:
        raise Conflict("circle_closed", "Cercul acestui task este deja închis.")
    if body.key_version != task.key_version + 1:
        raise AppError(409, "stale_key_version", "Versiunea cheii nu este cea așteptată.")
    keep = await rekey_recipients(session, task)
    # Whoever generates the new key knows it: only someone who KEEPS access may do it.
    if principal.user.id not in keep:
        raise AppError(403, "forbidden", "Doar cine rămâne în cerc poate genera cheia nouă.")
    _check_envelopes(body.envelopes, keep, body.key_version)
    sig = await signatures.verify(
        session, principal.user,
        {"a": "task.rekey", "h": signatures.sha256_hex(body.title, body.description, body.result or b""),
         "task": str(task.id), "v": body.key_version},
        body.signature, resource_type="task", resource_id=task.id,
    )

    previous = (
        await session.scalars(
            select(TaskKeyEnvelope.user_id).where(
                TaskKeyEnvelope.task_id == task.id, TaskKeyEnvelope.key_version == task.key_version
            )
        )
    ).all()
    _store(session, task, body.envelopes, principal.user.id, body.key_version)
    # Hashes of the content before re-encryption, so a rewrite is visible in the audit trail.
    previous_hashes = {
        name: hashlib.sha256(value).hexdigest()[:16]
        for name, value in (
            ("title", task.encrypted_title), ("description", task.encrypted_description),
            ("result", task.encrypted_result or b""),
        )
    }
    task.key_version = body.key_version
    task.encrypted_title, task.encrypted_description = body.title, body.description
    task.encrypted_result = body.result
    task.circle_closed = True
    # The new content is vouched for by whoever re-encrypted it (or by nobody, if unsigned).
    task.content_signature = body.signature
    task.content_signed_by = principal.user.id if body.signature else None
    task.content_signed_action = "task.rekey" if body.signature else None
    # Workflow notes were encrypted with the old key: they are dropped rather than kept readable
    # by the people who just lost access.
    for a in (await session.scalars(select(TaskAssignment).where(TaskAssignment.task_id == task.id))).all():
        a.encrypted_handoff_note = None
        a.encrypted_refusal_reason = None

    await audit.record(
        session, action="task.rekey", actor_id=principal.user.id, device_id=principal.device.id,
        resource_type="task", resource_id=task.id,
        payload={
            "key_version": task.key_version, "kept": len(keep), "previous_ciphertext_sha256": previous_hashes,
            "signature": sig,
            "removed": sorted(str(u) for u in set(previous) - keep),
        },
    )
    await events.emit(
        session, "task.rekeyed", task_id=task.id, actor_id=principal.user.id, target_ids=sorted(keep, key=str),
        key_version=task.key_version, removed=sorted(str(u) for u in set(previous) - keep),
    )
    await session.commit()
    return task
