from __future__ import annotations
import uuid
from datetime import date
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.staff import StaffUser
from app.schemas.operations import (
    CancelTokenRequest,
    EmergencyPriorityRequest,
    MissTokenRequest,
    ReenterTokenRequest,
    RemovePriorityRequest,
)
from app.schemas.patient import WhatsAppConsentResponse, WhatsAppConsentUpdateRequest
from app.schemas.queue import (
    QueuePositionResponse,
    TokenActionResponse,
    TokenTrackingSummaryResponse,
    WaitingTimeResponse,
)
from app.schemas.token import TokenDetailResponse, TokenEventResponse
from app.services.queue_engine_service import QueueEngineService
from app.services.token_service import TokenService
from app.utils.security import ALL_STAFF_ROLES, CLINICAL_ROLES, PRIORITY_MANAGEMENT_ROLES


router = APIRouter(prefix="/api/tokens", tags=["Tokens"])


# Static routes MUST appear before parameterized /{token_id} routes
@router.get(
    "/lookup",
    response_model=TokenTrackingSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Lookup Token Tracking by Token Number",
)
def lookup_token(
    token_number: str = Query(..., description="Token number such as GM-001"),
    clinic_id: Optional[uuid.UUID] = Query(None),
    department_id: Optional[uuid.UUID] = Query(None),
    target_date: Optional[date] = Query(None, alias="date"),
    db: Session = Depends(get_db),
) -> TokenTrackingSummaryResponse:
    return QueueEngineService.lookup_token_tracking(
        db=db,
        token_number=token_number,
        clinic_id=clinic_id,
        department_id=department_id,
        target_date=target_date,
    )


@router.get(
    "/{token_id}/track",
    response_model=TokenTrackingSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Unified Token Tracking Summary",
)
def track_token_summary(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> TokenTrackingSummaryResponse:
    return QueueEngineService.get_token_tracking_summary(db=db, token_id=token_id)


@router.get(
    "/{token_id}",
    response_model=TokenDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Token Details",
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
)
def get_waiting_time(
    token_id: uuid.UUID, db: Session = Depends(get_db)
) -> WaitingTimeResponse:
    return QueueEngineService.estimate_waiting_time(db=db, token_id=token_id)


@router.post(
    "/{token_id}/whatsapp-consent",
    response_model=WhatsAppConsentResponse,
    status_code=status.HTTP_200_OK,
    summary="Update Patient WhatsApp Notification Opt-In / Opt-Out",
)
def update_whatsapp_consent(
    token_id: uuid.UUID,
    payload: WhatsAppConsentUpdateRequest,
    db: Session = Depends(get_db),
) -> WhatsAppConsentResponse:
    return TokenService.update_whatsapp_consent(
        db=db,
        token_id=token_id,
        whatsapp_opt_in=payload.whatsapp_opt_in,
    )


@router.post(
    "/{token_id}/present",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Mark Patient Present (Staff)",
)
def mark_patient_present(
    token_id: uuid.UUID,
    actor: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.mark_patient_present(db=db, token_id=token_id, actor=actor)


@router.post(
    "/{token_id}/start-consultation",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Start Consultation (NURSE/ADMIN)",
)
def start_consultation(
    token_id: uuid.UUID,
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.start_consultation(db=db, token_id=token_id, actor=actor)


@router.post(
    "/{token_id}/complete-consultation",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Complete Consultation (NURSE/ADMIN)",
)
def complete_consultation(
    token_id: uuid.UUID,
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.complete_consultation(db=db, token_id=token_id, actor=actor)


@router.post(
    "/{token_id}/miss",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Mark Called Patient Missed (Staff)",
)
def mark_patient_missed(
    token_id: uuid.UUID,
    payload: MissTokenRequest = MissTokenRequest(),
    actor: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.mark_patient_missed(
        db=db,
        token_id=token_id,
        reason=payload.reason,
        force_override=payload.force_override,
        actor=actor,
    )


@router.post(
    "/{token_id}/reenter",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Late Arrival Re-Entry for Missed Token (Staff)",
)
def reenter_missed_token(
    token_id: uuid.UUID,
    payload: ReenterTokenRequest = ReenterTokenRequest(),
    actor: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.reenter_missed_token(
        db=db,
        token_id=token_id,
        reason=payload.reason,
        actor=actor,
    )


@router.post(
    "/{token_id}/cancel",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Cancel Queue Token (Staff)",
)
def cancel_token(
    token_id: uuid.UUID,
    payload: CancelTokenRequest = CancelTokenRequest(),
    actor: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.cancel_token(
        db=db,
        token_id=token_id,
        reason=payload.reason,
        actor=actor,
    )


@router.post(
    "/{token_id}/emergency",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Assign Emergency Priority (NURSE/ADMIN Only)",
)
def assign_emergency_priority(
    token_id: uuid.UUID,
    payload: EmergencyPriorityRequest,
    actor: StaffUser = Depends(require_staff_roles(*PRIORITY_MANAGEMENT_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.assign_emergency_priority(
        db=db,
        token_id=token_id,
        reason=payload.reason,
        actor=actor,
    )


@router.delete(
    "/{token_id}/emergency",
    response_model=TokenActionResponse,
    status_code=status.HTTP_200_OK,
    summary="Remove Emergency Priority (NURSE/ADMIN Only)",
)
def remove_emergency_priority(
    token_id: uuid.UUID,
    payload: RemovePriorityRequest = RemovePriorityRequest(),
    actor: StaffUser = Depends(require_staff_roles(*PRIORITY_MANAGEMENT_ROLES)),
    db: Session = Depends(get_db),
) -> TokenActionResponse:
    return QueueEngineService.remove_emergency_priority(
        db=db,
        token_id=token_id,
        reason=payload.reason,
        actor=actor,
    )
