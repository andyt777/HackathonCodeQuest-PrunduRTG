"""Application settings, loaded from environment variables (see .env.example)."""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    app_name: str = "RETEAUA API"
    environment: str = Field(default="development", pattern="^(development|demo|production|test)$")

    # Database – the full async URL is built in docker-compose from POSTGRES_* values.
    database_url: str = "postgresql+asyncpg://reteaua:reteaua@localhost:5432/reteaua"

    # Comma-separated list of allowed origins. The mobile app does not need CORS;
    # this only matters for tooling (Swagger UI, Expo web preview).
    cors_origins: str = "http://localhost:8081"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_demo(self) -> bool:
        return self.environment == "demo"


@lru_cache
def get_settings() -> Settings:
    return Settings()
