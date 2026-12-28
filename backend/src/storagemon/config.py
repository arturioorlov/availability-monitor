"""Application settings (spec §3).

Env var names are the upper-case field names (``DATABASE_URL`` -> ``settings.database_url``);
matching is case-insensitive and a ``.env`` file in the working directory is honoured
(real environment variables take precedence over ``.env``).
"""

from __future__ import annotations

from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    database_url: str = "sqlite:///./storagemon.db"
    app_tz: str = "Europe/Oslo"

    http_user_agent: str = "Mozilla/5.0 (compatible; storagemon/1.0)"
    http_min_interval_s: float = 1.5
    http_timeout_s: float = 30.0
    http_max_retries: int = 2

    absence_confirm_hours: float = 48.0

    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    alert_cooldown_min: int = 180
    healthcheck_ping_url: str = ""

    api_basic_user: str = ""
    api_basic_password: str = ""
    # HMAC key for the dashboard session cookie (dashboard spec §5.1). Required in production; empty =
    # random per-process secret (sessions end on restart, a warning is logged).
    session_secret: str = ""
    session_max_age_days: int = 30
    # ``Secure`` flag of the session cookie. None = decide automatically: on whenever auth is
    # configured (``API_BASIC_*``, i.e. production behind https), else from the request transport.
    # Set to false only to log in over plain http from another host (dashboard spec 5.1).
    session_cookie_secure: bool | None = None

    # Built dashboard SPA (frontend/dist); the Docker image copies it here (dashboard spec §5.3).
    web_dist_dir: str = "/app/web"

    store_raw: bool = False
    log_level: str = "INFO"

    @field_validator("session_cookie_secure", mode="before")
    @classmethod
    def _blank_is_unset(cls, value: object) -> object:
        """``SESSION_COOKIE_SECURE=`` in .env means "decide automatically", like the empty strings above."""
        return None if isinstance(value, str) and not value.strip() else value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Process-wide settings; call ``get_settings.cache_clear()`` after changing env in tests."""
    return Settings()
