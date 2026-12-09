from __future__ import annotations
import uuid
from datetime import date
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field
from app.utils.timezone import UTCDatetime, OptionalUTCDatetime


class QueuePositionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    status: str
    queue_position: Optional[int] = Field(
        default=None,
        description="Numeric position in the waiting line (1 for next, 2 for second, etc.). None if in consultation, completed, or cancelled.",
    )
    position_display: str = Field(
        description="User-friendly display string: '1', '2', 'In consultation', 'Called', 'Ready', or 'Not in queue'."
    )
    patients_ahead: int = Field(
        description="Total active patients ahead in line who will be seen before this patient."
    )
    department_name: str
    department_code: str
    doctor_name: str
    is_in_consultation: bool = False


class WaitingTimeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    status: str
    queue_position: Optional[int] = None
    patients_ahead: int
    estimated_waiting_minutes: int = Field(
        description="Estimated waiting time in minutes (never negative). 0 if called, ready, or in consultation."
    )
    calculation_basis: str = Field(
        description="'HISTORICAL_AVERAGE' if calculated from completed visits, or 'DEFAULT_DURATION' if using fallback setting."
    )
    consultation_duration_assumed_mins: int
    doctor_name: str
    is_consultation_in_progress: bool
    message: str


class TokenActionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    status: str
    previous_status: Optional[str] = None
    called_at: OptionalUTCDatetime = None
    consultation_started_at: OptionalUTCDatetime = None
    completed_at: OptionalUTCDatetime = None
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
    queue_position: Optional[int] = None
    patients_ahead: int
    registration_time: UTCDatetime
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
    total_registered: int
    waiting_count: int
    called_count: int
    ready_count: int
    in_consultation_count: int
    completed_count: int
    cancelled_count: int
    current_consultation: Optional[QueuePatientItem] = None
    current_called: Optional[QueuePatientItem] = None
    current_ready: Optional[QueuePatientItem] = None
    waiting_patients: List[QueuePatientItem]
    last_updated_at: UTCDatetime
