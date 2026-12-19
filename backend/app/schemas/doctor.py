from __future__ import annotations
import uuid
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict
from app.utils.timezone import OptionalUTCDatetime, UTCDatetime


class DoctorBase(BaseModel):
    name: str
    is_available: bool = True


class DoctorResponse(DoctorBase):
    id: uuid.UUID
    clinic_id: uuid.UUID
    department_id: uuid.UUID
    availability_status: str = "AVAILABLE"
    availability_reason: Optional[str] = None
    estimated_delay_minutes: Optional[int] = None
    expected_return_at: OptionalUTCDatetime = None
    availability_updated_at: OptionalUTCDatetime = None
    created_at: UTCDatetime
    updated_at: UTCDatetime

    model_config = ConfigDict(from_attributes=True)
