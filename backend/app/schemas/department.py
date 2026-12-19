from __future__ import annotations
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict
from app.utils.timezone import OptionalUTCDatetime, UTCDatetime


class DepartmentBase(BaseModel):
    name: str
    code: str
    is_active: bool = True


class DepartmentResponse(DepartmentBase):
    id: uuid.UUID
    clinic_id: uuid.UUID
    is_queue_paused: bool = False
    pause_reason: Optional[str] = None
    paused_at: OptionalUTCDatetime = None
    grace_period_minutes: int = 5
    created_at: UTCDatetime
    updated_at: UTCDatetime

    model_config = ConfigDict(from_attributes=True)
