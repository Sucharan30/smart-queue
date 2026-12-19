from __future__ import annotations
import uuid
from typing import List
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.staff import StaffUser
from app.schemas.doctor import DoctorResponse
from app.schemas.operations import (
    DoctorAvailabilityHistoryItem,
    DoctorAvailabilityUpdateRequest,
)
from app.services.queue_engine_service import QueueEngineService
from app.utils.security import ALL_STAFF_ROLES, CLINICAL_ROLES


router = APIRouter(prefix="/api/doctors", tags=["Doctor Availability"])


@router.patch(
    "/{doctor_id}/availability",
    response_model=DoctorResponse,
    status_code=status.HTTP_200_OK,
    summary="Update Doctor Availability / Delay Status (NURSE/ADMIN)",
)
def update_doctor_availability(
    doctor_id: uuid.UUID,
    payload: DoctorAvailabilityUpdateRequest,
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> DoctorResponse:
    doctor = QueueEngineService.update_doctor_availability(
        db,
        doctor_id=doctor_id,
        availability_status=payload.availability_status,
        estimated_delay_minutes=payload.estimated_delay_minutes,
        expected_return_at=payload.expected_return_at,
        reason=payload.reason,
        actor=actor,
    )
    return DoctorResponse.model_validate(doctor)


@router.get(
    "/{doctor_id}/availability-history",
    response_model=List[DoctorAvailabilityHistoryItem],
    status_code=status.HTTP_200_OK,
    summary="List Doctor Availability Change Log (Staff)",
)
def get_doctor_availability_history(
    doctor_id: uuid.UUID,
    _: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> List[DoctorAvailabilityHistoryItem]:
    return QueueEngineService.get_doctor_availability_history(db, doctor_id=doctor_id)
