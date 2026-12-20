from __future__ import annotations
import json
import os
from typing import Dict, List, Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_INSECURE_JWT_KEY = "dev-only-insecure-smart-queue-jwt-key-change-in-production"


class Settings(BaseSettings):
    PROJECT_NAME: str = "The Cost of Waiting - Smart Queuing for Public Hospitals"
    API_VERSION: str = "v1"
    APP_ENV: str = "development"
    ENVIRONMENT: Optional[str] = None  # Backward compatibility
    DEBUG: bool = True

    # Server Binding (Render automatically provides PORT)
    HOST: str = "0.0.0.0"
    PORT: int = int(os.environ.get("PORT", 8000))

    # CORS & Frontend URLs
    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Database Configuration (Supabase PostgreSQL via Psycopg 3)
    DATABASE_URL: str = ""
    DB_USER: str = "postgres"
    DB_PASSWORD: str = ""
    DB_HOST: str = "localhost"
    DB_PORT: int = 5432
    DB_NAME: str = "postgres"
    DB_SSL_MODE: str = "require"

    # Queue Engine & Resilience Configuration (Checkpoints 3 & 4)
    DEFAULT_CONSULTATION_MINUTES: int = 10
    MIN_HISTORICAL_SAMPLES_FOR_AVG: int = 3
    DEFAULT_GRACE_PERIOD_MINUTES: int = 5
    APPROACHING_THRESHOLD_POSITIONS: int = 2

    # Notification, Mock & Real Meta WhatsApp Cloud API Configuration
    NOTIFICATION_PROVIDER: str = "MOCK_WHATSAPP"  # MOCK_WHATSAPP | META_WHATSAPP
    MOCK_WHATSAPP_FAILURE_RATE: float = 0.0
    MAX_NOTIFICATION_RETRIES: int = 3
    NOTIFICATION_RETRY_BASE_SECONDS: int = 30
    NOTIFICATION_WORKER_ENABLED: bool = True
    NOTIFICATION_OUTBOX_POLL_SECONDS: float = 5.0
    NOTIFICATION_SYNC_IN_REQUEST: bool = False  # If False in META_WHATSAPP, enqueues QUEUED for background worker

    # Meta WhatsApp Business Cloud API Settings (Latest verified Graph API version: v27.0)
    META_WA_API_VERSION: str = "v27.0"
    META_WA_ACCESS_TOKEN: str = ""
    META_WA_PHONE_NUMBER_ID: str = ""
    META_WA_BUSINESS_ACCOUNT_ID: str = ""
    META_WA_APP_SECRET: str = ""
    META_WA_VERIFY_TOKEN: str = ""
    META_WA_USE_TEMPLATES: bool = True
    META_WA_TEST_TEMPLATE_OVERRIDE: str = ""
    META_WA_TEST_TEMPLATE_LANGUAGE: str = "en_US"
    META_WA_TEMPLATE_MAP_JSON: str = ""
    META_WA_TEMPLATE_LANG_MAP_JSON: str = ""
    META_WA_TIMEOUT_SECONDS: float = 8.0

    # Authentication & RBAC Configuration (Checkpoint 5)
    JWT_SECRET_KEY: str = DEFAULT_INSECURE_JWT_KEY
    JWT_EXPIRE_MINUTES: int = 480
    LOGIN_RATE_LIMIT_MAX_ATTEMPTS: int = 10
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: int = 60

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore"
    )

    @property
    def current_env(self) -> str:
        """Return canonical environment name."""
        return (self.ENVIRONMENT or self.APP_ENV or "development").lower()

    @property
    def is_production(self) -> bool:
        return self.current_env == "production"

    def get_jwt_secret(self) -> str:
        """
        Returns JWT signing key. In production, rejects default insecure fallback
        to enforce explicit environment secret configuration.
        """
        secret = (self.JWT_SECRET_KEY or "").strip()
        if self.is_production and (not secret or secret == DEFAULT_INSECURE_JWT_KEY):
            raise RuntimeError(
                "JWT_SECRET_KEY must be set to a strong secret in production environment."
            )
        return secret or DEFAULT_INSECURE_JWT_KEY

    def get_cors_origins(self) -> List[str]:
        """
        Parses comma-separated CORS origins and adds FRONTEND_URL.
        In production, wildcards are disallowed to ensure strict security.
        """
        origins_set = set()

        if isinstance(self.CORS_ORIGINS, str) and self.CORS_ORIGINS.strip():
            for origin in self.CORS_ORIGINS.split(","):
                cleaned = origin.strip()
                if cleaned:
                    origins_set.add(cleaned)

        if self.FRONTEND_URL and self.FRONTEND_URL.strip():
            origins_set.add(self.FRONTEND_URL.strip())

        if self.is_production and "*" in origins_set:
            origins_set.remove("*")

        return list(origins_set) if origins_set else ["http://localhost:5173", "http://127.0.0.1:5173"]

    def get_database_url(self) -> str:
        """
        Return the SQLAlchemy-compatible database URL with psycopg driver.
        Supports Supabase direct connection or Supabase Session/Transaction Pooler.
        Automatically normalizes 'postgresql://' or 'postgres://' to 'postgresql+psycopg://'.
        """
        url = (self.DATABASE_URL or "").strip()

        if url:
            if url.startswith("postgres://"):
                url = "postgresql+psycopg://" + url[len("postgres://"):]
            elif url.startswith("postgresql://") and not url.startswith("postgresql+"):
                url = "postgresql+psycopg://" + url[len("postgresql://"):]

            if "supabase" in url and "sslmode" not in url:
                separator = "&" if "?" in url else "?"
                url += f"{separator}sslmode=require"

            return url

        if self.DB_PASSWORD:
            base_url = (
                f"postgresql+psycopg://{self.DB_USER}:{self.DB_PASSWORD}"
                f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"
            )
            if self.DB_SSL_MODE:
                base_url += f"?sslmode={self.DB_SSL_MODE}"
            return base_url

        return ""

    @property
    def active_notification_provider(self) -> str:
        raw = (self.NOTIFICATION_PROVIDER or "MOCK_WHATSAPP").strip().upper()
        if raw in ("META", "META_WHATSAPP", "WHATSAPP_CLOUD"):
            return "META_WHATSAPP"
        return "MOCK_WHATSAPP"

    def get_meta_template_map(self) -> Dict[str, str]:
        defaults = {
            "PATIENT_REGISTERED": "cow_patient_registered",
            "TURN_APPROACHING": "cow_turn_approaching",
            "TOKEN_CALLED": "cow_token_called",
            "PATIENT_MARKED_MISSED": "cow_patient_missed",
            "TOKEN_CANCELLED": "cow_token_cancelled",
            "DOCTOR_DELAYED": "cow_doctor_delayed",
            "DOCTOR_UNAVAILABLE": "cow_doctor_unavailable",
            "QUEUE_PAUSED": "cow_queue_paused",
            "QUEUE_RESUMED": "cow_queue_resumed",
            "CONSULTATION_COMPLETED": "cow_consultation_completed",
        }
        raw = (self.META_WA_TEMPLATE_MAP_JSON or "").strip()
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    defaults.update({str(k): str(v) for k, v in parsed.items() if v})
            except Exception:
                pass
        return defaults

    def get_meta_language_map(self) -> Dict[str, str]:
        defaults = {"en": "en", "hi": "hi", "mr": "mr"}
        raw = (self.META_WA_TEMPLATE_LANG_MAP_JSON or "").strip()
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    defaults.update({str(k): str(v) for k, v in parsed.items() if v})
            except Exception:
                pass
        return defaults


settings = Settings()
