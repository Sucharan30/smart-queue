from __future__ import annotations
import uuid
from typing import Optional
from datetime import date
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.queue import (
    DepartmentQueueResponse,
    CallNextResponse,
)
from app.services.queue_engine_service import QueueEngineService

router = APIRouter(prefix="/api/queues", tags=["Queues"])


@router.get(
    "/{department_id}",
    response_model=DepartmentQueueResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Department Queue Summary",
    description="Returns real-time queue metrics, current consultation/called slots, and waiting patients list.",
)
def get_department_queue(
    department_id: uuid.UUID,
    date_filter: Optional[date] = Query(
        None,
        alias="date",
        description="Optional date filter (defaults to today's date in clinic timezone)",
    ),
    db: Session = Depends(get_db),
) -> DepartmentQueueResponse:
    return QueueEngineService.get_department_queue(
        db=db, department_id=department_id, target_date=date_filter
    )


@router.post(
    "/{department_id}/call-next",
    response_model=CallNextResponse,
    status_code=status.HTTP_200_OK,
    summary="Call Next Patient",
    description="Concurrency-safe call operation that selects the next eligible waiting patient, updates status to CALLED, and writes an audit event.",
)
def call_next_patient(
    department_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> CallNextResponse:
    return QueueEngineService.call_next_patient(
        db=db, department_id=department_id
    )
