"""Central application configuration loaded from environment variables.

All thresholds that influence the Quality Gate are defined here so they can be
overridden by the deployment environment and (for quality thresholds) at
runtime by an administrator through ``/api/v1/config/quality``.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import ValidationInfo, field_validator
from sqlalchemy.engine import URL
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings. Environment variables always take precedence."""

    model_config = SettingsConfigDict(
        env_file=".env",
        hide_input_in_errors=True,
        env_file_encoding="utf-8",
        env_ignore_empty=True,
        extra="ignore",
        case_sensitive=False,
    )

    # ------------------------------------------------------------------
    # Database
    # ------------------------------------------------------------------
    POSTGRES_USER: str = "eye_tracker"
    POSTGRES_PASSWORD: str | None = None
    POSTGRES_DB: str = "eye_tracker"
    POSTGRES_HOST: str = "postgres"
    POSTGRES_PORT: int = 5432
    # When unset, the URL is assembled from the POSTGRES_* variables above.
    DATABASE_URL: str | None = None

    # ------------------------------------------------------------------
    # Security
    # ------------------------------------------------------------------
    JWT_SECRET: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # ------------------------------------------------------------------
    # Application
    # ------------------------------------------------------------------
    APP_VERSION: str = "1.0.0"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000"
    ARTIFACTS_DIR: str = "artifacts"

    # Seed credentials (used only when the database has no admin user).
    ADMIN_EMAIL: str = "admin@example.com"
    ADMIN_PASSWORD: str | None = None
    ADMIN_NAME: str = "System Administrator"
    DEFAULT_CLINIC_NAME: str = "Default Clinic"
    DEFAULT_CLINIC_CODE: str = "DEFAULT"

    # ------------------------------------------------------------------
    # Quality Gate defaults (all overridable at runtime by an admin)
    # ------------------------------------------------------------------
    MIN_VALID_GAZE_RATIO: float = 0.70
    MAX_TRACKING_GAP_SEC: float = 0.75
    BRIGHTNESS_MIN: float = 25.0
    BRIGHTNESS_MAX: float = 235.0
    MAX_CALIBRATION_ERROR_PX: float = 180.0

    # ------------------------------------------------------------------
    # Acquisition protocol
    # ------------------------------------------------------------------
    STIMULUS_TARGET: int = 9
    STIMULUS_DURATION_SEC: float = 10.0

    @field_validator("JWT_SECRET", "ADMIN_PASSWORD", "POSTGRES_PASSWORD")
    @classmethod
    def _validate_credentials(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None:
            return value
        minimum_length = 32 if info.field_name == "JWT_SECRET" else 12
        if len(value.strip()) < minimum_length or value in {
            "change_this_to_a_long_random_secret",
            "local-dev-secret-change-me",
        }:
            raise ValueError(f"{info.field_name} must be a non-default secret of at least {minimum_length} characters")
        return value

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def _normalise_origins(cls, value: object) -> str:
        """Accept either a comma-separated string or a JSON-like list."""
        if isinstance(value, (list, tuple, set)):
            return ",".join(str(item).strip() for item in value if str(item).strip())
        if isinstance(value, str):
            return ",".join(part.strip() for part in value.split(",") if part.strip())
        return value

    @property
    def cors_origins_list(self) -> list[str]:
        """Return CORS origins as a concrete list for Starlette."""
        return [part.strip() for part in self.CORS_ORIGINS.split(",") if part.strip()]

    @property
    def sql_database_url(self) -> str:
        """Effective SQLAlchemy URL (explicit DATABASE_URL wins)."""
        if self.DATABASE_URL:
            return self.DATABASE_URL
        if not self.POSTGRES_PASSWORD:
            raise ValueError("Set POSTGRES_PASSWORD or DATABASE_URL")
        return URL.create(
            "postgresql+psycopg",
            username=self.POSTGRES_USER,
            password=self.POSTGRES_PASSWORD,
            host=self.POSTGRES_HOST,
            port=self.POSTGRES_PORT,
            database=self.POSTGRES_DB,
        ).render_as_string(hide_password=False)

    @property
    def artifacts_path(self) -> Path:
        """Absolute path to persisted model artifacts."""
        path = Path(self.ARTIFACTS_DIR)
        if not path.is_absolute():
            path = Path(__file__).resolve().parent.parent / path
        return path


@lru_cache
def get_settings() -> Settings:
    """Cached settings accessor (env is read once per process)."""
    return Settings()


settings = get_settings()
