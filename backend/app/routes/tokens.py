from __future__ import annotations
import uuid
from typing import List
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.token import TokenDetailResponse, TokenEventResponse
from app.schemas.queue import (
    QueuePositionResponse,
    WaitingTimeResponse,
    TokenActionResponse,
)
from app.services.token_service import TokenService
from app.services.queue_engine_service import QueueEngineService

router = APIRouter(prefix="/api/tokens", tags=["Tokens"])


@router.get(
    "/{token_id}",
    response_model=TokenDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Token Details",
    description="Returns public token details with masked patient privacy information.",
)
def get_token(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> TokenDetailResponse:
    return TokenService.get_token_by_id(db=db, token_id=token_id)


@router.get(
    "/{token_id}/events",
    response_model=List[TokenEventResponse],
    status_code=status.HTTP_200_OK,
    summary="Get Token Event History",
    description="Returns recorded event transition audit log for the token.",
)
def get_token_events(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> List[TokenEventResponse]:
    return TokenService.get_token_events(db=db, token_id=token_id)


@router.get(
    "/{token_id}/position",
    response_model=QueuePositionResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Token Queue Position",
    description="Calculates dynamic queue position and patients ahead for a specific token.",
)
def get_token_position(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> QueuePositionResponse:
    return QueueEngineService.get_token_position(db=db, token_id=token_id)


@router.get(
    "/{token_id}/waiting-time",
    response_model=WaitingTimeResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Estimated Waiting Time",
    description="Returns rule-based estimated wait in minutes based on active queue position and doctor consultation time.",
)
def get_waiting_time(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> WaitingTimeResponse:
    return QueueEngineService.estimate_waiting_time(db=db, token_id=token_id)


@router.post(
    "/{token_id}/present",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Mark Patient Present",
    description="Staff marks a CALLED patient as present at the desk (transitions to READY).",
)
def mark_patient_present(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> TokenActionResponse:
    return QueueEngineService.mark_patient_present(db=db, token_id=token_id)


@router.post(
    "/{token_id}/start-consultation",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Start Consultation",
    description="Transitions a READY token to IN_CONSULTATION and verifies doctor single-consultation constraint.",
)
def start_consultation(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> TokenActionResponse:
    return QueueEngineService.start_consultation(db=db, token_id=token_id)


@router.post(
    "/{token_id}/complete-consultation",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Complete Consultation",
    description="Transitions an IN_CONSULTATION token to COMPLETED and computes actual duration.",
)
def complete_consultation(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> TokenActionResponse:
    return QueueEngineService.complete_consultation(db=db, token_id=token_id)
