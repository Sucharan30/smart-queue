from __future__ import annotations
import uuid
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator, ConfigDict
from app.utils.phone import normalize_phone_number
from app.utils.timezone import UTCDatetime

SupportedLanguage = Literal["en", "hi", "mr"]
RegistrationSource = Literal["STAFF", "WEB", "WHATSAPP"]


class PatientRegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=150, description="Full legal name of the patient")
    phone_number: str = Field(..., description="Valid 10-digit Indian mobile number (+91 or 0 prefix allowed)")
    preferred_language: SupportedLanguage = Field("en", description="Language preference: 'en', 'hi', or 'mr'")
    clinic_id: uuid.UUID = Field(..., description="ID of the clinic")
    department_id: uuid.UUID = Field(..., description="ID of the department (e.g. General Medicine)")
    doctor_id: uuid.UUID = Field(..., description="ID of the attending doctor")
    registration_source: RegistrationSource = Field("WEB", description="Registration channel ('WEB', 'STAFF', 'WHATSAPP')")
    confirm_duplicate: bool = Field(
        False,
        description="Explicit confirmation flag required if patient already holds an active token in this department today.",
    )
    confirmed_existing_token_id: Optional[uuid.UUID] = Field(
        None,
        description="Optional ID of the active token acknowledged by staff/patient to prevent double-submit creation.",
    )

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters long.")
        return cleaned

    @field_validator("phone_number")
    @classmethod
    def validate_and_normalize_phone(cls, v: str) -> str:
        return normalize_phone_number(v)


class PatientResponse(BaseModel):
    id: uuid.UUID
    full_name: str
    phone_number_masked: str
    preferred_language: str
    created_at: UTCDatetime

    model_config = ConfigDict(from_attributes=True)
