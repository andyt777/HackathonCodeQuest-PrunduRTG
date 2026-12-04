"""Application settings, loaded from environment variables (see .env.example)."""

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    app_name: str = "RETEAUA API"
    environment: str = Field(default="development", pattern="^(development|demo|production|test)$")

    # Runtime connection: the restricted application role (no UPDATE/DELETE on audit_events).
    database_url: str = "postgresql+asyncpg://reteaua_app:reteaua_app@localhost:5432/reteaua"
    # Migrations run as the schema owner. Falls back to database_url when unset.
    migration_database_url: str | None = None

    # Comma-separated list of allowed origins. The mobile app does not need CORS;
    # this only matters for tooling (Swagger UI, Expo web preview).
    cors_origins: str = "http://localhost:8081"

    # --- Auth -------------------------------------------------------------
    jwt_secret: SecretStr = Field(min_length=32)
    jwt_issuer: str = "reteaua"
    access_token_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_days: int = Field(default=7, ge=1, le=30)
    rate_limit_auth: str = "5/minute"
    rate_limit_enabled: bool = True

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_demo(self) -> bool:
        return self.environment == "demo"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
