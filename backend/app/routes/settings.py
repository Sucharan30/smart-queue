from __future__ import annotations
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.staff import StaffUser
from app.schemas.operations import (
    OperationalSettingsResponse,
    OperationalSettingsUpdateRequest,
)
from app.services.queue_engine_service import QueueEngineService
from app.utils.security import ADMIN_ONLY_ROLES, ALL_STAFF_ROLES


router = APIRouter(prefix="/api/settings", tags=["Operational Settings"])


@router.get(
    "/operational",
    response_model=OperationalSettingsResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Effective Operational Settings (Staff)",
)
def get_operational_settings(
    clinic_id: Optional[uuid.UUID] = Query(None),
    department_id: Optional[uuid.UUID] = Query(None),
    _: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> OperationalSettingsResponse:
    return QueueEngineService.get_operational_settings(
        db, clinic_id=clinic_id, department_id=department_id
    )


@router.patch(
    "/operational",
    response_model=OperationalSettingsResponse,
    status_code=status.HTTP_200_OK,
    summary="Update Grace Period & Queue Threshold Settings (ADMIN Only)",
)
def update_operational_settings(
    payload: OperationalSettingsUpdateRequest,
    actor: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
    db: Session = Depends(get_db),
) -> OperationalSettingsResponse:
    return QueueEngineService.update_operational_settings(db, payload=payload, actor=actor)
