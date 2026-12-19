from __future__ import annotations
import uuid
from typing import Callable, Optional
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.staff import StaffUser
from app.utils.security import TokenValidationError, decode_access_token


_bearer_scheme = HTTPBearer(auto_error=False)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_staff_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> StaffUser:
    if credentials is None or not credentials.credentials:
        raise _unauthorized("Staff authentication required. Please sign in to continue.")

    try:
        payload = decode_access_token(credentials.credentials)
    except TokenValidationError as exc:
        raise _unauthorized(str(exc)) from exc

    sub = payload.get("sub")
    try:
        user_id = uuid.UUID(str(sub))
    except Exception as exc:
        raise _unauthorized("Invalid staff subject identifier in token.") from exc

    user = db.query(StaffUser).filter(StaffUser.id == user_id).first()
    if not user:
        raise _unauthorized("Staff user account no longer exists.")
    if not user.is_active:
        raise _unauthorized("Staff account has been deactivated. Contact a hospital administrator.")

    return user


def get_optional_staff_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> Optional[StaffUser]:
    if credentials is None or not credentials.credentials:
        return None
    return get_current_staff_user(credentials=credentials, db=db)


def require_staff_roles(*allowed_roles: str) -> Callable[[StaffUser], StaffUser]:
    allowed_set = set(allowed_roles)

    def _role_guard(
        request: Request,
        current_user: StaffUser = Depends(get_current_staff_user),
    ) -> StaffUser:
        if allowed_set and current_user.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Permission denied: role '{current_user.role}' is not authorised "
                    f"for {request.method} {request.url.path}."
                ),
            )
        return current_user

    return _role_guard
