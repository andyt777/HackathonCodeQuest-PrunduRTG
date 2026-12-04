"""Rate limiting for sensitive endpoints (login, register) – spec §10.

Keyed by client IP. Behind the cloudflared tunnel every request arrives from the same
address, so the limit is effectively global in the demo; RATE_LIMIT_AUTH can be raised there.
"""

from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import get_settings

_settings = get_settings()

limiter = Limiter(key_func=get_remote_address, enabled=_settings.rate_limit_enabled)
AUTH_LIMIT = _settings.rate_limit_auth
