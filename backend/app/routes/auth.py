from __future__ import annotations
import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.dependencies.auth import get_current_staff_user
from app.models.staff import StaffUser
from app.schemas.operations import LoginRequest, LoginResponse, StaffUserProfile
from app.services.audit_service import AuditService
from app.utils.security import (
    create_access_token,
    decode_access_token,
    revoke_token_jti,
    verify_password,
)
from app.utils.timezone import now_utc


router = APIRouter(prefix="/api/auth", tags=["Staff Authentication"])
_bearer_scheme = HTTPBearer(auto_error=False)

_login_rate_lock = threading.Lock()
_login_attempts: Dict[str, Deque[float]] = defaultdict(deque)


def _check_login_rate_limit(key: str) -> None:
    window = max(10, int(settings.LOGIN_RATE_LIMIT_WINDOW_SECONDS))
    max_attempts = max(3, int(settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS))
    now_ts = time.monotonic()

    with _login_rate_lock:
        q = _login_attempts[key]
        while q and (now_ts - q[0]) > window:
            q.popleft()
        if len(q) >= max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Please wait briefly before retrying.",
            )


def _record_failed_attempt(key: str) -> None:
    with _login_rate_lock:
        _login_attempts[key].append(time.monotonic())


def _clear_failed_attempts(key: str) -> None:
    with _login_rate_lock:
        _login_attempts.pop(key, None)


def clear_all_login_rate_limits() -> None:
    """Helper for isolated test resets."""
    with _login_rate_lock:
        _login_attempts.clear()


@router.post(
    "/login",
    response_model=LoginResponse,
    status_code=status.HTTP_200_OK,
    summary="Staff Sign-In",
    description="Authenticates hospital staff user and issues a signed JWT access token.",
)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> LoginResponse:
    client_ip = request.client.host if request.client else "unknown"
    username_clean = payload.username.strip().lower()
    rate_key = f"{client_ip}:{username_clean}"

    _check_login_rate_limit(rate_key)

    user = (
        db.query(StaffUser)
        .filter(func.lower(StaffUser.username) == username_clean)
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        _record_failed_attempt(rate_key)
        AuditService.record_event(
            db,
            action="STAFF_LOGIN_FAILED",
            entity_type="STAFF_AUTH",
            entity_id=username_clean,
            ip_address=client_ip,
            details={"username": username_clean},
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This staff account is currently deactivated.",
        )

    _clear_failed_attempts(rate_key)
    user.last_login_at = now_utc()

    token = create_access_token(
        user_id=user.id,
        username=user.username,
        role=user.role,
        clinic_id=user.clinic_id,
        department_id=user.department_id,
    )
    AuditService.record_event(
        db,
        action="STAFF_LOGIN_SUCCESS",
        entity_type="STAFF_AUTH",
        entity_id=str(user.id),
        actor=user,
        ip_address=client_ip,
    )
    db.commit()
    db.refresh(user)

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_in_minutes=settings.JWT_EXPIRE_MINUTES,
        user=StaffUserProfile.model_validate(user),
    )


@router.post(
    "/logout",
    status_code=status.HTTP_200_OK,
    summary="Staff Sign-Out",
)
def logout(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    current_user: StaffUser = Depends(get_current_staff_user),
    db: Session = Depends(get_db),
) -> dict:
    if credentials and credentials.credentials:
        try:
            decoded = decode_access_token(credentials.credentials)
            revoke_token_jti(decoded.get("jti"), decoded.get("exp"))
        except Exception:
            pass

    client_ip = request.client.host if request.client else "unknown"
    AuditService.record_event(
        db,
        action="STAFF_LOGOUT",
        entity_type="STAFF_AUTH",
        entity_id=str(current_user.id),
        actor=current_user,
        ip_address=client_ip,
    )
    db.commit()
    return {"message": "Signed out cleanly."}


@router.get(
    "/me",
    response_model=StaffUserProfile,
    status_code=status.HTTP_200_OK,
    summary="Current Authenticated Staff Profile",
)
def get_me(current_user: StaffUser = Depends(get_current_staff_user)) -> StaffUserProfile:
    return StaffUserProfile.model_validate(current_user)
