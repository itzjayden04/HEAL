from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql://heal:heal@localhost:5432/heal"
    deepseek_api_key: str | None = None
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-flash"  # quick answers, thinking off
    # Hard requests (T3: acts on a patient or a machine, or nothing else fits) go to the stronger model, thinking on.
    deepseek_reasoning_model: str = "deepseek-v4-pro"
    deepseek_reasoning_effort: str = "high"  # low / high / max
    cors_origins: str = "http://localhost:3000"
    # Encrypts the copy of each password an administrator may read. Set it on Railway; without it a key is
    # derived from DATABASE_URL so existing deploys keep working.
    secret_key: str | None = None

    @property
    def sqlalchemy_url(self) -> str:
        # Railway (and most hosts) hand out postgres:// or postgresql:// URLs.
        # SQLAlchemy needs the driver named explicitly for psycopg 3.
        url = self.database_url
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
