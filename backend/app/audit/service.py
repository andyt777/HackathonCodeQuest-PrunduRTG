"""Hash-chained audit log: append and verify (spec §9).

Each event stores the hash of the previous one, so changing, inserting or deleting an
event in the middle of the chain breaks every hash after it and is detected by verify().
"""

import hashlib
import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.models import AuditEvent

GENESIS_HASH = "0" * 64
# Arbitrary constant identifying the transaction-scoped advisory lock that serialises
# appends, so two concurrent requests can never link to the same previous event.
_AUDIT_LOCK_KEY = 0x52455445  # "RETE"


def canonical_json(data: dict[str, Any]) -> str:
    """Deterministic JSON: sorted keys, no whitespace, UTF-8 kept as-is."""
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def _hashable_fields(
    *,
    ts: datetime,
    actor_id: uuid.UUID | None,
    actor_type: str,
    device_id: uuid.UUID | None,
    action: str,
    resource_type: str | None,
    resource_id: str | None,
    decision: str,
    reason: str | None,
    payload: dict[str, Any],
    prev_hash: str,
) -> dict[str, Any]:
    return {
        "ts": ts.astimezone(UTC).isoformat(),
        "actor_id": str(actor_id) if actor_id else None,
        "actor_type": actor_type,
        "device_id": str(device_id) if device_id else None,
        "action": action,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "decision": decision,
        "reason": reason,
        "payload": payload,
        "prev_hash": prev_hash,
    }


def compute_hash(prev_hash: str, fields: dict[str, Any]) -> str:
    return hashlib.sha256((prev_hash + canonical_json(fields)).encode("utf-8")).hexdigest()


async def record(
    session: AsyncSession,
    *,
    action: str,
    decision: str = "allow",
    actor_id: uuid.UUID | None = None,
    actor_type: str = "human",
    device_id: uuid.UUID | None = None,
    resource_type: str | None = None,
    resource_id: str | uuid.UUID | None = None,
    reason: str | None = None,
    payload: dict[str, Any] | None = None,
) -> AuditEvent:
    """Append one event inside the caller's transaction (committed together with the action).

    Payloads must never contain secrets or task content – only ids and metadata.
    """
    await session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _AUDIT_LOCK_KEY})
    prev_hash = await session.scalar(
        select(AuditEvent.hash).order_by(AuditEvent.id.desc()).limit(1)
    ) or GENESIS_HASH

    ts = datetime.now(UTC)
    resource_id_str = str(resource_id) if resource_id is not None else None
    payload = payload or {}
    fields = _hashable_fields(
        ts=ts,
        actor_id=actor_id,
        actor_type=actor_type,
        device_id=device_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id_str,
        decision=decision,
        reason=reason,
        payload=payload,
        prev_hash=prev_hash,
    )
    event = AuditEvent(
        ts=ts,
        actor_id=actor_id,
        actor_type=actor_type,
        device_id=device_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id_str,
        decision=decision,
        reason=reason,
        payload_json=payload,
        prev_hash=prev_hash,
        hash=compute_hash(prev_hash, fields),
    )
    session.add(event)
    await session.flush()
    return event


@dataclass(frozen=True)
class VerifyResult:
    ok: bool
    events_checked: int
    first_bad_id: int | None = None
    problem: str | None = None


async def verify_chain(session: AsyncSession, batch_size: int = 1000) -> VerifyResult:
    """Walk the whole chain in id order and recompute every hash."""
    expected_prev = GENESIS_HASH
    checked = 0
    last_id = 0
    while True:
        rows = (
            await session.scalars(
                select(AuditEvent).where(AuditEvent.id > last_id).order_by(AuditEvent.id).limit(batch_size)
            )
        ).all()
        if not rows:
            return VerifyResult(ok=True, events_checked=checked)
        for ev in rows:
            if ev.prev_hash != expected_prev:
                return VerifyResult(False, checked, ev.id, "Legătura cu evenimentul anterior este ruptă.")
            fields = _hashable_fields(
                ts=ev.ts,
                actor_id=ev.actor_id,
                actor_type=ev.actor_type,
                device_id=ev.device_id,
                action=ev.action,
                resource_type=ev.resource_type,
                resource_id=ev.resource_id,
                decision=ev.decision,
                reason=ev.reason,
                payload=ev.payload_json,
                prev_hash=ev.prev_hash,
            )
            if compute_hash(ev.prev_hash, fields) != ev.hash:
                return VerifyResult(False, checked, ev.id, "Conținutul evenimentului a fost modificat.")
            expected_prev = ev.hash
            checked += 1
            last_id = ev.id
