from __future__ import annotations
import uuid
import threading
from datetime import date
from typing import List, Optional, Dict, Any
from sqlalchemy import text, func
from sqlalchemy.orm import Session, joinedload
from fastapi import HTTPException, status

from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.patient import Patient
from app.models.queue import QueueCounter, QueueToken, QueueEvent
from app.models.staff import StaffUser
from app.schemas.patient import PatientRegisterRequest, WhatsAppConsentResponse
from app.schemas.token import (
    RegistrationResponse,
    TokenDetailResponse,
    TokenEventResponse,
    RegistrationListItem,
    RegistrationListResponse,
)
from app.services.audit_service import AuditService
from app.services.notification_service import NotificationService
from app.utils.phone import mask_phone_number
from app.utils.timezone import get_clinic_date, now_utc, ensure_utc


_sqlite_counter_lock = threading.Lock()
_sqlite_registration_lock = threading.Lock()
ACTIVE_DUPLICATE_STATUSES = ("WAITING", "APPROACHING", "CALLED", "READY", "IN_CONSULTATION")


class TokenService:
    @staticmethod
    def _serialize_existing_token(
        token: QueueToken,
        clinic: Clinic,
        department: Department,
        doctor: Optional[Doctor],
        patient: Patient,
    ) -> Dict[str, Any]:
        """Builds sanitized active token info for duplicate confirmation prompts."""
        reg_time = ensure_utc(token.registration_time)
        doc_name = token.doctor.name if token.doctor else (doctor.name if doctor else "Assigned Doctor")
        return {
            "token_id": str(token.id),
            "token_number": token.token_number,
            "status": token.status,
            "token_date": token.token_date.isoformat(),
            "registration_time": reg_time.isoformat() if reg_time else "",
            "clinic_id": str(clinic.id),
            "clinic_name": clinic.name,
            "clinic_timezone": clinic.timezone or "Asia/Kolkata",
            "department_id": str(department.id),
            "department_name": department.name,
            "department_code": department.code,
            "doctor_id": str(token.doctor_id),
            "doctor_name": doc_name,
            "patient_name": patient.full_name,
            "patient_phone_masked": mask_phone_number(patient.phone_number),
        }

    @staticmethod
    def generate_next_sequence_number(
        db: Session, clinic_id: uuid.UUID, department_id: uuid.UUID, token_date: date
    ) -> int:
        """
        Concurrency-safe atomic token sequence generator.
        Uses PostgreSQL ON CONFLICT DO UPDATE with RETURNING to ensure atomic row-level increment
        without race conditions, duplicates, or unsafe COUNT(*) queries.
        Supports fallback for cross-database test runners.
        """
        bind = db.get_bind()
        now = now_utc()
        new_id = uuid.uuid4()

        if bind.dialect.name == "postgresql":
            sql = text("""
                INSERT INTO queue_counters (id, clinic_id, department_id, token_date, last_sequence_number, created_at, updated_at)
                VALUES (:id, :clinic_id, :department_id, :token_date, 1, :now, :now)
                ON CONFLICT (clinic_id, department_id, token_date)
                DO UPDATE SET 
                    last_sequence_number = queue_counters.last_sequence_number + 1,
                    updated_at = :now
                RETURNING last_sequence_number;
            """)
            result = db.execute(
                sql,
                {
                    "id": new_id,
                    "clinic_id": clinic_id,
                    "department_id": department_id,
                    "token_date": token_date,
                    "now": now,
                },
            )
            seq = result.scalar_one()
            return int(seq)
        else:
            # Fallback for SQLite / generic dialect test environments
            with _sqlite_counter_lock:
                counter = (
                    db.query(QueueCounter)
                    .filter(
                        QueueCounter.clinic_id == clinic_id,
                        QueueCounter.department_id == department_id,
                        QueueCounter.token_date == token_date,
                    )
                    .first()
                )
                if not counter:
                    counter = QueueCounter(
                        id=new_id,
                        clinic_id=clinic_id,
                        department_id=department_id,
                        token_date=token_date,
                        last_sequence_number=1,
                        created_at=now,
                        updated_at=now,
                    )
                    db.add(counter)
                    db.flush()
                    return 1
                else:
                    counter.last_sequence_number += 1
                    counter.updated_at = now
                    db.flush()
                    return counter.last_sequence_number

    @staticmethod
    def _execute_registration_tx(
        db: Session,
        request: PatientRegisterRequest,
        clinic: Clinic,
        department: Department,
        doctor: Doctor,
        actor: Optional[StaffUser] = None,
    ) -> RegistrationResponse:
        """
        Executes patient resolution, duplicate check BEFORE sequence increment,
        atomic token issuance, and initial queue event logging.
        """
        normalized_name = request.full_name.strip()
        bind = db.get_bind()

        # Serialize concurrent registration requests for the same (phone, name) identity
        if bind.dialect.name == "postgresql":
            identity_key = f"{request.phone_number}|{normalized_name.lower()}"
            db.execute(
                text("SELECT pg_advisory_xact_lock(hashtext(:key));"),
                {"key": identity_key},
            )

        # Match on (normalized phone_number AND case-insensitive full_name)
        # Allows family members to share a phone number without merging identities.
        patient_query = db.query(Patient).filter(
            Patient.phone_number == request.phone_number,
            func.lower(Patient.full_name) == normalized_name.lower(),
        )
        if bind.dialect.name == "postgresql":
            patient_query = patient_query.with_for_update()

        existing_patient = patient_query.first()
        token_date = get_clinic_date(clinic.timezone)
        now = now_utc()
        has_duplicate_warning = False

        if existing_patient:
            active_tokens = (
                db.query(QueueToken)
                .filter(
                    QueueToken.patient_id == existing_patient.id,
                    QueueToken.clinic_id == clinic.id,
                    QueueToken.department_id == department.id,
                    QueueToken.token_date == token_date,
                    QueueToken.status.in_(ACTIVE_DUPLICATE_STATUSES),
                )
                .order_by(QueueToken.sequence_number.desc())
                .all()
            )
            latest_active = active_tokens[0] if active_tokens else None

            if latest_active is not None:
                # 1. Prevent silent duplicate registration BEFORE touching sequence counter
                if not request.confirm_duplicate:
                    existing_info = TokenService._serialize_existing_token(
                        latest_active, clinic, department, doctor, existing_patient
                    )
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail={
                            "code": "DUPLICATE_ACTIVE_REGISTRATION",
                            "message": (
                                f"{existing_patient.full_name} already has an active token "
                                f"({latest_active.token_number} - {latest_active.status}) in {department.name} today. "
                                "Please confirm if you intend to register another visit."
                            ),
                            "existing_token": existing_info,
                        },
                    )

                # 2. Prevent accidental extra token from stale double-click or confirmation retry
                if (
                    request.confirmed_existing_token_id is not None
                    and latest_active.id != request.confirmed_existing_token_id
                ):
                    existing_info = TokenService._serialize_existing_token(
                        latest_active, clinic, department, doctor, existing_patient
                    )
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail={
                            "code": "DUPLICATE_CONFIRMATION_STALE",
                            "message": (
                                f"Another active token ({latest_active.token_number}) was already issued for this patient. "
                                "Additional token creation was blocked to prevent duplicates."
                            ),
                            "existing_token": existing_info,
                        },
                    )

                has_duplicate_warning = True

            patient = existing_patient
            if patient.preferred_language != request.preferred_language:
                patient.preferred_language = request.preferred_language
                patient.updated_at = now
            if request.whatsapp_opt_in and not patient.whatsapp_opt_in:
                patient.whatsapp_opt_in = True
                patient.whatsapp_consent_updated_at = now
                patient.whatsapp_opt_in_source = request.registration_source
                patient.updated_at = now
        else:
            patient = Patient(
                id=uuid.uuid4(),
                full_name=normalized_name,
                phone_number=request.phone_number,
                preferred_language=request.preferred_language,
                whatsapp_opt_in=bool(request.whatsapp_opt_in),
                whatsapp_consent_updated_at=now if request.whatsapp_opt_in else None,
                whatsapp_opt_in_source=request.registration_source if request.whatsapp_opt_in else None,
                created_at=now,
                updated_at=now,
            )
            db.add(patient)
            db.flush()

        # 5. Concurrency-Safe Sequence & Token Number Generation
        seq_num = TokenService.generate_next_sequence_number(
            db=db, clinic_id=clinic.id, department_id=department.id, token_date=token_date
        )
        token_number_str = f"{department.code.upper()}-{seq_num:03d}"

        # 6. Create QueueToken Record
        token_id = uuid.uuid4()
        token = QueueToken(
            id=token_id,
            clinic_id=clinic.id,
            department_id=department.id,
            doctor_id=doctor.id,
            patient_id=patient.id,
            token_date=token_date,
            sequence_number=seq_num,
            token_number=token_number_str,
            registration_source=request.registration_source,
            status="WAITING",
            priority_level=0,
            registration_time=now,
            queue_entered_at=now,
            created_at=now,
            updated_at=now,
        )
        db.add(token)

        # 7. Create Initial QueueEvent
        event_desc = f"Token issued via {request.registration_source}. Initial status: WAITING."
        if has_duplicate_warning:
            event_desc += " Explicitly confirmed repeat active visit."

        event = QueueEvent(
            id=uuid.uuid4(),
            token_id=token_id,
            previous_status=None,
            new_status="WAITING",
            event_type="TOKEN_CREATED",
            event_description=event_desc,
            staff_user_id=actor.id if actor else None,
            created_at=now,
            created_by=actor.username if actor else request.registration_source,
        )
        db.add(event)

        if actor or has_duplicate_warning:
            AuditService.record_event(
                db,
                action="PATIENT_REGISTERED",
                entity_type="QUEUE_TOKEN",
                entity_id=str(token_id),
                actor=actor,
                details={
                    "token_number": token_number_str,
                    "source": request.registration_source,
                    "duplicate_confirmed": has_duplicate_warning,
                },
            )

        # Commit registration & token creation atomically BEFORE non-blocking notification dispatch
        db.commit()

        # 8. Fault-isolated notification dispatch (failures never roll back registration)
        NotificationService.dispatch_token_notification(
            db,
            token=token,
            message_type="PATIENT_REGISTERED",
            idempotency_key=f"{token.id}:PATIENT_REGISTERED",
        )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return RegistrationResponse(
            token_id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            token_date=token.token_date,
            status=token.status,
            priority_level=token.priority_level,
            registration_source=token.registration_source,
            registration_time=token.registration_time,
            clinic_id=clinic.id,
            clinic_name=clinic.name,
            clinic_timezone=clinic.timezone or "Asia/Kolkata",
            department_id=department.id,
            department_name=department.name,
            department_code=department.code,
            doctor_id=doctor.id,
            doctor_name=doctor.name,
            patient_id=patient.id,
            patient_name=patient.full_name,
            patient_phone_masked=mask_phone_number(patient.phone_number),
            preferred_language=patient.preferred_language,
            whatsapp_opt_in=bool(patient.whatsapp_opt_in),
            whatsapp_consent_updated_at=patient.whatsapp_consent_updated_at,
            duplicate_warning=has_duplicate_warning,
            message="Patient registered successfully and queue token issued.",
        )

    @staticmethod
    def register_patient_and_issue_token(
        db: Session, request: PatientRegisterRequest, actor: Optional[StaffUser] = None
    ) -> RegistrationResponse:
        """
        Registers a walk-in patient and generates an initial queue token within an atomic transaction.
        Enforces:
        - Clinic, department, and doctor relationship integrity.
        - Patient identity separation (preserves family phone sharing without merging).
        - Safe duplicate confirmation before issuing a repeat active token.
        - Concurrency-safe daily sequence numbering.
        - Initial QueueEvent creation & complete rollback on error.
        """
        # 1. Validate Clinic
        clinic = db.query(Clinic).filter(Clinic.id == request.clinic_id).first()
        if not clinic:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Clinic with ID '{request.clinic_id}' does not exist.",
            )
        if not clinic.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected clinic is currently inactive.",
            )

        # 2. Validate Department
        department = db.query(Department).filter(Department.id == request.department_id).first()
        if not department:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Department with ID '{request.department_id}' does not exist.",
            )
        if not department.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected department is currently inactive.",
            )
        if department.clinic_id != clinic.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Department does not belong to the selected clinic.",
            )

        # 3. Validate Doctor
        doctor = db.query(Doctor).filter(Doctor.id == request.doctor_id).first()
        if not doctor:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Doctor with ID '{request.doctor_id}' does not exist.",
            )
        if doctor.clinic_id != clinic.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Doctor does not belong to the selected clinic.",
            )
        if doctor.department_id != department.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Doctor does not belong to the selected department.",
            )
        if not doctor.is_available:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected doctor is currently not available.",
            )

        bind = db.get_bind()
        if bind.dialect.name == "postgresql":
            return TokenService._execute_registration_tx(db, request, clinic, department, doctor, actor=actor)
        else:
            with _sqlite_registration_lock:
                return TokenService._execute_registration_tx(db, request, clinic, department, doctor, actor=actor)

    @staticmethod
    def _serialize_token_detail(token: QueueToken) -> TokenDetailResponse:
        patient = token.patient
        return TokenDetailResponse(
            id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            token_date=token.token_date,
            status=token.status,
            priority_level=token.priority_level or 0,
            registration_source=token.registration_source,
            registration_time=token.registration_time,
            clinic_name=token.clinic.name,
            clinic_timezone=token.clinic.timezone or "Asia/Kolkata",
            department_name=token.department.name,
            department_code=token.department.code,
            doctor_name=token.doctor.name,
            patient_name=patient.full_name,
            patient_phone_masked=mask_phone_number(patient.phone_number),
            whatsapp_opt_in=bool(getattr(patient, "whatsapp_opt_in", False)),
            whatsapp_consent_updated_at=getattr(patient, "whatsapp_consent_updated_at", None),
            called_at=token.called_at,
            consultation_started_at=token.consultation_started_at,
            completed_at=token.completed_at,
            missed_at=token.missed_at,
            cancelled_at=token.cancelled_at,
            reentered_at=token.reentered_at,
        )

    @staticmethod
    def get_token_by_id(db: Session, token_id: uuid.UUID) -> TokenDetailResponse:
        """Retrieve sanitized basic token details with eager loads (zero N+1)."""
        token = (
            db.query(QueueToken)
            .options(
                joinedload(QueueToken.clinic),
                joinedload(QueueToken.department),
                joinedload(QueueToken.doctor),
                joinedload(QueueToken.patient),
            )
            .filter(QueueToken.id == token_id)
            .first()
        )
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested queue token was not found.",
            )
        return TokenService._serialize_token_detail(token)

    @staticmethod
    def update_whatsapp_consent(
        db: Session,
        *,
        token_id: uuid.UUID,
        whatsapp_opt_in: bool,
        actor: Optional[StaffUser] = None,
    ) -> WhatsAppConsentResponse:
        """Allows patient or staff to opt in or opt out of future WhatsApp updates cleanly."""
        token = (
            db.query(QueueToken)
            .options(joinedload(QueueToken.patient))
            .filter(QueueToken.id == token_id)
            .first()
        )
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested queue token was not found.",
            )

        patient = token.patient
        now = now_utc()
        patient.whatsapp_opt_in = bool(whatsapp_opt_in)
        patient.whatsapp_consent_updated_at = now
        patient.whatsapp_opt_in_source = "OPT_IN" if whatsapp_opt_in else "OPT_OUT"
        patient.updated_at = now

        AuditService.record_event(
            db,
            action="WHATSAPP_CONSENT_UPDATED",
            entity_type="PATIENT",
            entity_id=str(patient.id),
            actor=actor,
            details={
                "token_id": str(token.id),
                "token_number": token.token_number,
                "whatsapp_opt_in": patient.whatsapp_opt_in,
                "source": patient.whatsapp_opt_in_source,
            },
        )
        db.commit()
        db.refresh(patient)

        msg = (
            "WhatsApp notification preference saved (Opted In)."
            if patient.whatsapp_opt_in
            else "You have opted out of WhatsApp notifications cleanly. Your queue position is unchanged."
        )
        return WhatsAppConsentResponse(
            token_id=token.id,
            token_number=token.token_number,
            whatsapp_opt_in=patient.whatsapp_opt_in,
            whatsapp_consent_updated_at=patient.whatsapp_consent_updated_at,
            message=msg,
        )

    @staticmethod
    def get_token_events(db: Session, token_id: uuid.UUID) -> List[TokenEventResponse]:
        """Retrieve event history for a specific token."""
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )
        events = (
            db.query(QueueEvent)
            .filter(QueueEvent.token_id == token_id)
            .order_by(QueueEvent.created_at.asc())
            .all()
        )
        return events

    @staticmethod
    def list_registrations(
        db: Session,
        clinic_id: Optional[uuid.UUID] = None,
        department_id: Optional[uuid.UUID] = None,
        target_date: Optional[date] = None,
        status_filter: Optional[str] = None,
        page: int = 1,
        page_size: int = 20,
    ) -> RegistrationListResponse:
        """List registrations with pagination, eager loading, and optional filters."""
        query = db.query(QueueToken).options(
            joinedload(QueueToken.clinic),
            joinedload(QueueToken.department),
            joinedload(QueueToken.doctor),
            joinedload(QueueToken.patient),
        )

        if clinic_id:
            query = query.filter(QueueToken.clinic_id == clinic_id)
        if department_id:
            query = query.filter(QueueToken.department_id == department_id)
        if target_date:
            query = query.filter(QueueToken.token_date == target_date)
        if status_filter:
            query = query.filter(QueueToken.status == status_filter)

        total = query.count()
        page = max(page, 1)
        page_size = max(min(page_size, 100), 1)
        total_pages = max(1, (total + page_size - 1) // page_size)

        tokens = (
            query.order_by(QueueToken.token_date.desc(), QueueToken.sequence_number.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )

        items = [
            RegistrationListItem(
                token_id=t.id,
                token_number=t.token_number,
                sequence_number=t.sequence_number,
                token_date=t.token_date,
                status=t.status,
                priority_level=t.priority_level or 0,
                registration_source=t.registration_source,
                registration_time=t.registration_time,
                clinic_name=t.clinic.name,
                department_name=t.department.name,
                doctor_name=t.doctor.name,
                patient_name=t.patient.full_name,
                patient_phone_masked=mask_phone_number(t.patient.phone_number),
            )
            for t in tokens
        ]

        return RegistrationListResponse(
            items=items,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
