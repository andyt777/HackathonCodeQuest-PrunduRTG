from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import service
from app.auth.schemas import (
    LoginRequest,
    PreloginRequest,
    PreloginResponse,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
)
from app.core.db import get_session
from app.core.deps import Principal, get_principal
from app.core.rate_limit import AUTH_LIMIT, limiter

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED)
@limiter.limit(AUTH_LIMIT)
async def register(
    request: Request, body: RegisterRequest, session: AsyncSession = Depends(get_session)
) -> TokenPair:
    """Create an account. Public keys and the encrypted key backup are generated on the phone."""
    return await service.register(session, body)


@router.post("/prelogin", response_model=PreloginResponse)
@limiter.limit(AUTH_LIMIT)
async def prelogin(
    request: Request, body: PreloginRequest, session: AsyncSession = Depends(get_session)
) -> PreloginResponse:
    """Step 1 of login on a phone: get the salt to derive auth_key/backup_key from the password."""
    return await service.prelogin(session, body.email)


@router.post("/login", response_model=TokenPair)
@limiter.limit(AUTH_LIMIT)
async def login(
    request: Request, body: LoginRequest, session: AsyncSession = Depends(get_session)
) -> TokenPair:
    return await service.login(session, body)


@router.post("/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, session: AsyncSession = Depends(get_session)) -> TokenPair:
    """Exchange a refresh token for a new pair. The old refresh token becomes invalid."""
    return await service.refresh(session, body.refresh_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    principal: Principal = Depends(get_principal), session: AsyncSession = Depends(get_session)
) -> Response:
    await service.logout(session, principal.user, principal.device)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
