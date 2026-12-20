from __future__ import annotations
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff_roles
from app.models.staff import AuditLog, StaffUser
from app.schemas.health import AdminSystemDiagnosticsResponse
from app.schemas.operations import (
    AuditLogItem,
    AuditLogListResponse,
    StaffCreateRequest,
    StaffStatusUpdateRequest,
    StaffUserProfile,
)
from app.services.audit_service import AuditService
from app.services.health_service import HealthService
from app.utils.security import ADMIN_ONLY_ROLES, hash_password
from app.utils.timezone import now_utc


router = APIRouter(prefix="/api/admin", tags=["Hospital Administration"])


@router.get(
    "/system-status",
    response_model=AdminSystemDiagnosticsResponse,
    status_code=status.HTTP_200_OK,
    summary="Administrator System Diagnostics (ADMIN Only)",
)
def get_admin_system_status(
    _: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
) -> AdminSystemDiagnosticsResponse:
    return HealthService.get_admin_diagnostics()


@router.get(
    "/audit-logs",
    response_model=AuditLogListResponse,
    status_code=status.HTTP_200_OK,
    summary="List Operational Audit Logs (ADMIN Only)",
)
def list_audit_logs(
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    _: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
    db: Session = Depends(get_db),
) -> AuditLogListResponse:
    query = db.query(AuditLog)
    if action:
        query = query.filter(AuditLog.action == action)
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)

    total = query.count()
    items = (
        query.order_by(AuditLog.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return AuditLogListResponse(
        items=[AuditLogItem.model_validate(item) for item in items],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/staff-users",
    response_model=List[StaffUserProfile],
    status_code=status.HTTP_200_OK,
    summary="List Hospital Staff Accounts (ADMIN Only)",
)
def list_staff_users(
    _: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
    db: Session = Depends(get_db),
) -> List[StaffUserProfile]:
    users = db.query(StaffUser).order_by(StaffUser.role.asc(), StaffUser.username.asc()).all()
    return [StaffUserProfile.model_validate(u) for u in users]


@router.post(
    "/staff-users",
    response_model=StaffUserProfile,
    status_code=status.HTTP_201_CREATED,
    summary="Create Hospital Staff Account (ADMIN Only)",
)
def create_staff_user(
    payload: StaffCreateRequest,
    actor: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
    db: Session = Depends(get_db),
) -> StaffUserProfile:
    username_clean = payload.username.strip().lower()
    existing = (
        db.query(StaffUser)
        .filter(func.lower(StaffUser.username) == username_clean)
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Staff username '{username_clean}' already exists.",
        )

    now = now_utc()
    new_user = StaffUser(
        id=uuid.uuid4(),
        username=username_clean,
        full_name=payload.full_name.strip(),
        role=payload.role,
        password_hash=hash_password(payload.password),
        clinic_id=payload.clinic_id,
        department_id=payload.department_id,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    db.add(new_user)
    db.flush()

    AuditService.record_event(
        db,
        action="STAFF_USER_CREATED",
        entity_type="STAFF_USER",
        entity_id=str(new_user.id),
        actor=actor,
        details={"username": new_user.username, "role": new_user.role},
    )
    db.commit()
    db.refresh(new_user)
    return StaffUserProfile.model_validate(new_user)


@router.patch(
    "/staff-users/{user_id}",
    response_model=StaffUserProfile,
    status_code=status.HTTP_200_OK,
    summary="Update Staff Account Status or Role (ADMIN Only)",
)
def update_staff_user(
    user_id: uuid.UUID,
    payload: StaffStatusUpdateRequest,
    actor: StaffUser = Depends(require_staff_roles(*ADMIN_ONLY_ROLES)),
    db: Session = Depends(get_db),
) -> StaffUserProfile:
    target = db.query(StaffUser).filter(StaffUser.id == user_id).first()
    if not target:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Staff user '{user_id}' not found.",
        )

    if target.id == actor.id and payload.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot deactivate your own active administrator session.",
        )

    if payload.is_active is not None:
        target.is_active = payload.is_active
    if payload.role is not None:
        target.role = payload.role
    target.updated_at = now_utc()

    AuditService.record_event(
        db,
        action="STAFF_USER_UPDATED",
        entity_type="STAFF_USER",
        entity_id=str(target.id),
        actor=actor,
        details={"is_active": target.is_active, "role": target.role},
    )
    db.commit()
    db.refresh(target)
    return StaffUserProfile.model_validate(target)
