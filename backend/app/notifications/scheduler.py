"""Background check for deadlines at risk, run inside the API process."""

import asyncio
import logging

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.notifications.service import warn_deadlines

log = logging.getLogger(__name__)


async def deadline_loop() -> None:
    settings = get_settings()
    while True:
        try:
            async with SessionLocal() as session:
                warned = await warn_deadlines(session)
            if warned:
                log.info("deadline warnings sent for %d task(s)", warned)
        except Exception:  # noqa: BLE001 – a failed scan must not stop the next ones
            log.exception("deadline scan failed")
        await asyncio.sleep(settings.deadline_scan_minutes * 60)
