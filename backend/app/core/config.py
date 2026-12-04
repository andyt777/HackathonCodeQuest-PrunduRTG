"""Application settings, loaded from environment variables (see .env.example)."""

from functools import lru_cache

from pydantic import Field, SecretStr, field_validator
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
    # Optional at the settings level so the migration container does not need it;
    # the API refuses to start without it (see require_jwt_secret / app.main).
    jwt_secret: SecretStr | None = Field(default=None, min_length=32)
    jwt_issuer: str = "reteaua"
    access_token_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_days: int = Field(default=7, ge=1, le=30)
    rate_limit_auth: str = "5/minute"
    rate_limit_enabled: bool = True

    @field_validator("jwt_secret")
    @classmethod
    def reject_placeholder_secret(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return value
        raw = value.get_secret_value()
        if "change_me" in raw.lower() or len(set(raw)) < 10:
            raise ValueError("JWT_SECRET is a placeholder or has too little entropy; generate a random one")
        return value

    def require_jwt_secret(self) -> str:
        if self.jwt_secret is None:
            raise RuntimeError("JWT_SECRET is not set")
        return self.jwt_secret.get_secret_value()

    @property
    def docs_enabled(self) -> bool:
        return self.environment != "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_demo(self) -> bool:
        return self.environment == "demo"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
