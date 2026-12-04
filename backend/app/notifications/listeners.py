"""Notifications listen to the domain events (app/core/events.py) – agreed with the task and
delegation side: they emit, this module listens, nobody writes in the other's folder.

- @events.in_transaction: the notification rows are saved together with the action, or not at all.
- @events.after_commit: the live push (WebSocket) leaves only once the action is committed.
"""

import uuid

from app.auth.models import Device
from app.core import events
from app.notifications import service
from app.realtime.hub import hub
from app.tasks.models import Task
from app.users.models import User

# Domain event -> app notification type. Events not listed have no notification (yet): the app
# has an icon only for these types (mobile/src/components/notifications/meta.ts).
TASK_EVENTS = {
    "task.assigned": "task.assigned",
    "task.delegated": "task.assigned",
    "task.accepted": "task.accepted",
    "task.refused": "task.refused",
    "task.submitted": "task.submitted",
    # task.approved is always followed by task.completed, which tells the whole chain.
    "task.completed": "task.completed",
    "task.parent_completed": "task.parent_completed",
    "task.deadline_warning": "task.deadline_warning",
}


@events.in_transaction
async def store_notifications(session, ev: events.Event) -> None:
    actor = await session.get(User, ev.actor_id) if ev.actor_id else None
    if ev.type == "device.revoked":
        device = await session.get(Device, uuid.UUID(str(ev.data["device_id"])))
        if device is not None and actor is not None:
            await service.device_revoked(session, device, actor, event_id=ev.id)
        return
    if ev.type == "sentinel.alert":
        await service.alert(session, list(ev.target_ids), str(ev.data["body"]), event_id=ev.id, task_id=ev.task_id)
        return

    kind = TASK_EVENTS.get(ev.type)
    if kind is None or ev.task_id is None:
        return
    task = await session.get(Task, ev.task_id)
    if task is None:
        return
    seal = bool(ev.data.get("seal_verified", False))
    if kind == "task.assigned":
        for target in ev.target_ids:
            await service.notify_task(session, kind, task, actor, target_id=target, event_id=ev.id, seal_verified=seal)
    else:
        await service.notify_task(session, kind, task, actor, event_id=ev.id, seal_verified=seal)


@events.after_commit
async def push_notifications(ev: events.Event) -> None:
    for kind, target, message, code in service.take_staged(ev.id):
        if kind == "user":
            hub.publish(target, message)
        else:
            hub.close_device(target, message, code or service.WS_UNAUTHORIZED)
