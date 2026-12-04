"""Uniform error responses: {"error": {"code": "...", "message": "<mesaj în română>"}}.

`code` is stable and machine-readable (the mobile app switches on it, e.g. `device_revoked`);
`message` is shown to the user as-is.
"""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded


class AppError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class Unauthorized(AppError):
    def __init__(self, code: str = "token_invalid", message: str = "Sesiune invalidă. Autentifică-te din nou.") -> None:
        super().__init__(401, code, message)


class Forbidden(AppError):
    def __init__(self, message: str = "Nu ai dreptul să faci această acțiune.") -> None:
        super().__init__(403, "forbidden", message)


class NotFound(AppError):
    def __init__(self, message: str = "Resursa nu există.") -> None:
        super().__init__(404, "not_found", message)


class Conflict(AppError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(409, code, message)


def _body(code: str, message: str) -> dict:
    return {"error": {"code": code, "message": message}}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        headers = {"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None
        return JSONResponse(status_code=exc.status_code, content=_body(exc.code, exc.message), headers=headers)

    @app.exception_handler(RateLimitExceeded)
    async def _rate_limited(_: Request, __: RateLimitExceeded) -> JSONResponse:
        return JSONResponse(
            status_code=429,
            content=_body("rate_limited", "Prea multe încercări. Reîncearcă peste un minut."),
            headers={"Retry-After": "60"},
        )
