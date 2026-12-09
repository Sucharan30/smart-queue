from __future__ import annotations
import uuid
from datetime import datetime, date
from typing import Optional, List
from sqlalchemy import func
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.config import settings
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.queue import QueueToken, QueueEvent
from app.schemas.queue import (
    QueuePositionResponse,
    WaitingTimeResponse,
    TokenActionResponse,
    CallNextResponse,
    QueuePatientItem,
    DepartmentQueueResponse,
)
from app.utils.phone import mask_phone_number
from app.utils.timezone import get_clinic_date, now_utc, ensure_utc


class QueueEngineService:
    """
    Core Queue Management Engine for outpatient clinics and public hospital departments.
    Handles the complete normal patient journey:
    WAITING -> CALLED -> READY -> IN_CONSULTATION -> COMPLETED.
    Enforces concurrency-safe operations, queue ordering, doctor consultation constraints,
    rule-based waiting time estimations, and an immutable QueueEvent audit trail.
    """

    @staticmethod
    def _build_token_action_response(
        token: QueueToken,
        message: str,
        duration_seconds: Optional[int] = None,
        duration_minutes: Optional[float] = None,
    ) -> TokenActionResponse:
        """Helper to construct sanitized TokenActionResponse."""
        if duration_seconds is None and token.consultation_started_at and token.completed_at:
            started = ensure_utc(token.consultation_started_at)
            completed = ensure_utc(token.completed_at)
            duration_seconds = max(
                0, int((completed - started).total_seconds())
            )
            duration_minutes = round(duration_seconds / 60.0, 1)

        return TokenActionResponse(
            token_id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            status=token.status,
            called_at=token.called_at,
            consultation_started_at=token.consultation_started_at,
            completed_at=token.completed_at,
            consultation_duration_seconds=duration_seconds,
            consultation_duration_minutes=duration_minutes,
            clinic_id=token.clinic_id,
            department_id=token.department_id,
            doctor_id=token.doctor_id,
            doctor_name=token.doctor.name if token.doctor else "Unknown",
            patient_name=token.patient.full_name if token.patient else "Unknown",
            patient_phone_masked=mask_phone_number(token.patient.phone_number)
            if token.patient
            else "",
            message=message,
        )

    @staticmethod
    def get_token_position(db: Session, token_id: uuid.UUID) -> QueuePositionResponse:
        """
        Calculates dynamic queue position and patients ahead for a specific token.
        Preserves isolation: strictly scoped by clinic_id, department_id, and token_date.
        Excludes COMPLETED and CANCELLED tokens.
        """
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )

        dept_name = token.department.name if token.department else ""
        dept_code = token.department.code if token.department else ""
        doc_name = token.doctor.name if token.doctor else ""

        # Terminal / Inactive states
        if token.status in ["COMPLETED", "CANCELLED"]:
            return QueuePositionResponse(
                token_id=token.id,
                token_number=token.token_number,
                sequence_number=token.sequence_number,
                status=token.status,
                queue_position=None,
                position_display="Not in queue",
                patients_ahead=0,
                department_name=dept_name,
                department_code=dept_code,
                doctor_name=doc_name,
                is_in_consultation=False,
            )

        if token.status == "IN_CONSULTATION":
            return QueuePositionResponse(
                token_id=token.id,
                token_number=token.token_number,
                sequence_number=token.sequence_number,
                status=token.status,
                queue_position=None,
                position_display="In consultation",
                patients_ahead=0,
                department_name=dept_name,
                department_code=dept_code,
                doctor_name=doc_name,
                is_in_consultation=True,
            )

        if token.status in ["CALLED", "READY"]:
            # Active in consultation check
            active_consultation = (
                db.query(QueueToken)
                .filter(
                    QueueToken.clinic_id == token.clinic_id,
                    QueueToken.department_id == token.department_id,
                    QueueToken.token_date == token.token_date,
                    QueueToken.status == "IN_CONSULTATION",
                )
                .first()
            )
            patients_ahead = 1 if active_consultation else 0
            display = "Called" if token.status == "CALLED" else "Ready"

            return QueuePositionResponse(
                token_id=token.id,
                token_number=token.token_number,
                sequence_number=token.sequence_number,
                status=token.status,
                queue_position=None,
                position_display=display,
                patients_ahead=patients_ahead,
                department_name=dept_name,
                department_code=dept_code,
                doctor_name=doc_name,
                is_in_consultation=False,
            )

        # Token is WAITING (or APPROACHING)
        # 1. Count active consultation ahead
        active_consultation_count = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status == "IN_CONSULTATION",
            )
            .scalar()
            or 0
        )

        # 2. Count called / ready patients ahead
        called_ready_count = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status.in_(["CALLED", "READY"]),
            )
            .scalar()
            or 0
        )

        # 3. Count waiting patients ahead (lower sequence_number)
        waiting_ahead_count = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status == "WAITING",
                QueueToken.sequence_number < token.sequence_number,
            )
            .scalar()
            or 0
        )

        total_patients_ahead = (
            active_consultation_count + called_ready_count + waiting_ahead_count
        )
        queue_pos = waiting_ahead_count + 1

        return QueuePositionResponse(
            token_id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            status=token.status,
            queue_position=queue_pos,
            position_display=str(queue_pos),
            patients_ahead=total_patients_ahead,
            department_name=dept_name,
            department_code=dept_code,
            doctor_name=doc_name,
            is_in_consultation=False,
        )

    @staticmethod
    def estimate_waiting_time(db: Session, token_id: uuid.UUID) -> WaitingTimeResponse:
        """
        Rule-based waiting-time estimation in minutes.
        Considers:
        - Doctor historical average duration (if >= MIN_HISTORICAL_SAMPLES_FOR_AVG), else DEFAULT_CONSULTATION_MINUTES.
        - Active consultation in progress and elapsed duration.
        - Patients ahead (called, ready, and waiting with lower sequence number).
        Guarantees non-negative waiting time.
        """
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )

        doc_name = token.doctor.name if token.doctor else "Assigned Doctor"

        # Terminal / Inactive states
        if token.status in ["COMPLETED", "CANCELLED"]:
            return WaitingTimeResponse(
                token_id=token.id,
                token_number=token.token_number,
                status=token.status,
                queue_position=None,
                patients_ahead=0,
                estimated_waiting_minutes=0,
                calculation_basis="DEFAULT_DURATION",
                consultation_duration_assumed_mins=settings.DEFAULT_CONSULTATION_MINUTES,
                doctor_name=doc_name,
                is_consultation_in_progress=False,
                message="Token is not active in queue.",
            )

        if token.status == "IN_CONSULTATION":
            return WaitingTimeResponse(
                token_id=token.id,
                token_number=token.token_number,
                status=token.status,
                queue_position=None,
                patients_ahead=0,
                estimated_waiting_minutes=0,
                calculation_basis="DEFAULT_DURATION",
                consultation_duration_assumed_mins=settings.DEFAULT_CONSULTATION_MINUTES,
                doctor_name=doc_name,
                is_consultation_in_progress=True,
                message="Patient is currently in consultation with the doctor.",
            )

        if token.status in ["CALLED", "READY"]:
            return WaitingTimeResponse(
                token_id=token.id,
                token_number=token.token_number,
                status=token.status,
                queue_position=None,
                patients_ahead=0,
                estimated_waiting_minutes=0,
                calculation_basis="DEFAULT_DURATION",
                consultation_duration_assumed_mins=settings.DEFAULT_CONSULTATION_MINUTES,
                doctor_name=doc_name,
                is_consultation_in_progress=False,
                message="Patient has been called. Please proceed immediately to the consultation room.",
            )

        # Token is WAITING
        # 1. Determine average consultation duration for the doctor
        completed_tokens = (
            db.query(QueueToken)
            .filter(
                QueueToken.doctor_id == token.doctor_id,
                QueueToken.status == "COMPLETED",
                QueueToken.consultation_started_at.isnot(None),
                QueueToken.completed_at.isnot(None),
            )
            .order_by(QueueToken.completed_at.desc())
            .limit(20)
            .all()
        )

        valid_durations = [
            (ensure_utc(t.completed_at) - ensure_utc(t.consultation_started_at)).total_seconds() / 60.0
            for t in completed_tokens
            if t.consultation_started_at and t.completed_at and (ensure_utc(t.completed_at) - ensure_utc(t.consultation_started_at)).total_seconds() > 0
        ]

        if len(valid_durations) >= settings.MIN_HISTORICAL_SAMPLES_FOR_AVG:
            avg_duration_mins = max(1, round(sum(valid_durations) / len(valid_durations)))
            calc_basis = "HISTORICAL_AVERAGE"
        else:
            avg_duration_mins = settings.DEFAULT_CONSULTATION_MINUTES
            calc_basis = "DEFAULT_DURATION"

        # 2. Check active consultation in progress for this doctor
        active_consultation = (
            db.query(QueueToken)
            .filter(
                QueueToken.doctor_id == token.doctor_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status == "IN_CONSULTATION",
            )
            .first()
        )
        is_in_progress = active_consultation is not None
        remaining_current_mins = 0

        if is_in_progress and active_consultation.consultation_started_at:
            started = ensure_utc(active_consultation.consultation_started_at)
            elapsed_mins = max(
                0,
                int(
                    (now_utc() - started).total_seconds()
                    / 60.0
                ),
            )
            # Remaining time for the current patient: at least 1 min if in progress
            remaining_current_mins = max(1, avg_duration_mins - elapsed_mins)

        # 3. Count patients ahead in the queue for this department and date
        called_ready_ahead = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status.in_(["CALLED", "READY"]),
            )
            .scalar()
            or 0
        )

        waiting_ahead = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status == "WAITING",
                QueueToken.sequence_number < token.sequence_number,
            )
            .scalar()
            or 0
        )

        total_patients_ahead = (
            (1 if is_in_progress else 0) + called_ready_ahead + waiting_ahead
        )
        queue_pos = waiting_ahead + 1

        # Calculate estimated waiting minutes
        estimated_minutes = (
            remaining_current_mins
            + (called_ready_ahead + waiting_ahead) * avg_duration_mins
        )
        estimated_minutes = max(0, int(estimated_minutes))

        message = (
            f"Estimated wait: ~{estimated_minutes} minutes with {total_patients_ahead} "
            f"patient(s) ahead (Basis: {calc_basis.lower().replace('_', ' ')})."
        )

        return WaitingTimeResponse(
            token_id=token.id,
            token_number=token.token_number,
            status=token.status,
            queue_position=queue_pos,
            patients_ahead=total_patients_ahead,
            estimated_waiting_minutes=estimated_minutes,
            calculation_basis=calc_basis,
            consultation_duration_assumed_mins=avg_duration_mins,
            doctor_name=doc_name,
            is_consultation_in_progress=is_in_progress,
            message=message,
        )

    @staticmethod
    def call_next_patient(
        db: Session, department_id: uuid.UUID
    ) -> CallNextResponse:
        """
        Concurrency-safe selection and calling of the next eligible patient in WAITING status.
        Uses PostgreSQL FOR UPDATE with SKIP LOCKED when running on PostgreSQL,
        preventing duplicate or conflicting calls under concurrent staff requests.
        Transitions token to CALLED and writes a QueueEvent audit entry.
        """
        department = (
            db.query(Department).filter(Department.id == department_id).first()
        )
        if not department:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Department with ID '{department_id}' not found.",
            )
        if not department.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Department is currently inactive.",
            )

        token_date = get_clinic_date(department.clinic.timezone)
        bind = db.get_bind()

        # Concurrency-safe query for the next WAITING patient ordered by sequence_number
        query = (
            db.query(QueueToken)
            .filter(
                QueueToken.clinic_id == department.clinic_id,
                QueueToken.department_id == department.id,
                QueueToken.token_date == token_date,
                QueueToken.status == "WAITING",
            )
            .order_by(QueueToken.sequence_number.asc())
        )

        if bind.dialect.name == "postgresql":
            # Concurrency-safe row-level lock
            query = query.with_for_update(skip_locked=True)

        next_token = query.first()

        if not next_token:
            return CallNextResponse(
                has_patient=False,
                called_token=None,
                message="Queue is empty. No eligible waiting patients in this department.",
                remaining_waiting_count=0,
            )

        now = now_utc()
        prev_status = next_token.status
        next_token.status = "CALLED"
        next_token.called_at = now
        next_token.updated_at = now

        # Create audit event
        event = QueueEvent(
            id=uuid.uuid4(),
            token_id=next_token.id,
            previous_status=prev_status,
            new_status="CALLED",
            event_type="PATIENT_CALLED",
            event_description=f"Patient called for consultation. Token: {next_token.token_number}.",
            created_at=now,
            created_by="STAFF",
        )
        db.add(event)
        db.commit()
        db.refresh(next_token)

        remaining_count = (
            db.query(func.count(QueueToken.id))
            .filter(
                QueueToken.clinic_id == department.clinic_id,
                QueueToken.department_id == department.id,
                QueueToken.token_date == token_date,
                QueueToken.status == "WAITING",
            )
            .scalar()
            or 0
        )

        action_resp = QueueEngineService._build_token_action_response(
            next_token,
            message=f"Token {next_token.token_number} called successfully.",
        )

        return CallNextResponse(
            has_patient=True,
            called_token=action_resp,
            message=f"Next patient called: {next_token.token_number}.",
            remaining_waiting_count=remaining_count,
        )

    @staticmethod
    def mark_patient_present(
        db: Session, token_id: uuid.UUID
    ) -> TokenActionResponse:
        """
        Marks a called patient as present at the consultation desk (CALLED -> READY).
        Validates token exists and is in CALLED status.
        Creates a QueueEvent audit entry.
        """
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )

        if token.status != "CALLED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot mark patient present. Patient must be in 'CALLED' status (current status: '{token.status}').",
            )

        now = now_utc()
        prev_status = token.status
        token.status = "READY"
        token.updated_at = now

        event = QueueEvent(
            id=uuid.uuid4(),
            token_id=token.id,
            previous_status=prev_status,
            new_status="READY",
            event_type="PATIENT_MARKED_PRESENT",
            event_description=f"Patient marked present at consultation desk. Token: {token.token_number}.",
            created_at=now,
            created_by="STAFF",
        )
        db.add(event)
        db.commit()
        db.refresh(token)

        return QueueEngineService._build_token_action_response(
            token,
            message=f"Patient {token.patient.full_name} marked present (READY).",
        )

    @staticmethod
    def start_consultation(
        db: Session, token_id: uuid.UUID
    ) -> TokenActionResponse:
        """
        Starts consultation for a ready patient (READY -> IN_CONSULTATION).
        Enforces:
        - Patient must be in READY status.
        - Only one active consultation permitted per doctor at a time.
        - Records consultation start timestamp and QueueEvent audit entry.
        """
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )

        if token.status != "READY":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot start consultation. Patient must be in 'READY' status (current status: '{token.status}').",
            )

        # Enforce single active consultation constraint per doctor
        active_consultation = (
            db.query(QueueToken)
            .filter(
                QueueToken.doctor_id == token.doctor_id,
                QueueToken.token_date == token.token_date,
                QueueToken.status == "IN_CONSULTATION",
                QueueToken.id != token.id,
            )
            .first()
        )

        if active_consultation:
            doc_name = token.doctor.name if token.doctor else "Doctor"
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Doctor '{doc_name}' already has an active consultation in progress (Token: {active_consultation.token_number}). Please complete it before starting a new one.",
            )

        now = now_utc()
        prev_status = token.status
        token.status = "IN_CONSULTATION"
        token.consultation_started_at = now
        token.updated_at = now

        event = QueueEvent(
            id=uuid.uuid4(),
            token_id=token.id,
            previous_status=prev_status,
            new_status="IN_CONSULTATION",
            event_type="CONSULTATION_STARTED",
            event_description=f"Consultation started with Dr. {token.doctor.name if token.doctor else 'Doctor'}. Token: {token.token_number}.",
            created_at=now,
            created_by="STAFF",
        )
        db.add(event)
        db.commit()
        db.refresh(token)

        return QueueEngineService._build_token_action_response(
            token,
            message=f"Consultation started for token {token.token_number}.",
        )

    @staticmethod
    def complete_consultation(
        db: Session, token_id: uuid.UUID
    ) -> TokenActionResponse:
        """
        Completes an in-progress consultation (IN_CONSULTATION -> COMPLETED).
        Calculates and records actual consultation duration in seconds and minutes.
        Creates a QueueEvent audit entry.
        """
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )

        if token.status != "IN_CONSULTATION":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot complete consultation. Token must be in 'IN_CONSULTATION' status (current status: '{token.status}').",
            )

        if not token.consultation_started_at:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Consultation start timestamp is missing.",
            )

        now = now_utc()
        started_at = ensure_utc(token.consultation_started_at)
        duration_seconds = max(
            0, int((now - started_at).total_seconds())
        )
        duration_minutes = round(duration_seconds / 60.0, 1)

        prev_status = token.status
        token.status = "COMPLETED"
        token.completed_at = now
        token.updated_at = now

        event = QueueEvent(
            id=uuid.uuid4(),
            token_id=token.id,
            previous_status=prev_status,
            new_status="COMPLETED",
            event_type="CONSULTATION_COMPLETED",
            event_description=f"Consultation completed. Duration: {duration_minutes} minutes ({duration_seconds} seconds).",
            created_at=now,
            created_by="STAFF",
        )
        db.add(event)
        db.commit()
        db.refresh(token)

        return QueueEngineService._build_token_action_response(
            token,
            message=f"Consultation completed for token {token.token_number}.",
            duration_seconds=duration_seconds,
            duration_minutes=duration_minutes,
        )

    @staticmethod
    def get_department_queue(
        db: Session,
        department_id: uuid.UUID,
        target_date: Optional[date] = None,
    ) -> DepartmentQueueResponse:
        """
        Retrieves real-time queue status summary for a department.
        Includes total counts by status, currently active consultation/called/ready tokens,
        and ordered waiting patients with dynamic queue positions and patients ahead.
        """
        department = (
            db.query(Department).filter(Department.id == department_id).first()
        )
        if not department:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Department with ID '{department_id}' not found.",
            )

        if target_date is None:
            target_date = get_clinic_date(department.clinic.timezone)

        # Retrieve all tokens for this department on the target date ordered by sequence_number
        tokens = (
            db.query(QueueToken)
            .filter(
                QueueToken.clinic_id == department.clinic_id,
                QueueToken.department_id == department.id,
                QueueToken.token_date == target_date,
            )
            .order_by(QueueToken.sequence_number.asc())
            .all()
        )

        total_registered = len(tokens)
        waiting_tokens = [t for t in tokens if t.status == "WAITING"]
        called_tokens = [t for t in tokens if t.status == "CALLED"]
        ready_tokens = [t for t in tokens if t.status == "READY"]
        in_consultation_tokens = [
            t for t in tokens if t.status == "IN_CONSULTATION"
        ]
        completed_tokens = [t for t in tokens if t.status == "COMPLETED"]
        cancelled_tokens = [t for t in tokens if t.status == "CANCELLED"]

        # Current active slots
        current_consultation_token = (
            in_consultation_tokens[-1] if in_consultation_tokens else None
        )
        current_called_token = called_tokens[-1] if called_tokens else None
        current_ready_token = ready_tokens[-1] if ready_tokens else None

        def _to_patient_item(
            t: QueueToken, pos: Optional[int], ahead: int
        ) -> QueuePatientItem:
            return QueuePatientItem(
                token_id=t.id,
                token_number=t.token_number,
                sequence_number=t.sequence_number,
                status=t.status,
                queue_position=pos,
                patients_ahead=ahead,
                registration_time=t.registration_time,
                patient_name=t.patient.full_name if t.patient else "Unknown",
                patient_phone_masked=mask_phone_number(t.patient.phone_number)
                if t.patient
                else "",
            )

        curr_consult_item = (
            _to_patient_item(current_consultation_token, None, 0)
            if current_consultation_token
            else None
        )
        curr_called_item = (
            _to_patient_item(
                current_called_token,
                None,
                1 if current_consultation_token else 0,
            )
            if current_called_token
            else None
        )
        curr_ready_item = (
            _to_patient_item(
                current_ready_token,
                None,
                1 if current_consultation_token else 0,
            )
            if current_ready_token
            else None
        )

        # Build waiting patients list with positions
        base_ahead = (1 if current_consultation_token else 0) + len(
            called_tokens
        ) + len(ready_tokens)
        waiting_patient_items: List[QueuePatientItem] = []

        for idx, t in enumerate(waiting_tokens):
            item = _to_patient_item(t, pos=idx + 1, ahead=base_ahead + idx)
            waiting_patient_items.append(item)

        return DepartmentQueueResponse(
            department_id=department.id,
            department_name=department.name,
            department_code=department.code,
            clinic_id=department.clinic_id,
            clinic_name=department.clinic.name,
            token_date=target_date,
            total_registered=total_registered,
            waiting_count=len(waiting_tokens),
            called_count=len(called_tokens),
            ready_count=len(ready_tokens),
            in_consultation_count=len(in_consultation_tokens),
            completed_count=len(completed_tokens),
            cancelled_count=len(cancelled_tokens),
            current_consultation=curr_consult_item,
            current_called=curr_called_item,
            current_ready=curr_ready_item,
            waiting_patients=waiting_patient_items,
            last_updated_at=now_utc(),
        )
