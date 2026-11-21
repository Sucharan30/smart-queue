from __future__ import annotations
import uuid
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict


class ClinicBase(BaseModel):
    name: str
    address: Optional[str] = None
    timezone: str = "Asia/Kolkata"
    is_active: bool = True


class ClinicResponse(ClinicBase):
    id: uuid.UUID
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
