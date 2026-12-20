from __future__ import annotations
import uuid
from datetime import date
from typing import Optional
from pydantic import BaseModel, ConfigDict
from app.utils.timezone import UTCDatetime, OptionalUTCDatetime


class TokenEventResponse(BaseModel):
    id: uuid.UUID
    token_id: uuid.UUID
    previous_status: Optional[str] = None
    new_status: str
    event_type: str
    event_description: Optional[str] = None
    reason: Optional[str] = None
    created_at: UTCDatetime
    created_by: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class RegistrationResponse(BaseModel):
    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    token_date: date
    status: str
    priority_level: int = 0
    registration_source: str
    registration_time: UTCDatetime

    clinic_id: uuid.UUID
    clinic_name: str
    clinic_timezone: str = "Asia/Kolkata"

    department_id: uuid.UUID
    department_name: str
    department_code: str

    doctor_id: uuid.UUID
    doctor_name: str

    patient_id: uuid.UUID
    patient_name: str
    patient_phone_masked: str
    preferred_language: str
    whatsapp_opt_in: bool = False
    whatsapp_consent_updated_at: OptionalUTCDatetime = None

    duplicate_warning: bool = False
    message: str = "Patient registered successfully and queue token issued."

    model_config = ConfigDict(from_attributes=True)


class TokenDetailResponse(BaseModel):
    id: uuid.UUID
    token_number: str
    sequence_number: int
    token_date: date
    status: str
    priority_level: int = 0
    registration_source: str
    registration_time: UTCDatetime

    clinic_name: str
    clinic_timezone: str = "Asia/Kolkata"
    department_name: str
    department_code: str
    doctor_name: str

    # Masked for patient privacy
    patient_name: str
    patient_phone_masked: str
    whatsapp_opt_in: bool = False
    whatsapp_consent_updated_at: OptionalUTCDatetime = None

    called_at: OptionalUTCDatetime = None
    consultation_started_at: OptionalUTCDatetime = None
    completed_at: OptionalUTCDatetime = None
    missed_at: OptionalUTCDatetime = None
    cancelled_at: OptionalUTCDatetime = None
    reentered_at: OptionalUTCDatetime = None

    model_config = ConfigDict(from_attributes=True)


class RegistrationListItem(BaseModel):
    token_id: uuid.UUID
    token_number: str
    sequence_number: int
    token_date: date
    status: str
    priority_level: int = 0
    registration_source: str
    registration_time: UTCDatetime
    clinic_name: str
    department_name: str
    doctor_name: str
    patient_name: str
    patient_phone_masked: str

    model_config = ConfigDict(from_attributes=True)


class RegistrationListResponse(BaseModel):
    items: list[RegistrationListItem]
    total: int
    page: int
    page_size: int
