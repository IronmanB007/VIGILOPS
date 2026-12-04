"""
Backend configuration management using Pydantic Settings and python-dotenv.

Environment variables can be defined in `backend/.env` for local development
or injected directly by the hosting platform in production.
"""

from functools import lru_cache
from typing import Annotated

from dotenv import load_dotenv
from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# Load variables from backend/.env into the process environment if present.
load_dotenv()


class Settings(BaseSettings):
    """Application settings resolved from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application metadata
    app_name: str = "VIGILOPS Backend"
    app_version: str = "0.1.0"
    environment: str = "development"
    debug: bool = False

    # Server binding
    host: str = "0.0.0.0"
    port: int = 8000

    # Reserved API version prefix for future endpoint modules
    api_v1_prefix: str = "/api/v1"

    # Server-side Supabase credentials (never expose SUPABASE_SECRET_KEY to clients)
    supabase_url: str | None = None
    supabase_secret_key: SecretStr | None = None

    # Temporary server-side operator API key for protected domain endpoints
    vigilops_operator_api_key: SecretStr | None = None

    # Server-side Google Gemini API configuration (advisory incident analysis only)
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-4-hydrogen"
    gemini_timeout_seconds: int = Field(default=30, ge=5, le=120)

    # Allowed frontend origins for CORS (comma-separated string or JSON list)
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
    )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        """Accept either a comma-separated string or a list of origin URLs."""
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance so configuration is parsed once."""
    return Settings()


settings = get_settings()
