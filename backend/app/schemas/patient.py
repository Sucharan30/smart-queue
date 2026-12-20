from __future__ import annotations
import uuid
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator, ConfigDict
from app.utils.phone import normalize_phone_number
from app.utils.timezone import OptionalUTCDatetime, UTCDatetime
from app.utils.validation import validate_and_normalize_patient_name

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
    whatsapp_opt_in: bool = Field(
        False,
        description="Optional explicit patient consent for future WhatsApp alerts. Unchecked by default.",
    )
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
        is_valid, cleaned, err_msg = validate_and_normalize_patient_name(v)
        if not is_valid:
            raise ValueError(err_msg)
        return cleaned

    @field_validator("phone_number")
    @classmethod
    def validate_and_normalize_phone(cls, v: str) -> str:
        return normalize_phone_number(v)


class WhatsAppConsentUpdateRequest(BaseModel):
    whatsapp_opt_in: bool = Field(..., description="Whether patient consents to receive future WhatsApp updates.")


class WhatsAppConsentResponse(BaseModel):
    token_id: uuid.UUID
    token_number: str
    whatsapp_opt_in: bool
    whatsapp_consent_updated_at: OptionalUTCDatetime = None
    message: str


class PatientResponse(BaseModel):
    id: uuid.UUID
    full_name: str
    phone_number_masked: str
    preferred_language: str
    whatsapp_opt_in: bool = False
    whatsapp_consent_updated_at: OptionalUTCDatetime = None
    created_at: UTCDatetime

    model_config = ConfigDict(from_attributes=True)
