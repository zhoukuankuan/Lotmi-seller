from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="LOTMI_",
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Lotmi 经营与利润控制台"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'lotmi.db').as_posix()}"
    auth_enabled: bool = True
    secret_key: str = "lotmi-dev-secret-change-in-production-32bytes"
    session_cookie_name: str = "lotmi_session"
    session_ttl_hours: int = 168
    scheduler_enabled: bool = False
    seller_api_base_url: str = "https://api-seller.ozon.ru"
    perf_api_base_url: str = "https://api-performance.ozon.ru"
    default_timezone: str = "Europe/Moscow"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    frontend_dist_dir: str = str(PROJECT_ROOT / "frontend" / "dist")
    api_key_expiry_warn_days: int = 14


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
