from datetime import datetime, timezone
from typing import Tuple
from app.config import settings
from app.database import check_database_connection, get_engine
from app.schemas.health import (
    AdminSystemDiagnosticsResponse,
    DatabaseHealth,
    HealthResponse,
    ReadinessResponse,
)


class HealthService:
    @staticmethod
    def get_system_health() -> HealthResponse:
        """
        Public liveness probe (N13): returns safe availability status only,
        without exposing environment names, database drivers, or config keys.
        """
        db_check = check_database_connection()
        db_status = "connected" if db_check["connected"] else "disconnected"

        return HealthResponse(
            application=settings.PROJECT_NAME,
            api="online",
            database=DatabaseHealth(
                status=db_status,
                message=db_check["message"],
            ),
            timestamp=datetime.now(timezone.utc).isoformat(),
        )

    @staticmethod
    def get_readiness_status() -> Tuple[bool, ReadinessResponse]:
        """
        Public readiness probe (N13): verifies store availability cleanly for orchestrators.
        """
        db_check = check_database_connection()
        is_ready = bool(db_check["connected"])
        db_status = "connected" if is_ready else "disconnected"

        response_payload = ReadinessResponse(
            status="ready" if is_ready else "not_ready",
            database=DatabaseHealth(
                status=db_status,
                message=db_check["message"],
            ),
            timestamp=datetime.now(timezone.utc).isoformat(),
        )
        return is_ready, response_payload

    @staticmethod
    def get_admin_diagnostics() -> AdminSystemDiagnosticsResponse:
        """Administrator-only diagnostic probe (no credentials or URLs exposed)."""
        db_check = check_database_connection()
        engine = get_engine()
        dialect = engine.dialect.name if engine is not None else "unconfigured"
        return AdminSystemDiagnosticsResponse(
            application=settings.PROJECT_NAME,
            api_version=settings.API_VERSION,
            environment=settings.current_env,
            api_status="online",
            database_status="connected" if db_check["connected"] else "disconnected",
            database_dialect=dialect,
            database_message=db_check["message"],
            checked_at=datetime.now(timezone.utc).isoformat(),
        )
