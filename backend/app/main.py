"""FastAPI entrypoint for RETEAUA."""

import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import models  # noqa: F401 – registers all ORM models
from app.audit.router import router as audit_router
from app.auth.devices_router import router as devices_router
from app.auth.router import router as auth_router
from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import register_error_handlers
from app.core.rate_limit import limiter
from app.core.security_headers import SecurityHeadersMiddleware
from app.delegation.graph import router as graph_router
from app.dispatch.router import router as dispatch_router
from app.groups.router import router as groups_router
from app.skills.router import router as skills_router
from app.tasks.router import router as tasks_router
from app.meetings.router import router as meetings_router
from app.notifications import listeners as _notification_listeners  # noqa: F401 – registers event handlers
from app.notifications.router import router as notifications_router
from app.notifications.scheduler import deadline_loop
from app.realtime.router import router as realtime_router
from app.users.router import router as users_router

settings = get_settings()
settings.require_jwt_secret()  # fail fast: the API must never start without a signing key


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    # Periodic deadline check (notifications). Off in tests, which call the check directly.
    scan = None
    if settings.deadline_scan_minutes and settings.environment != "test":
        scan = asyncio.create_task(deadline_loop())
    yield
    if scan is not None:
        scan.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await scan


app = FastAPI(
    title=settings.app_name,
    description="API pentru managementul forței de muncă hibride (oameni + agenți AI), cu criptare end-to-end.",
    version="0.2.0",
    # Interactive docs are useful for the demo/jury but not exposed in production.
    docs_url="/docs" if settings.docs_enabled else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.docs_enabled else None,
    lifespan=lifespan,
)

app.state.limiter = limiter
register_error_handlers(app)

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(auth_router)
app.include_router(users_router)
app.include_router(devices_router)
app.include_router(audit_router)
app.include_router(groups_router)
app.include_router(tasks_router)
app.include_router(dispatch_router)
app.include_router(skills_router)
app.include_router(graph_router)
app.include_router(meetings_router)
app.include_router(notifications_router)
app.include_router(realtime_router)


@app.get("/health", tags=["system"])
async def health(session: AsyncSession = Depends(get_session)) -> JSONResponse:
    """Liveness + database readiness. Returns 503 if the database is unreachable."""
    try:
        await session.execute(text("SELECT 1"))
        db_status = "ok"
    except Exception:  # noqa: BLE001 – any DB failure means "not ready"
        db_status = "unavailable"
    status_code = 200 if db_status == "ok" else 503
    return JSONResponse(
        status_code=status_code,
        content={"status": "ok" if status_code == 200 else "degraded", "database": db_status},
    )
