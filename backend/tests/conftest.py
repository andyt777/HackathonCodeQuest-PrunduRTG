"""Shared test fixtures."""

import pytest

from app.core.db import engine


@pytest.fixture(autouse=True)
async def _dispose_engine_after_test():
    """pytest-asyncio gives each test its own event loop; pooled asyncpg connections
    are bound to the loop that opened them, so the pool is reset after every test."""
    yield
    await engine.dispose()
