from __future__ import annotations
from typing import Optional
from pydantic import BaseModel, Field


class DatabaseHealth(BaseModel):
    status: str = Field(..., description="Status of the service data store ('connected' or 'disconnected')")
    message: str = Field(..., description="Safe non-technical availability summary")


class HealthResponse(BaseModel):
    """Sanitized public liveness probe response model (GET /api/health)"""
    application: str = Field(..., description="Application name")
    api: str = Field(..., description="API operational status ('online')")
    database: DatabaseHealth = Field(..., description="Sanitized availability summary")
    timestamp: str = Field(..., description="Current ISO-8601 UTC timestamp")


class ReadinessResponse(BaseModel):
    """Sanitized public readiness probe response model (GET /api/ready)"""
    status: str = Field(..., description="System readiness ('ready' or 'not_ready')")
    database: DatabaseHealth = Field(..., description="Sanitized availability summary")
    timestamp: str = Field(..., description="Current ISO-8601 UTC timestamp")


class AdminSystemDiagnosticsResponse(BaseModel):
    """Administrator-only technical diagnostics (GET /api/admin/system-status)."""
    application: str
    api_version: str
    environment: str
    api_status: str
    database_status: str
    database_dialect: str
    database_message: str
    checked_at: str
