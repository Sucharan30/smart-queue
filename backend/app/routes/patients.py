from __future__ import annotations
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_optional_staff_user
from app.models.staff import StaffUser
from app.schemas.patient import PatientRegisterRequest
from app.schemas.token import RegistrationResponse
from app.services.token_service import TokenService


router = APIRouter(prefix="/api/patients", tags=["Patient Registration"])


@router.post(
    "/register",
    response_model=RegistrationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register Patient and Issue Queue Token",
    description="Registers walk-in patient, generates next atomic daily token sequence, records initial WAITING queue event, and dispatches notification simulation.",
)
def register_patient(
    request: PatientRegisterRequest,
    actor: Optional[StaffUser] = Depends(get_optional_staff_user),
    db: Session = Depends(get_db),
) -> RegistrationResponse:
    if request.registration_source == "STAFF" and actor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Staff authentication is required for staff-assisted registration.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return TokenService.register_patient_and_issue_token(
        db=db, request=request, actor=actor
    )
