from __future__ import annotations
import uuid
from datetime import date, datetime
from typing import Literal, Optional, List
from pydantic import BaseModel, ConfigDict, Field
from app.utils.timezone import UTCDatetime, OptionalUTCDatetime


# ---------------------------------------------------------------------------
# Checkpoint 4: Queue Resilience Action Schemas
# ---------------------------------------------------------------------------

class MissTokenRequest(BaseModel):
    reason: Optional[str] = Field(
        default=None,
        max_length=300,
        description="Optional reason; mandatory if overriding before 5-min grace expires.",
    )
    force_override: bool = Field(
        default=False,
        description="Explicit staff override to mark MISSED before grace period expires.",
    )


class ReenterTokenRequest(BaseModel):
    reason: Optional[str] = Field(default="Late patient arrival re-entry", max_length=300)


class CancelTokenRequest(BaseModel):
    reason: str = Field(
        default="Patient requested cancellation",
        min_length=3,
        max_length=300,
    )


class EmergencyPriorityRequest(BaseModel):
    reason: str = Field(
        ...,
        min_length=3,
        max_length=300,
        description="Staff-recorded clinical/operational urgency reason (no auto-diagnosis).",
    )


class RemovePriorityRequest(BaseModel):
    reason: Optional[str] = Field(default="Urgency resolved", max_length=300)


class QueuePauseRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)


class DoctorAvailabilityUpdateRequest(BaseModel):
    availability_status: Literal["AVAILABLE", "DELAYED", "UNAVAILABLE", "ON_BREAK"]
    estimated_delay_minutes: Optional[int] = Field(default=None, ge=0, le=480)
    expected_return_at: Optional[datetime] = None
    reason: Optional[str] = Field(default=None, max_length=300)


class DoctorAvailabilityHistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    doctor_id: uuid.UUID
    previous_status: Optional[str] = None
    new_status: str
    estimated_delay_minutes: Optional[int] = None
    reason: Optional[str] = None
    expected_return_at: OptionalUTCDatetime = None
    changed_by_user_id: Optional[uuid.UUID] = None
    created_at: UTCDatetime


class OperationalSettingsResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[uuid.UUID] = None
    clinic_id: Optional[uuid.UUID] = None
    department_id: Optional[uuid.UUID] = None
    grace_period_minutes: int = 5
    approaching_threshold: int = 2
    default_consultation_minutes: int = 10
    simulate_whatsapp_failure: bool = False
    updated_at: OptionalUTCDatetime = None


class OperationalSettingsUpdateRequest(BaseModel):
    clinic_id: Optional[uuid.UUID] = None
    department_id: Optional[uuid.UUID] = None
    grace_period_minutes: Optional[int] = Field(default=None, ge=1, le=60)
    approaching_threshold: Optional[int] = Field(default=None, ge=1, le=15)
    default_consultation_minutes: Optional[int] = Field(default=None, ge=1, le=120)
    simulate_whatsapp_failure: Optional[bool] = None


# ---------------------------------------------------------------------------
# Checkpoint 4 & 6: Notification Simulation Schemas
# ---------------------------------------------------------------------------

class NotificationAttemptItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    attempt_number: int
    provider: str
    status: str
    external_message_id: Optional[str] = None
    provider_error_code: Optional[str] = None
    error_message: Optional[str] = None
    attempted_at: UTCDatetime


class NotificationLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    token_id: uuid.UUID
    token_number: Optional[str] = None
    patient_name: Optional[str] = None
    department_name: Optional[str] = None
    channel: str
    provider: str
    message_type: str
    template_name: Optional[str] = None
    language: str
    recipient_masked: Optional[str] = None
    message_content: Optional[str] = None
    delivery_status: str
    consent_captured: bool = False
    external_message_id: Optional[str] = None
    provider_error_code: Optional[str] = None
    error_message: Optional[str] = None
    retry_count: int
    max_retries: int
    next_retry_at: OptionalUTCDatetime = None
    sent_at: OptionalUTCDatetime = None
    delivered_at: OptionalUTCDatetime = None
    read_at: OptionalUTCDatetime = None
    failed_at: OptionalUTCDatetime = None
    updated_at: OptionalUTCDatetime = None
    created_at: UTCDatetime
    attempts: List[NotificationAttemptItem] = Field(default_factory=list)


class TokenNotificationFeedResponse(BaseModel):
    token_id: uuid.UUID
    token_number: str
    whatsapp_opt_in: bool = False
    whatsapp_consent_updated_at: OptionalUTCDatetime = None
    provider: str = "MOCK_WHATSAPP"
    is_simulation: bool = True
    simulation_banner: str = "WhatsApp Simulation — No real message sent."
    notifications: List[NotificationLogItem] = Field(default_factory=list)


class NotificationRetryRequest(BaseModel):
    clear_simulation_failure: bool = False


class NotificationOutboxProcessResponse(BaseModel):
    processed_count: int
    sent_count: int = 0
    failed_count: int = 0
    skipped_count: int = 0


# ---------------------------------------------------------------------------
# Checkpoint 5: Authentication, Staff Users & Audit Log Schemas
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=80)
    password: str = Field(..., min_length=4, max_length=128)


class StaffUserProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    full_name: str
    role: str
    clinic_id: Optional[uuid.UUID] = None
    department_id: Optional[uuid.UUID] = None
    is_active: bool
    last_login_at: OptionalUTCDatetime = None
    created_at: UTCDatetime


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_minutes: int
    user: StaffUserProfile


class StaffCreateRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=80)
    full_name: str = Field(..., min_length=2, max_length=150)
    role: Literal["RECEPTIONIST", "NURSE", "ADMIN"]
    password: str = Field(..., min_length=8, max_length=128)
    clinic_id: Optional[uuid.UUID] = None
    department_id: Optional[uuid.UUID] = None


class StaffStatusUpdateRequest(BaseModel):
    is_active: Optional[bool] = None
    role: Optional[Literal["RECEPTIONIST", "NURSE", "ADMIN"]] = None


class AuditLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_user_id: Optional[uuid.UUID] = None
    actor_username: Optional[str] = None
    actor_role: Optional[str] = None
    action: str
    entity_type: str
    entity_id: Optional[str] = None
    reason: Optional[str] = None
    details_json: Optional[str] = None
    created_at: UTCDatetime


class AuditLogListResponse(BaseModel):
    items: List[AuditLogItem]
    total: int
    page: int
    page_size: int
