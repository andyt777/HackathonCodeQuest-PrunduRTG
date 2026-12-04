"""Smoke tests for the API skeleton: health endpoint and security headers."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.db import get_session
from app.main import app


class _BrokenSession:
    async def execute(self, *_args, **_kwargs):
        raise ConnectionError("db down")


@pytest.fixture
async def client():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


async def test_health_ok_with_real_database(client: AsyncClient):
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


async def test_health_reports_degraded_when_database_down(client: AsyncClient):
    async def broken_session():
        yield _BrokenSession()

    app.dependency_overrides[get_session] = broken_session
    response = await client.get("/health")
    assert response.status_code == 503
    assert response.json()["database"] == "unavailable"


async def test_security_headers_present(client: AsyncClient):
    response = await client.get("/health")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "no-referrer"
