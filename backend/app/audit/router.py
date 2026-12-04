from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import service
from app.core.db import get_session
from app.core.deps import Principal, get_principal, require

router = APIRouter(prefix="/audit", tags=["audit"])


class VerifyOut(BaseModel):
    status: str  # "ok" | "tampered"
    events_checked: int
    first_bad_id: int | None = None
    problem: str | None = None


@router.get("/verify", response_model=VerifyOut)
async def verify(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> VerifyOut:
    """Recompute the whole hash chain. Reports the first altered event, if any."""
    await require(session, principal, "audit.verify")
    result = await service.verify_chain(session)
    await service.record(
        session, action="audit.verify", actor_id=principal.user.id, device_id=principal.device.id,
        payload={"ok": result.ok, "events_checked": result.events_checked},
    )
    await session.commit()
    return VerifyOut(
        status="ok" if result.ok else "tampered",
        events_checked=result.events_checked,
        first_bad_id=result.first_bad_id,
        problem=result.problem,
    )
