from __future__ import annotations
import uuid
from datetime import date
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field
from app.utils.timezone import UTCDatetime, OptionalUTCDatetime
from app.schemas.token import TokenDetailResponse
from app.schemas.doctor import DoctorResponse


class QueuePositionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    status: str
    priority_level: int = 0
    queue_position: Optional[int] = Field(
        default=None,
        description="Numeric position in active queue (1 = first ahead). None if already called, ready, in consultation, missed, completed, or cancelled.",
    )
    position_display: str = Field(
        description="User-friendly display string: '1', '2', 'In consultation', 'Called', 'Ready', or 'Not in queue'."
    )
    patients_ahead: int = Field(
        description="Exact number of eligible patients ahead in the queue before this patient (equals queue_position - 1 while waiting)."
    )
    department_name: str
    department_code: str
    doctor_name: str
    is_in_consultation: bool = False
    is_consultation_in_progress: bool = False


class WaitingTimeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    status: str
    priority_level: int = 0
    queue_position: Optional[int] = None
    patients_ahead: int
    estimated_waiting_minutes: Optional[int] = Field(
        default=None,
        description="Estimated waiting time in minutes (never negative). None when doctor is unavailable/on break or queue is paused.",
    )
    estimate_available: bool = Field(
        default=True,
        description="False when estimate is paused/unavailable because doctor is unavailable or queue is paused.",
    )
    availability_note: Optional[str] = None
    calculation_basis: str = Field(
        description="'HISTORICAL_AVERAGE', 'DEFAULT_DURATION', or 'UNAVAILABLE_PAUSED'."
    )
    consultation_duration_assumed_mins: int
    doctor_name: str
    doctor_availability_status: str = "AVAILABLE"
    doctor_delay_minutes_added: int = 0
    is_consultation_in_progress: bool
    message: str


class TokenActionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    status: str
    previous_status: Optional[str] = None
    priority_level: int = 0
    called_at: OptionalUTCDatetime = None
    consultation_started_at: OptionalUTCDatetime = None
    completed_at: OptionalUTCDatetime = None
    missed_at: OptionalUTCDatetime = None
    cancelled_at: OptionalUTCDatetime = None
    reentered_at: OptionalUTCDatetime = None
    consultation_duration_seconds: Optional[int] = None
    consultation_duration_minutes: Optional[float] = None
    clinic_id: uuid.UUID
    department_id: uuid.UUID
    doctor_id: uuid.UUID
    doctor_name: str
    patient_name: str
    patient_phone_masked: str
    message: str


class CallNextResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    has_patient: bool
    called_token: Optional[TokenActionResponse] = None
    message: str
    remaining_waiting_count: int


class QueuePatientItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    status: str
    priority_level: int = 0
    priority_reason: Optional[str] = None
    priority_assigned_at: OptionalUTCDatetime = None
    queue_position: Optional[int] = None
    patients_ahead: int
    registration_time: UTCDatetime
    queue_entered_at: OptionalUTCDatetime = None
    called_at: OptionalUTCDatetime = None
    grace_expires_at: OptionalUTCDatetime = None
    is_grace_expired: bool = False
    grace_remaining_seconds: Optional[int] = None
    grace_overdue_seconds: int = 0
    missed_at: OptionalUTCDatetime = None
    cancelled_at: OptionalUTCDatetime = None
    cancellation_reason: Optional[str] = None
    reentered_at: OptionalUTCDatetime = None
    patient_name: str
    patient_phone_masked: str
    estimated_waiting_minutes: Optional[int] = None


class DepartmentQueueResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    department_id: uuid.UUID
    department_name: str
    department_code: str
    clinic_id: uuid.UUID
    clinic_name: str
    token_date: date
    is_queue_paused: bool = False
    pause_reason: Optional[str] = None
    paused_at: OptionalUTCDatetime = None
    grace_period_minutes: int = 5
    grace_expired_count: int = 0
    is_any_doctor_available: bool = True
    doctors: List[DoctorResponse] = Field(default_factory=list)
    total_registered: int
    waiting_count: int
    called_count: int
    ready_count: int
    in_consultation_count: int
    completed_count: int
    cancelled_count: int
    missed_count: int = 0
    current_consultation: Optional[QueuePatientItem] = None
    current_called: Optional[QueuePatientItem] = None
    current_ready: Optional[QueuePatientItem] = None
    called_patients: List[QueuePatientItem] = Field(default_factory=list)
    ready_patients: List[QueuePatientItem] = Field(default_factory=list)
    missed_patients: List[QueuePatientItem] = Field(default_factory=list)
    cancelled_patients: List[QueuePatientItem] = Field(default_factory=list)
    waiting_patients: List[QueuePatientItem]
    last_updated_at: UTCDatetime


class TokenTrackingSummaryResponse(BaseModel):
    """Unified single-request token tracking payload (avoids slow sequential requests)."""
    model_config = ConfigDict(from_attributes=True)

    token: TokenDetailResponse
    position: QueuePositionResponse
    waiting_time: WaitingTimeResponse
    preferred_language: str = "en"
    is_queue_paused: bool = False
    pause_reason: Optional[str] = None
    doctor_availability_status: str = "AVAILABLE"
    doctor_estimated_delay_minutes: Optional[int] = None
    doctor_availability_reason: Optional[str] = None
    grace_period_minutes: int = 5


class QueuePauseResponse(BaseModel):
    department_id: uuid.UUID
    department_name: str
    is_queue_paused: bool
    pause_reason: Optional[str] = None
    paused_at: OptionalUTCDatetime = None
    message: str
