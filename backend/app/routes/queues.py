from __future__ import annotations
import uuid
from typing import Optional
from datetime import date
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.staff import StaffUser
from app.schemas.operations import QueuePauseRequest
from app.schemas.queue import (
    CallNextResponse,
    DepartmentQueueResponse,
    QueuePauseResponse,
)
from app.services.queue_engine_service import QueueEngineService
from app.utils.security import ALL_STAFF_ROLES, CLINICAL_ROLES


router = APIRouter(prefix="/api/queues", tags=["Queues"])


@router.get(
    "/{department_id}",
    response_model=DepartmentQueueResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Department Queue Summary (Staff)",
    description="Returns real-time queue metrics, current consultation/called slots, and waiting/missed/cancelled lists.",
)
def get_department_queue(
    department_id: uuid.UUID,
    date_filter: Optional[date] = Query(
        None,
        alias="date",
        description="Optional date filter (defaults to today's date in clinic timezone)",
    ),
    _: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> DepartmentQueueResponse:
    return QueueEngineService.get_department_queue(
        db=db, department_id=department_id, target_date=date_filter
    )


@router.post(
    "/{department_id}/call-next",
    response_model=CallNextResponse,
    status_code=status.HTTP_200_OK,
    summary="Call Next Patient (Staff)",
    description="Concurrency-safe call operation respecting emergency priority, FIFO waiting order, and pause state.",
)
def call_next_patient(
    department_id: uuid.UUID,
    actor: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> CallNextResponse:
    return QueueEngineService.call_next_patient(
        db=db, department_id=department_id, actor=actor
    )


@router.post(
    "/{department_id}/pause",
    response_model=QueuePauseResponse,
    status_code=status.HTTP_200_OK,
    summary="Pause Department Queue (NURSE/ADMIN)",
)
def pause_queue(
    department_id: uuid.UUID,
    payload: QueuePauseRequest,
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> QueuePauseResponse:
    return QueueEngineService.pause_department_queue(
        db=db, department_id=department_id, reason=payload.reason, actor=actor
    )


@router.post(
    "/{department_id}/resume",
    response_model=QueuePauseResponse,
    status_code=status.HTTP_200_OK,
    summary="Resume Department Queue (NURSE/ADMIN)",
)
def resume_queue(
    department_id: uuid.UUID,
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> QueuePauseResponse:
    return QueueEngineService.resume_department_queue(
        db=db, department_id=department_id, actor=actor
    )
