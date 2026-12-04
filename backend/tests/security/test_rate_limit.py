"""Brute-force protection: 5 login attempts per minute per IP (spec §10)."""

from httpx import AsyncClient

from app.core.rate_limit import limiter

WRONG_KEY = "d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3c="


async def test_sixth_login_attempt_in_a_minute_is_429(client: AsyncClient):
    limiter.enabled = True
    limiter.reset()
    try:
        body = {"email": "brute@test.ro", "auth_key": WRONG_KEY, "device": {"name": "x", "model": "y"}}
        codes = [(await client.post("/auth/login", json=body)).status_code for _ in range(6)]
        assert codes[:5] == [401] * 5
        assert codes[5] == 429
        last = await client.post("/auth/login", json=body)
        assert last.json()["error"]["code"] == "rate_limited"
        assert last.headers["Retry-After"] == "60"
    finally:
        limiter.reset()
        limiter.enabled = False
