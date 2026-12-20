from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuration from environment / backend/.env. Secrets never leave the server."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./flakehunter.db"
    github_app_id: str = ""
    github_app_private_key_path: str = ""
    github_installation_id: str = ""
    sonar_host_url: str = ""
    sonar_token: str = ""
    model_api_key: str = ""
    model_name: str = "claude-sonnet-5-5"
    cors_origins: str = "http://localhost:5173"

    @property
    def github_configured(self) -> bool:
        return bool(self.github_app_id and self.github_app_private_key_path and self.github_installation_id)

    @property
    def sonar_configured(self) -> bool:
        return bool(self.sonar_host_url and self.sonar_token)

    @property
    def model_configured(self) -> bool:
        return bool(self.model_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
