"""In-process registry of live WebSocket connections, keyed by user and device.

Publishing is synchronous and never blocks: each connection has its own queue, drained by
the connection's sender task. Messages that cannot be delivered (user offline, queue full)
are simply dropped – the `notifications` table is the source of truth and the app asks for
what it missed when it reconnects.

The API runs as a single uvicorn process (Dockerfile CMD), so an in-memory hub is enough.
Several workers would need a shared bus (e.g. Postgres LISTEN/NOTIFY) behind publish().
"""

import asyncio
import uuid
from dataclasses import dataclass, field
from typing import Any

QUEUE_SIZE = 100
# Sentinel put on a queue to make the sender close the socket with a code.
CLOSE = "__close__"


@dataclass(eq=False)
class Connection:
    user_id: uuid.UUID
    device_id: uuid.UUID
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(QUEUE_SIZE))

    def put(self, message: Any) -> bool:
        try:
            self.queue.put_nowait(message)
            return True
        except asyncio.QueueFull:
            return False


class Hub:
    def __init__(self) -> None:
        self._by_user: dict[uuid.UUID, set[Connection]] = {}

    def register(self, user_id: uuid.UUID, device_id: uuid.UUID) -> Connection:
        conn = Connection(user_id, device_id)
        self._by_user.setdefault(user_id, set()).add(conn)
        return conn

    def unregister(self, conn: Connection) -> None:
        conns = self._by_user.get(conn.user_id)
        if conns is not None:
            conns.discard(conn)
            if not conns:
                del self._by_user[conn.user_id]

    def publish(self, user_id: uuid.UUID, message: dict[str, Any]) -> int:
        """Send to every open connection of the user. Returns how many accepted it."""
        return sum(conn.put(message) for conn in list(self._by_user.get(user_id, ())))

    def close_device(self, device_id: uuid.UUID, message: dict[str, Any], code: int) -> int:
        """Send a last message to the device's connections, then close them with `code`."""
        closed = 0
        for conns in list(self._by_user.values()):
            for conn in list(conns):
                if conn.device_id == device_id:
                    if not (conn.put(message) and conn.put((CLOSE, code))):
                        # A full queue must not keep a revoked device connected.
                        while not conn.queue.empty():
                            conn.queue.get_nowait()
                        conn.put(message)
                        conn.put((CLOSE, code))
                    closed += 1
        return closed

    def connected(self, user_id: uuid.UUID) -> int:
        return len(self._by_user.get(user_id, ()))


hub = Hub()
