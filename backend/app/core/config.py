from functools import lru_cache
from typing import List

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_WEAK_SECRET_MARKERS = ("change_me", "dev-insecure", "changeme", "secret_key")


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

    # There is NO default admin account. The first admin creates their own credentials on the
    # sign-in page ("Create admin account"). These optional variables exist only for unattended
    # installs (e.g. Docker) where the first admin must be created without opening the page.
    ADMIN_BOOTSTRAP_EMAIL: str = ""
    ADMIN_BOOTSTRAP_NAME: str = "Team Admin"
    ADMIN_BOOTSTRAP_PASSWORD: str = ""
    # When set, the first-run "Create admin account" form also requires this token. Use it when the
    # server is reachable from the internet before the first admin exists.
    ADMIN_SETUP_TOKEN: str = ""

    MAX_LOGIN_ATTEMPTS: int = 5
    LOGIN_LOCKOUT_MINUTES: int = 15
    # "Stay signed in" sessions last this long; normal sessions use ACCESS_TOKEN_EXPIRE_MINUTES.
    REMEMBER_ME_DAYS: int = 30
    INVITE_EXPIRE_HOURS: int = 48
    RESET_CODE_EXPIRE_MINUTES: int = 30

    ALLOWED_FLOW_ORIGINS: str = "https://flow.google.com,https://labs.google"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000"
    PAIRING_CODE_EXPIRE_MINUTES: int = 60

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.strip().lower() in {"production", "prod"}

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def allowed_flow_origin_list(self) -> List[str]:
        return [o.strip() for o in self.ALLOWED_FLOW_ORIGINS.split(",") if o.strip()]

    @property
    def secret_key_is_weak(self) -> bool:
        key = self.SECRET_KEY.strip().lower()
        return len(key) < 32 or any(marker in key for marker in _WEAK_SECRET_MARKERS)

    @field_validator("SECRET_KEY", mode="before")
    @classmethod
    def blank_secret_uses_dev_default(cls, v: object) -> object:
        # An empty value (as in infra/env.example) falls back to the development key, which production rejects.
        if v is None or (isinstance(v, str) and not v.strip()):
            return "dev-insecure-secret-change-in-production-64-chars-minimum-123456"
        return v

    @field_validator("PAIRING_CODE_EXPIRE_MINUTES")
    @classmethod
    def check_pairing_expiry(cls, v: int) -> int:
        if v < 1 or v > 10080:
            raise ValueError("PAIRING_CODE_EXPIRE_MINUTES must be between 1 and 10080")
        return v

    @field_validator("MAX_LOGIN_ATTEMPTS")
    @classmethod
    def check_max_attempts(cls, v: int) -> int:
        if v < 3 or v > 50:
            raise ValueError("MAX_LOGIN_ATTEMPTS must be between 3 and 50")
        return v

    @model_validator(mode="after")
    def reject_weak_secret_in_production(self) -> "Settings":
        if self.is_production and self.secret_key_is_weak:
            raise ValueError(
                "SECRET_KEY is missing, too short or still a placeholder. Set a random value of at least "
                "32 characters before running with APP_ENV=production "
                "(for example: python -c \"import secrets; print(secrets.token_urlsafe(64))\")."
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
