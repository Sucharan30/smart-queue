from __future__ import annotations
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session, joinedload

from app.config import settings
from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.queue import QueueToken
from app.models.staff import StaffUser
from app.schemas.operations import (
    NotificationLogItem,
    NotificationOutboxProcessResponse,
    NotificationRetryRequest,
    TokenNotificationFeedResponse,
)
from app.services.notification_service import (
    DEFAULT_WHATSAPP_SIMULATION_BANNER,
    LIVE_META_WHATSAPP_BANNER,
    NotificationService,
)
from app.utils.security import ALL_STAFF_ROLES, CLINICAL_ROLES


router = APIRouter(tags=["Notifications"])


@router.get(
    "/api/tokens/{token_id}/notifications",
    response_model=TokenNotificationFeedResponse,
    status_code=status.HTTP_200_OK,
    summary="Get WhatsApp Notification Feed & Delivery Status for Token",
)
@router.get(
    "/api/notifications/token/{token_id}",
    response_model=TokenNotificationFeedResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
def get_token_notifications(
    token_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> TokenNotificationFeedResponse:
    token, items = NotificationService.get_token_notifications_with_meta(
        db=db, token_id=token_id
    )
    patient = token.patient
    provider_mode = settings.active_notification_provider
    is_sim = provider_mode != "META_WHATSAPP"
    banner = DEFAULT_WHATSAPP_SIMULATION_BANNER if is_sim else LIVE_META_WHATSAPP_BANNER
    return TokenNotificationFeedResponse(
        token_id=token_id,
        token_number=token.token_number,
        whatsapp_opt_in=bool(patient.whatsapp_opt_in) if patient else False,
        whatsapp_consent_updated_at=patient.whatsapp_consent_updated_at if patient else None,
        provider=provider_mode,
        is_simulation=is_sim,
        simulation_banner=banner,
        notifications=items,
    )


@router.get(
    "/api/staff/notifications",
    response_model=List[NotificationLogItem],
    status_code=status.HTTP_200_OK,
    summary="List Hospital Notifications With Delivery Status Filters (Staff)",
)
def list_notifications(
    status_filter: Optional[str] = Query(None),
    token_number: Optional[str] = Query(None),
    department_id: Optional[uuid.UUID] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    _: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> List[NotificationLogItem]:
    return NotificationService.list_notifications(
        db=db,
        status_filter=status_filter,
        token_number=token_number,
        department_id=department_id,
        limit=limit,
    )


@router.post(
    "/api/staff/notifications/process-outbox",
    response_model=NotificationOutboxProcessResponse,
    status_code=status.HTTP_200_OK,
    summary="Process Queued & Retryable WhatsApp Outbox Messages (NURSE/ADMIN)",
)
def process_notification_outbox(
    limit: int = Query(25, ge=1, le=100),
    _: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> NotificationOutboxProcessResponse:
    return NotificationService.process_outbox_batch(db=db, limit=limit)


@router.get(
    "/api/staff/notifications/failed",
    response_model=List[NotificationLogItem],
    status_code=status.HTTP_200_OK,
    summary="List Failed Simulated Notifications (Staff)",
)
def list_failed_notifications(
    limit: int = Query(50, ge=1, le=200),
    _: StaffUser = Depends(require_staff_roles(*ALL_STAFF_ROLES)),
    db: Session = Depends(get_db),
) -> List[NotificationLogItem]:
    return NotificationService.list_failed_notification_items(db=db, limit=limit)


@router.post(
    "/api/staff/notifications/{notification_id}/retry",
    response_model=NotificationLogItem,
    status_code=status.HTTP_200_OK,
    summary="Retry Failed Notification Manually (NURSE/ADMIN)",
)
def retry_notification(
    notification_id: uuid.UUID,
    payload: NotificationRetryRequest = NotificationRetryRequest(),
    actor: StaffUser = Depends(require_staff_roles(*CLINICAL_ROLES)),
    db: Session = Depends(get_db),
) -> NotificationLogItem:
    return NotificationService.retry_notification_item(
        db=db,
        notification_id=notification_id,
        actor=actor,
        override_clear_simulation_failure=bool(payload.clear_simulation_failure),
    )
