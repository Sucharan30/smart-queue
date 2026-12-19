from __future__ import annotations
import uuid
from typing import List
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.queue import QueueToken
from app.models.staff import StaffUser
from app.schemas.operations import (
    NotificationLogItem,
    NotificationRetryRequest,
    TokenNotificationFeedResponse,
)
from app.services.notification_service import (
    DEFAULT_WHATSAPP_SIMULATION_BANNER,
    NotificationService,
)
from app.utils.security import ALL_STAFF_ROLES, CLINICAL_ROLES


router = APIRouter(tags=["Notifications"])


@router.get(
    "/api/tokens/{token_id}/notifications",
    response_model=TokenNotificationFeedResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Simulated WhatsApp Notification Feed for Token",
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
    logs = NotificationService.get_token_notifications(db=db, token_id=token_id)
    token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
    return TokenNotificationFeedResponse(
        token_id=token_id,
        token_number=token.token_number if token else "",
        is_simulation=True,
        simulation_banner=DEFAULT_WHATSAPP_SIMULATION_BANNER,
        notifications=[NotificationLogItem.model_validate(item) for item in logs],
    )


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
    logs = NotificationService.list_failed_notifications(db=db, limit=limit)
    return [NotificationLogItem.model_validate(item) for item in logs]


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
    updated = NotificationService.retry_notification(
        db=db,
        notification_id=notification_id,
        actor=actor,
        override_clear_simulation_failure=payload.clear_simulation_failure,
    )
    return NotificationLogItem.model_validate(updated)
