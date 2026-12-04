"""Shared test fixtures.

Tests run against a dedicated database `<db>_test`, dropped and recreated (with the real
Alembic migrations) at the start of every run. The app connects with the same restricted
role as in production, so permission rules (e.g. append-only audit) are exercised for real.
"""

import asyncio
import os
import subprocess
from collections.abc import AsyncIterator
from pathlib import Path

# --- Point the app at the test database BEFORE any app module is imported -----------------
# Original URLs are remembered so a second import of this module cannot re-suffix them.
_APP_URL = os.environ.setdefault("RETEAUA_ORIG_DATABASE_URL", os.environ["DATABASE_URL"])
_OWNER_URL = os.environ.setdefault("RETEAUA_ORIG_MIGRATION_DATABASE_URL", os.environ["MIGRATION_DATABASE_URL"])
_BASE_DB = _OWNER_URL.rsplit("/", 1)[1]
TEST_DB = f"{_BASE_DB}_test"


def _with_db(url: str, db: str) -> str:
    return f"{url.rsplit('/', 1)[0]}/{db}"


os.environ["DATABASE_URL"] = _with_db(_APP_URL, TEST_DB)
os.environ["MIGRATION_DATABASE_URL"] = _with_db(_OWNER_URL, TEST_DB)
os.environ["ENVIRONMENT"] = "test"
os.environ["RATE_LIMIT_ENABLED"] = "false"
# Meetings: a throwaway storage key, no live Gemini (tests inject a fake AI client).
if not os.environ.get("SCRIB_STORAGE_KEY"):
    import base64 as _b64
    import secrets as _secrets

    os.environ["SCRIB_STORAGE_KEY"] = _b64.b64encode(_secrets.token_bytes(32)).decode()
os.environ["GEMINI_API_KEY"] = ""
OWNER_TEST_URL = os.environ["MIGRATION_DATABASE_URL"]

import asyncpg  # noqa: E402
import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine  # noqa: E402

from app.core.db import engine  # noqa: E402
from app.main import app  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parents[1]


async def _recreate_test_database() -> None:
    plain = _with_db(_OWNER_URL, "postgres").replace("+asyncpg", "")
    conn = await asyncpg.connect(plain)
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{TEST_DB}" WITH (FORCE)')
        await conn.execute(f'CREATE DATABASE "{TEST_DB}"')
    finally:
        await conn.close()


@pytest.fixture(scope="session", autouse=True)
def _test_database() -> None:
    asyncio.run(_recreate_test_database())
    subprocess.run(["alembic", "upgrade", "head"], cwd=BACKEND_DIR, check=True, env=os.environ.copy())


@pytest.fixture(autouse=True)
async def _dispose_engine_after_test():
    """pytest-asyncio gives each test its own event loop; pooled asyncpg connections are
    bound to the loop that opened them, so the pool is reset after every test."""
    yield
    await engine.dispose()


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
async def owner_engine() -> AsyncIterator[AsyncEngine]:
    """Connection as the schema owner – used only to simulate an attacker with DB access."""
    eng = create_async_engine(OWNER_TEST_URL)
    yield eng
    await eng.dispose()
