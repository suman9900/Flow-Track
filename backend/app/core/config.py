from functools import lru_cache
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    APP_NAME: str = "Google Flow Credit Tracker"
    PUBLIC_API_URL: str = "http://localhost:8000"

    DATABASE_URL: str = "sqlite:///./flow_tracker.db"

    SECRET_KEY: str = "dev-insecure-secret-change-in-production-64-chars-minimum-123456"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 720
    ADMIN_BOOTSTRAP_EMAIL: str = "admin@example.com"
    ADMIN_BOOTSTRAP_NAME: str = "Team Admin"
    ADMIN_BOOTSTRAP_PASSWORD: str = "ChangeMeNow123!"

    ALLOWED_FLOW_ORIGINS: str = "https://flow.google.com,https://labs.google"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000"
    PAIRING_CODE_EXPIRE_MINUTES: int = 60

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def allowed_flow_origin_list(self) -> List[str]:
        return [o.strip() for o in self.ALLOWED_FLOW_ORIGINS.split(",") if o.strip()]

    @field_validator("PAIRING_CODE_EXPIRE_MINUTES")
    @classmethod
    def check_pairing_expiry(cls, v: int) -> int:
        if v < 1 or v > 10080:
            raise ValueError("PAIRING_CODE_EXPIRE_MINUTES must be between 1 and 10080")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
