import sys
from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit
from pydantic import AliasChoices, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppProfile = Literal["auto", "full", "edge"]


def resolve_app_profile(profile: AppProfile = "auto") -> Literal["full", "edge"]:
    if profile != "auto":
        return profile
    if sys.platform == "emscripten" or "pyodide" in sys.modules or "workers" in sys.modules:
        return "edge"
    return "full"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", populate_by_name=True)
    database_url: str = "postgresql+psycopg://cloudpath:cloudpath@localhost:5432/cloudpath"
    migration_database_url: str | None = None
    database_pool_size: int = Field(default=5, ge=1)
    database_max_overflow: int = Field(default=10, ge=0)
    database_pool_timeout_seconds: float = Field(default=10, gt=0)
    background_jobs_enabled: bool = True
    public_writes_enabled: bool = True
    ai_generation_enabled: bool = True
    ai_timeout_seconds: int = 60
    max_request_bytes: int = 2_097_152
    max_certificate_zip_bytes: int = 52_428_800
    max_certificate_expanded_bytes: int = 104_857_600
    max_certificate_onboarding_bytes: int = 83_886_080
    rate_limit: str = "60/minute"
    rate_limit_storage_uri: str | None = None
    gemini_model_id: str = "gemini-flash-latest"
    gemini_avatar_model_id: str = "gemini-2.5-flash-image"
    app_profile: AppProfile = "auto"
    ai_runtime: Literal["auto", "adk", "rest"] = "auto"
    port: int = Field(default=8080, ge=1, le=65535)
    google_api_key: str | None = Field(
        default=None, validation_alias=AliasChoices("GEMINI_API_KEY", "GOOGLE_API_KEY")
    )
    payment_provider: Literal["razorpay"] | None = None
    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None
    razorpay_api_base_url: str = "https://api.razorpay.com/v1"
    payment_supported_currencies: str = "INR"
    payment_supported_methods: str = "upi,debit_card"
    premium_lesson_tokens: int = 30000
    premium_review_tokens: int = 20000
    premium_daily_avatars: int = 2
    storage_provider: Literal["local", "disabled"] = "local"
    web_dist_dir: str | None = None
    storage_local_dir: str = "./var/objects"
    storage_public_base_url: str = "/media"
    public_certificate_base_url: str = ""

    @field_validator("public_certificate_base_url")
    @classmethod
    def validate_public_certificate_origin(cls, value: str):
        value = value.strip().rstrip("/")
        if value:
            parts = urlsplit(value)
            if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
                raise ValueError("PUBLIC_CERTIFICATE_BASE_URL must be an HTTP(S) origin without credentials, query, or fragment")
        return value
    max_logo_bytes: int = 5_242_880
    log_level: str = "INFO"
    pass_percent: int = 70
    final_exam_pass_percent: int = 70
    auth_session_ttl_hours: int = Field(default=720, gt=0, le=8760)
    oauth_frontend_url: str = "http://localhost:5173"
    oauth_callback_base_url: str = "http://localhost:5173"
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_username: str | None = None
    smtp_app_password: SecretStr | None = None
    smtp_from_email: str | None = None
    brevo_api_key: SecretStr | None = None
    brevo_from_email: str | None = None
    google_oauth_client_id: str | None = None
    google_oauth_client_secret: str | None = None
    facebook_oauth_client_id: str | None = None
    facebook_oauth_client_secret: str | None = None
    facebook_graph_version: str = "v25.0"
    apple_oauth_client_id: str | None = None
    apple_team_id: str | None = None
    apple_key_id: str | None = None
    apple_private_key: str | None = None

    @field_validator("oauth_frontend_url", "oauth_callback_base_url")
    @classmethod
    def validate_oauth_origin(cls, value: str):
        value = value.strip().rstrip("/")
        parts = urlsplit(value)
        if (not parts.hostname or parts.username or parts.password or parts.query or parts.fragment
                or parts.path or parts.scheme not in {"http", "https"}
                or (parts.scheme != "https" and parts.hostname not in {"localhost", "127.0.0.1", "::1"})):
            raise ValueError("OAuth URLs must be HTTPS origins (HTTP is allowed for localhost)")
        return value
    admin_email: str | None = None
    admin_password: str | None = None
    admin_display_name: str = "CloGo Administrator"
    cors_allowed_origins: str = Field(
        default="http://localhost:5173,https://clogo.com",
        validation_alias=AliasChoices("CORS_ORIGINS", "CORS_ALLOWED_ORIGINS"),
    )

    @property
    def runtime_profile(self) -> Literal["full", "edge"]:
        return resolve_app_profile(self.app_profile)

    @property
    def cors_origins(self) -> list[str]:
        origins = []
        for value in self.cors_allowed_origins.split(","):
            origin = value.strip().rstrip("/")
            if not origin:
                continue
            parts = urlsplit(origin)
            if (parts.scheme not in {"http", "https"} or not parts.hostname
                    or parts.username is not None or parts.password is not None
                    or parts.path or "?" in origin or "#" in origin
                    or any(char.isspace() for char in origin)):
                raise ValueError("CORS_ORIGINS must contain comma-separated HTTP(S) origins")
            port = parts.port
            host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
            if port is not None and port != {"https": 443, "http": 80}[parts.scheme]:
                host = f"{host}:{port}"
            origins.append(f"{parts.scheme}://{host}")
        return list(dict.fromkeys(origins))

@lru_cache
def get_settings() -> Settings:
    return Settings()

def __getattr__(name):
    if name == "settings":
        return get_settings()
    raise AttributeError(name)
