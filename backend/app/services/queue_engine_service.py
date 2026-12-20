from __future__ import annotations
import re
import threading
import uuid
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload
from fastapi import HTTPException, status

from app.config import settings
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.operations import DoctorAvailabilityHistory, OperationalSetting
from app.models.queue import QueueEvent, QueueToken
from app.models.staff import StaffUser
from app.schemas.doctor import DoctorResponse
from app.schemas.operations import (
    DoctorAvailabilityHistoryItem,
    OperationalSettingsResponse,
    OperationalSettingsUpdateRequest,
)
from app.schemas.queue import (
    CallNextResponse,
    DepartmentQueueResponse,
    QueuePatientItem,
    QueuePauseResponse,
    QueuePositionResponse,
    TokenActionResponse,
    TokenTrackingSummaryResponse,
    WaitingTimeResponse,
)
from app.services.audit_service import AuditService
from app.services.notification_service import NotificationService
from app.services.token_service import TokenService
from app.utils.phone import mask_phone_number
from app.utils.timezone import ensure_utc, get_clinic_date, now_utc


_sqlite_call_next_lock = threading.Lock()
_sqlite_consult_lock = threading.Lock()

VALID_DOCTOR_STATUSES = ("AVAILABLE", "DELAYED", "UNAVAILABLE", "ON_BREAK")
BLOCKED_FOR_NEW_CONSULT_STATUSES = ("UNAVAILABLE", "ON_BREAK")
CANCELLABLE_STATUSES = ("WAITING", "APPROACHING", "CALLED", "READY", "MISSED", "ON_HOLD")
PRIORITY_ELIGIBLE_STATUSES = ("WAITING", "APPROACHING", "CALLED", "READY")
ACTIVE_IN_QUEUE_STATUSES = ("WAITING", "APPROACHING", "CALLED", "READY", "IN_CONSULTATION")


class QueueEngineService:
    """
    Core Queue Management & Resilience Engine (Checkpoints 3 & 4):
    - Priority + deterministic FIFO ordering & batched N+1-free query pipeline
    - Blocks Call Next & Start Consultation when doctor is UNAVAILABLE or ON_BREAK (N1)
    - Live grace expiry countdown & duplicate missed-turn guard (N7)
    - Doctor-aware & pause-aware waiting estimation (N8)
    - Standardized immutable audit trail metadata (N14)
    """

    @staticmethod
    def _priority_fifo_key(token: QueueToken) -> Tuple[int, datetime, int]:
        priority = int(getattr(token, "priority_level", 0) or 0)
        entered = ensure_utc(token.queue_entered_at or token.registration_time) or now_utc()
        return (-priority, entered, int(token.sequence_number))

    @staticmethod
    def _sort_key_called_or_ready(token: QueueToken) -> Tuple[int, datetime, int]:
        priority = int(getattr(token, "priority_level", 0) or 0)
        called = ensure_utc(token.called_at or token.registration_time) or now_utc()
        return (-priority, called, int(token.sequence_number))

    @staticmethod
    def _get_effective_settings(
        db: Session,
        clinic_id: Optional[uuid.UUID] = None,
        department_id: Optional[uuid.UUID] = None,
        department_obj: Optional[Department] = None,
    ) -> Dict[str, object]:
        row = None
        if clinic_id and department_id:
            row = (
                db.query(OperationalSetting)
                .filter(
                    OperationalSetting.clinic_id == clinic_id,
                    OperationalSetting.department_id == department_id,
                )
                .first()
            )
        if row is None:
            row = db.query(OperationalSetting).order_by(OperationalSetting.created_at.asc()).first()

        dept_grace = None
        if department_obj is not None and department_obj.grace_period_minutes:
            dept_grace = int(department_obj.grace_period_minutes)
        elif department_id:
            dept_obj = db.query(Department).filter(Department.id == department_id).first()
            if dept_obj and dept_obj.grace_period_minutes:
                dept_grace = int(dept_obj.grace_period_minutes)

        return {
            "row": row,
            "grace_period_minutes": int(row.grace_period_minutes)
            if row
            else (dept_grace or settings.DEFAULT_GRACE_PERIOD_MINUTES),
            "approaching_threshold": int(row.approaching_threshold)
            if row
            else settings.APPROACHING_THRESHOLD_POSITIONS,
            "default_consultation_minutes": int(row.default_consultation_minutes)
            if row
            else settings.DEFAULT_CONSULTATION_MINUTES,
            "simulate_whatsapp_failure": bool(row.simulate_whatsapp_failure) if row else False,
        }

    @staticmethod
    def _get_active_department_tokens(
        db: Session,
        clinic_id: uuid.UUID,
        department_id: uuid.UUID,
        token_date: date,
    ) -> List[QueueToken]:
        """Single query loading all active tokens for a clinic/dept/date cleanly."""
        return (
            db.query(QueueToken)
            .filter(
                QueueToken.clinic_id == clinic_id,
                QueueToken.department_id == department_id,
                QueueToken.token_date == token_date,
                QueueToken.status.in_(ACTIVE_IN_QUEUE_STATUSES),
            )
            .all()
        )

    @staticmethod
    def _get_waiting_tokens_ordered(
        db: Session,
        clinic_id: uuid.UUID,
        department_id: uuid.UUID,
        token_date: date,
    ) -> List[QueueToken]:
        tokens = (
            db.query(QueueToken)
            .options(
                joinedload(QueueToken.patient),
                joinedload(QueueToken.clinic),
                joinedload(QueueToken.department),
                joinedload(QueueToken.doctor),
            )
            .filter(
                QueueToken.clinic_id == clinic_id,
                QueueToken.department_id == department_id,
                QueueToken.token_date == token_date,
                QueueToken.status == "WAITING",
            )
            .all()
        )
        return sorted(tokens, key=QueueEngineService._priority_fifo_key)

    @staticmethod
    def _has_active_consultation(
        db: Session,
        clinic_id: uuid.UUID,
        department_id: uuid.UUID,
        doctor_id: uuid.UUID,
        token_date: date,
    ) -> Optional[QueueToken]:
        return (
            db.query(QueueToken)
            .filter(
                QueueToken.clinic_id == clinic_id,
                QueueToken.department_id == department_id,
                QueueToken.doctor_id == doctor_id,
                QueueToken.token_date == token_date,
                QueueToken.status == "IN_CONSULTATION",
            )
            .first()
        )

    @staticmethod
    def _get_average_consult_duration_minutes(
        db: Session, doctor_id: uuid.UUID, default_minutes_override: Optional[int] = None
    ) -> Tuple[int, str]:
        completed_rows = (
            db.query(QueueToken.consultation_started_at, QueueToken.completed_at)
            .filter(
                QueueToken.doctor_id == doctor_id,
                QueueToken.status == "COMPLETED",
                QueueToken.consultation_started_at.isnot(None),
                QueueToken.completed_at.isnot(None),
            )
            .order_by(QueueToken.completed_at.desc())
            .limit(20)
            .all()
        )

        durations: List[float] = []
        for started_raw, completed_raw in completed_rows:
            started = ensure_utc(started_raw)
            completed = ensure_utc(completed_raw)
            if started and completed and completed > started:
                mins = (completed - started).total_seconds() / 60.0
                if 1.0 <= mins <= 180.0:
                    durations.append(mins)

        if len(durations) >= settings.MIN_HISTORICAL_SAMPLES_FOR_AVG:
            avg = round(sum(durations) / len(durations))
            return max(1, int(avg)), "HISTORICAL_AVERAGE"

        fallback = default_minutes_override or settings.DEFAULT_CONSULTATION_MINUTES
        return int(fallback), "DEFAULT_DURATION"

    @staticmethod
    def _record_event(
        db: Session,
        *,
        token: QueueToken,
        previous_status: Optional[str],
        new_status: str,
        event_type: str,
        description: str,
        actor: Optional[StaffUser] = None,
        reason: Optional[str] = None,
        created_by_label: str = "STAFF",
    ) -> QueueEvent:
        now = now_utc()
        ev = QueueEvent(
            id=uuid.uuid4(),
            token_id=token.id,
            previous_status=previous_status,
            new_status=new_status,
            event_type=event_type,
            event_description=description,
            reason=reason,
            staff_user_id=actor.id if actor else None,
            created_at=now,
            created_by=actor.username if actor else created_by_label,
        )
        db.add(ev)
        return ev

    @staticmethod
    def _build_action_response(
        token: QueueToken, previous_status: Optional[str], message: str
    ) -> TokenActionResponse:
        dur_secs: Optional[int] = None
        dur_mins: Optional[float] = None
        if token.consultation_started_at and token.completed_at:
            started = ensure_utc(token.consultation_started_at)
            ended = ensure_utc(token.completed_at)
            if started and ended and ended >= started:
                dur_secs = int((ended - started).total_seconds())
                dur_mins = round(dur_secs / 60.0, 2)

        return TokenActionResponse(
            token_id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            status=token.status,
            previous_status=previous_status,
            priority_level=int(getattr(token, "priority_level", 0) or 0),
            called_at=token.called_at,
            consultation_started_at=token.consultation_started_at,
            completed_at=token.completed_at,
            missed_at=token.missed_at,
            cancelled_at=token.cancelled_at,
            reentered_at=token.reentered_at,
            consultation_duration_seconds=dur_secs,
            consultation_duration_minutes=dur_mins,
            clinic_id=token.clinic_id,
            department_id=token.department_id,
            doctor_id=token.doctor_id,
            doctor_name=token.doctor.name if token.doctor else "Assigned Doctor",
            patient_name=token.patient.full_name if token.patient else "Patient",
            patient_phone_masked=mask_phone_number(
                token.patient.phone_number if token.patient else ""
            ),
            message=message,
        )

    @staticmethod
    def _serialize_patient_item(
        token: QueueToken,
        *,
        queue_position: Optional[int],
        patients_ahead: int,
        estimated_wait: Optional[int],
        grace_minutes: int,
        now_ts: Optional[datetime] = None,
    ) -> QueuePatientItem:
        ref_now = now_ts or now_utc()
        called_utc = ensure_utc(token.called_at) if token.called_at else None
        grace_expires = (
            called_utc + timedelta(minutes=grace_minutes) if called_utc is not None else None
        )

        is_grace_expired = False
        grace_remaining_seconds: Optional[int] = None
        grace_overdue_seconds = 0

        if token.status == "CALLED" and grace_expires is not None:
            diff = int((grace_expires - ref_now).total_seconds())
            if diff <= 0:
                is_grace_expired = True
                grace_remaining_seconds = 0
                grace_overdue_seconds = abs(diff)
            else:
                grace_remaining_seconds = diff

        return QueuePatientItem(
            token_id=token.id,
            token_number=token.token_number,
            sequence_number=token.sequence_number,
            status=token.status,
            priority_level=int(getattr(token, "priority_level", 0) or 0),
            priority_reason=getattr(token, "priority_reason", None),
            priority_assigned_at=getattr(token, "priority_assigned_at", None),
            queue_position=queue_position,
            patients_ahead=patients_ahead,
            registration_time=token.registration_time,
            queue_entered_at=token.queue_entered_at,
            called_at=token.called_at,
            grace_expires_at=grace_expires,
            is_grace_expired=is_grace_expired,
            grace_remaining_seconds=grace_remaining_seconds,
            grace_overdue_seconds=grace_overdue_seconds,
            missed_at=token.missed_at,
            cancelled_at=token.cancelled_at,
            cancellation_reason=token.cancellation_reason,
            reentered_at=token.reentered_at,
            patient_name=token.patient.full_name if token.patient else "Patient",
            patient_phone_masked=mask_phone_number(
                token.patient.phone_number if token.patient else ""
            ),
            estimated_waiting_minutes=estimated_wait,
        )

    @staticmethod
    def _get_token_or_404(db: Session, token_id: uuid.UUID) -> QueueToken:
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
        return token

    @staticmethod
    def _get_department_or_404(db: Session, department_id: uuid.UUID) -> Department:
        dept = (
            db.query(Department)
            .options(joinedload(Department.clinic), joinedload(Department.doctors))
            .filter(Department.id == department_id)
            .first()
        )
        if not dept:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested hospital department was not found.",
            )
        return dept

    @staticmethod
    def _notify_approaching_waiting_patients(
        db: Session,
        clinic_id: uuid.UUID,
        department_id: uuid.UUID,
        token_date: date,
        approaching_threshold: int,
    ) -> None:
        waiting = QueueEngineService._get_waiting_tokens_ordered(
            db, clinic_id, department_id, token_date
        )
        for idx, wt in enumerate(waiting):
            if idx < approaching_threshold:
                entered_marker = (
                    (wt.queue_entered_at or wt.registration_time).isoformat()
                    if (wt.queue_entered_at or wt.registration_time)
                    else str(wt.sequence_number)
                )
                NotificationService.dispatch_token_notification(
                    db,
                    token=wt,
                    message_type="TURN_APPROACHING",
                    idempotency_key=f"{wt.id}:TURN_APPROACHING:{entered_marker}",
                )

    # -----------------------------------------------------------------------
    # Batched Queue Position & Waiting Time Calculation (N2 + N8)
    # -----------------------------------------------------------------------

    @staticmethod
    def _compute_position_from_snapshot(
        token: QueueToken,
        active_tokens: List[QueueToken],
    ) -> Tuple[QueuePositionResponse, Optional[QueueToken]]:
        clinic_tz = token.clinic.timezone if token.clinic else "Asia/Kolkata"
        today_clinic_date = get_clinic_date(clinic_tz)

        in_consult_tokens = [
            t for t in active_tokens if t.status == "IN_CONSULTATION" and t.doctor_id == token.doctor_id
        ]
        active_consult = in_consult_tokens[0] if in_consult_tokens else None
        is_consult_active = active_consult is not None

        if token.status == "IN_CONSULTATION":
            return (
                QueuePositionResponse(
                    token_id=token.id,
                    token_number=token.token_number,
                    sequence_number=token.sequence_number,
                    status=token.status,
                    priority_level=int(getattr(token, "priority_level", 0) or 0),
                    queue_position=None,
                    position_display="In consultation",
                    patients_ahead=0,
                    department_name=token.department.name,
                    department_code=token.department.code,
                    doctor_name=token.doctor.name,
                    is_in_consultation=True,
                    is_consultation_in_progress=True,
                ),
                active_consult,
            )

        if token.status in ("COMPLETED", "CANCELLED", "MISSED") or token.token_date < today_clinic_date:
            label = "Missed" if token.status == "MISSED" else "Not in queue"
            return (
                QueuePositionResponse(
                    token_id=token.id,
                    token_number=token.token_number,
                    sequence_number=token.sequence_number,
                    status=token.status,
                    priority_level=int(getattr(token, "priority_level", 0) or 0),
                    queue_position=None,
                    position_display=label,
                    patients_ahead=0,
                    department_name=token.department.name,
                    department_code=token.department.code,
                    doctor_name=token.doctor.name,
                    is_in_consultation=False,
                    is_consultation_in_progress=is_consult_active,
                ),
                active_consult,
            )

        ready_tokens = sorted(
            [t for t in active_tokens if t.status == "READY"],
            key=QueueEngineService._sort_key_called_or_ready,
        )
        called_tokens = sorted(
            [t for t in active_tokens if t.status == "CALLED"],
            key=QueueEngineService._sort_key_called_or_ready,
        )

        if token.status == "READY":
            idx_ready = next((i for i, t in enumerate(ready_tokens) if t.id == token.id), 0)
            return (
                QueuePositionResponse(
                    token_id=token.id,
                    token_number=token.token_number,
                    sequence_number=token.sequence_number,
                    status=token.status,
                    priority_level=int(getattr(token, "priority_level", 0) or 0),
                    queue_position=None,
                    position_display="Ready",
                    patients_ahead=idx_ready,
                    department_name=token.department.name,
                    department_code=token.department.code,
                    doctor_name=token.doctor.name,
                    is_in_consultation=False,
                    is_consultation_in_progress=is_consult_active,
                ),
                active_consult,
            )

        if token.status == "CALLED":
            idx_called = next((i for i, t in enumerate(called_tokens) if t.id == token.id), 0)
            ahead_of_called = len(ready_tokens) + idx_called
            return (
                QueuePositionResponse(
                    token_id=token.id,
                    token_number=token.token_number,
                    sequence_number=token.sequence_number,
                    status=token.status,
                    priority_level=int(getattr(token, "priority_level", 0) or 0),
                    queue_position=None,
                    position_display="Called",
                    patients_ahead=ahead_of_called,
                    department_name=token.department.name,
                    department_code=token.department.code,
                    doctor_name=token.doctor.name,
                    is_in_consultation=False,
                    is_consultation_in_progress=is_consult_active,
                ),
                active_consult,
            )

        waiting_list = sorted(
            [t for t in active_tokens if t.status == "WAITING"],
            key=QueueEngineService._priority_fifo_key,
        )
        waiting_index = next((i for i, item in enumerate(waiting_list) if item.id == token.id), None)

        if waiting_index is None:
            return (
                QueuePositionResponse(
                    token_id=token.id,
                    token_number=token.token_number,
                    sequence_number=token.sequence_number,
                    status=token.status,
                    priority_level=int(getattr(token, "priority_level", 0) or 0),
                    queue_position=None,
                    position_display="Not in queue",
                    patients_ahead=0,
                    department_name=token.department.name,
                    department_code=token.department.code,
                    doctor_name=token.doctor.name,
                    is_in_consultation=False,
                    is_consultation_in_progress=is_consult_active,
                ),
                active_consult,
            )

        ahead = len(ready_tokens) + len(called_tokens) + waiting_index
        position = ahead + 1
        return (
            QueuePositionResponse(
                token_id=token.id,
                token_number=token.token_number,
                sequence_number=token.sequence_number,
                status=token.status,
                priority_level=int(getattr(token, "priority_level", 0) or 0),
                queue_position=position,
                position_display=str(position),
                patients_ahead=ahead,
                department_name=token.department.name,
                department_code=token.department.code,
                doctor_name=token.doctor.name,
                is_in_consultation=False,
                is_consultation_in_progress=is_consult_active,
            ),
            active_consult,
        )

    @staticmethod
    def get_token_position(db: Session, token_id: uuid.UUID) -> QueuePositionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        active_tokens = QueueEngineService._get_active_department_tokens(
            db, token.clinic_id, token.department_id, token.token_date
        )
        pos_info, _ = QueueEngineService._compute_position_from_snapshot(token, active_tokens)
        return pos_info

    @staticmethod
    def _build_waiting_time_response(
        db: Session,
        token: QueueToken,
        *,
        pos_info: Optional[QueuePositionResponse] = None,
        active_consult: Optional[QueueToken] = None,
        eff_settings: Optional[Dict[str, object]] = None,
    ) -> WaitingTimeResponse:
        if pos_info is None:
            active_tokens = QueueEngineService._get_active_department_tokens(
                db, token.clinic_id, token.department_id, token.token_date
            )
            pos_info, active_consult = QueueEngineService._compute_position_from_snapshot(
                token, active_tokens
            )

        if eff_settings is None:
            eff_settings = QueueEngineService._get_effective_settings(
                db, token.clinic_id, token.department_id, department_obj=token.department
            )

        avg_mins, basis = QueueEngineService._get_average_consult_duration_minutes(
            db,
            token.doctor_id,
            default_minutes_override=int(eff_settings["default_consultation_minutes"]),
        )
        is_consulting = active_consult is not None

        doctor = token.doctor
        dept = token.department
        doc_status = getattr(doctor, "availability_status", "AVAILABLE") if doctor else "AVAILABLE"
        is_paused = bool(getattr(dept, "is_queue_paused", False)) if dept else False
        delay_buffer = (
            int(doctor.estimated_delay_minutes or 0)
            if doctor and doc_status == "DELAYED" and doctor.estimated_delay_minutes
            else 0
        )

        if token.status in ("CALLED", "READY", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "MISSED"):
            msg = (
                "Consultation completed."
                if token.status == "COMPLETED"
                else (
                    "Token cancelled."
                    if token.status == "CANCELLED"
                    else (
                        "Turn marked missed. Please contact reception for late re-entry."
                        if token.status == "MISSED"
                        else "Your turn is active or immediate. Please proceed calmly to the desk."
                    )
                )
            )
            return WaitingTimeResponse(
                token_id=token.id,
                token_number=token.token_number,
                status=token.status,
                priority_level=int(getattr(token, "priority_level", 0) or 0),
                queue_position=pos_info.queue_position,
                patients_ahead=pos_info.patients_ahead,
                estimated_waiting_minutes=0,
                estimate_available=True,
                availability_note=None,
                calculation_basis=basis,
                consultation_duration_assumed_mins=avg_mins,
                doctor_name=doctor.name,
                doctor_availability_status=doc_status,
                doctor_delay_minutes_added=0,
                is_consultation_in_progress=is_consulting,
                message=msg,
            )

        # N8: When doctor is UNAVAILABLE / ON_BREAK or queue is paused, do NOT display misleading numeric ETA
        if is_paused or doc_status in BLOCKED_FOR_NEW_CONSULT_STATUSES:
            note = (
                f"Queue is paused{f' ({dept.pause_reason})' if dept and dept.pause_reason else ''}. "
                "Estimated waiting time will resume when clinical queue restarts."
                if is_paused
                else (
                    f"{doctor.name} is temporarily {doc_status.lower().replace('_', ' ')}"
                    f"{f' ({doctor.availability_reason})' if doctor and doctor.availability_reason else ''}. "
                    "Estimated waiting time is paused until the doctor returns."
                )
            )
            return WaitingTimeResponse(
                token_id=token.id,
                token_number=token.token_number,
                status=token.status,
                priority_level=int(getattr(token, "priority_level", 0) or 0),
                queue_position=pos_info.queue_position,
                patients_ahead=pos_info.patients_ahead,
                estimated_waiting_minutes=None,
                estimate_available=False,
                availability_note=note,
                calculation_basis="UNAVAILABLE_PAUSED",
                consultation_duration_assumed_mins=avg_mins,
                doctor_name=doctor.name,
                doctor_availability_status=doc_status,
                doctor_delay_minutes_added=0,
                is_consultation_in_progress=is_consulting,
                message=note,
            )

        ahead = pos_info.patients_ahead
        est = ahead * avg_mins

        if is_consulting and active_consult and active_consult.consultation_started_at:
            started_utc = ensure_utc(active_consult.consultation_started_at)
            elapsed_mins = max(0.0, (now_utc() - started_utc).total_seconds() / 60.0)
            remaining_active = max(1, round(avg_mins - elapsed_mins))
            est += remaining_active
        elif is_consulting:
            est += max(1, round(avg_mins / 2))

        if delay_buffer > 0:
            est += delay_buffer

        est = max(0, int(est))
        delay_note = (
            f"Includes ~{delay_buffer} min announced doctor delay."
            if delay_buffer > 0
            else None
        )
        if ahead == 0 and not is_consulting and delay_buffer == 0:
            msg = "You are first in the waiting queue. Please stay near the waiting area."
        else:
            msg = (
                f"Approximate estimate: ~{est} mins ({ahead} patient(s) ahead). "
                "Please remain in or near the hospital waiting area."
            )

        return WaitingTimeResponse(
            token_id=token.id,
            token_number=token.token_number,
            status=token.status,
            priority_level=int(getattr(token, "priority_level", 0) or 0),
            queue_position=pos_info.queue_position,
            patients_ahead=ahead,
            estimated_waiting_minutes=est,
            estimate_available=True,
            availability_note=delay_note,
            calculation_basis=basis,
            consultation_duration_assumed_mins=avg_mins,
            doctor_name=doctor.name,
            doctor_availability_status=doc_status,
            doctor_delay_minutes_added=delay_buffer,
            is_consultation_in_progress=is_consulting,
            message=msg,
        )

    @staticmethod
    def estimate_waiting_time(db: Session, token_id: uuid.UUID) -> WaitingTimeResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        return QueueEngineService._build_waiting_time_response(db, token)

    @staticmethod
    def _build_tracking_summary(db: Session, token: QueueToken) -> TokenTrackingSummaryResponse:
        """
        Consolidated tracking summary using <=4 eager queries total (N2 fix).
        Eliminates previous ~10+ sequential database roundtrips.
        """
        token_detail = TokenService._serialize_token_detail(token)
        active_tokens = QueueEngineService._get_active_department_tokens(
            db, token.clinic_id, token.department_id, token.token_date
        )
        pos_info, active_consult = QueueEngineService._compute_position_from_snapshot(
            token, active_tokens
        )
        eff_settings = QueueEngineService._get_effective_settings(
            db, token.clinic_id, token.department_id, department_obj=token.department
        )
        wait_info = QueueEngineService._build_waiting_time_response(
            db,
            token,
            pos_info=pos_info,
            active_consult=active_consult,
            eff_settings=eff_settings,
        )
        dept = token.department
        doc = token.doctor
        return TokenTrackingSummaryResponse(
            token=token_detail,
            position=pos_info,
            waiting_time=wait_info,
            preferred_language=token.patient.preferred_language if token.patient else "en",
            is_queue_paused=bool(dept.is_queue_paused) if dept else False,
            pause_reason=dept.pause_reason if dept else None,
            doctor_availability_status=doc.availability_status if doc else "AVAILABLE",
            doctor_estimated_delay_minutes=doc.estimated_delay_minutes if doc else None,
            doctor_availability_reason=doc.availability_reason if doc else None,
            grace_period_minutes=int(eff_settings["grace_period_minutes"]),
        )

    @staticmethod
    def get_token_tracking_summary(
        db: Session, token_id: uuid.UUID
    ) -> TokenTrackingSummaryResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        return QueueEngineService._build_tracking_summary(db, token)

    @staticmethod
    def lookup_token_tracking(
        db: Session,
        token_number: str,
        clinic_id: Optional[uuid.UUID] = None,
        department_id: Optional[uuid.UUID] = None,
        target_date: Optional[date] = None,
    ) -> TokenTrackingSummaryResponse:
        cleaned = (token_number or "").strip().upper()
        if not cleaned or not re.match(r"^[A-Z0-9-]{2,50}$", cleaned):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Please enter a valid token number such as GM-001 (letters, numbers, hyphen only).",
            )

        query = (
            db.query(QueueToken)
            .options(
                joinedload(QueueToken.clinic),
                joinedload(QueueToken.department),
                joinedload(QueueToken.doctor),
                joinedload(QueueToken.patient),
            )
            .filter(func.upper(QueueToken.token_number) == cleaned)
        )
        if clinic_id:
            query = query.filter(QueueToken.clinic_id == clinic_id)
        if department_id:
            query = query.filter(QueueToken.department_id == department_id)
        if target_date:
            query = query.filter(QueueToken.token_date == target_date)

        token = query.order_by(QueueToken.token_date.desc(), QueueToken.created_at.desc()).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Queue token '{cleaned}' was not found.",
            )

        return QueueEngineService._build_tracking_summary(db, token)

    # -----------------------------------------------------------------------
    # Department Queue Overview (Eager Loaded, Zero N+1)
    # -----------------------------------------------------------------------

    @staticmethod
    def get_department_queue(
        db: Session, department_id: uuid.UUID, target_date: Optional[date] = None
    ) -> DepartmentQueueResponse:
        dept = QueueEngineService._get_department_or_404(db, department_id)
        clinic = dept.clinic
        resolved_date = target_date or get_clinic_date(clinic.timezone if clinic else "Asia/Kolkata")
        eff_settings = QueueEngineService._get_effective_settings(
            db, clinic.id, dept.id, department_obj=dept
        )
        grace_mins = int(eff_settings["grace_period_minutes"])
        now_ts = now_utc()

        # Single eager query loads patient & doctor per token (eliminates N+1!)
        tokens = (
            db.query(QueueToken)
            .options(
                joinedload(QueueToken.patient),
                joinedload(QueueToken.doctor),
            )
            .filter(
                QueueToken.clinic_id == clinic.id,
                QueueToken.department_id == dept.id,
                QueueToken.token_date == resolved_date,
            )
            .order_by(QueueToken.sequence_number.asc())
            .all()
        )

        waiting_tokens = sorted(
            [t for t in tokens if t.status == "WAITING"],
            key=QueueEngineService._priority_fifo_key,
        )
        called_tokens = sorted(
            [t for t in tokens if t.status == "CALLED"],
            key=QueueEngineService._sort_key_called_or_ready,
        )
        ready_tokens = sorted(
            [t for t in tokens if t.status == "READY"],
            key=QueueEngineService._sort_key_called_or_ready,
        )
        in_consult_tokens = sorted(
            [t for t in tokens if t.status == "IN_CONSULTATION"],
            key=lambda t: t.sequence_number,
        )
        completed_tokens = [t for t in tokens if t.status == "COMPLETED"]
        cancelled_tokens = [t for t in tokens if t.status == "CANCELLED"]
        missed_tokens = sorted(
            [t for t in tokens if t.status == "MISSED"],
            key=lambda t: ensure_utc(t.missed_at or t.updated_at or t.registration_time) or now_ts,
            reverse=True,
        )

        current_consultation_item = None
        if in_consult_tokens:
            current_consultation_item = QueueEngineService._serialize_patient_item(
                in_consult_tokens[0],
                queue_position=None,
                patients_ahead=0,
                estimated_wait=0,
                grace_minutes=grace_mins,
                now_ts=now_ts,
            )

        called_patient_items = [
            QueueEngineService._serialize_patient_item(
                ct,
                queue_position=None,
                patients_ahead=len(ready_tokens) + idx,
                estimated_wait=0,
                grace_minutes=grace_mins,
                now_ts=now_ts,
            )
            for idx, ct in enumerate(called_tokens)
        ]

        ready_patient_items = [
            QueueEngineService._serialize_patient_item(
                rt,
                queue_position=None,
                patients_ahead=idx,
                estimated_wait=0,
                grace_minutes=grace_mins,
                now_ts=now_ts,
            )
            for idx, rt in enumerate(ready_tokens)
        ]

        current_called_item = called_patient_items[0] if called_patient_items else None
        current_ready_item = ready_patient_items[0] if ready_patient_items else None
        grace_expired_count = sum(1 for item in called_patient_items if item.is_grace_expired)

        avg_mins_cache: Dict[uuid.UUID, int] = {}
        waiting_items: List[QueuePatientItem] = []
        ahead_offset = len(ready_tokens) + len(called_tokens)
        is_consult_active = len(in_consult_tokens) > 0
        active_consult = in_consult_tokens[0] if in_consult_tokens else None

        for idx, wt in enumerate(waiting_tokens):
            doc = wt.doctor
            doc_status = getattr(doc, "availability_status", "AVAILABLE") if doc else "AVAILABLE"
            ahead = ahead_offset + idx

            # N8: Do not show misleading waiting minutes if queue paused or doctor unavailable/on break
            if dept.is_queue_paused or doc_status in BLOCKED_FOR_NEW_CONSULT_STATUSES:
                est_value: Optional[int] = None
            else:
                if wt.doctor_id not in avg_mins_cache:
                    avg_mins_cache[wt.doctor_id], _ = QueueEngineService._get_average_consult_duration_minutes(
                        db,
                        wt.doctor_id,
                        default_minutes_override=int(eff_settings["default_consultation_minutes"]),
                    )
                avg_m = avg_mins_cache[wt.doctor_id]
                est = ahead * avg_m
                if is_consult_active and active_consult and active_consult.consultation_started_at:
                    started_utc = ensure_utc(active_consult.consultation_started_at)
                    elapsed_mins = max(0.0, (now_ts - started_utc).total_seconds() / 60.0)
                    est += max(1, round(avg_m - elapsed_mins))
                elif is_consult_active:
                    est += max(1, round(avg_m / 2))

                if doc and doc_status == "DELAYED" and doc.estimated_delay_minutes:
                    est += int(doc.estimated_delay_minutes)
                est_value = max(0, int(est))

            waiting_items.append(
                QueueEngineService._serialize_patient_item(
                    wt,
                    queue_position=ahead + 1,
                    patients_ahead=ahead,
                    estimated_wait=est_value,
                    grace_minutes=grace_mins,
                    now_ts=now_ts,
                )
            )

        missed_items = [
            QueueEngineService._serialize_patient_item(
                mt,
                queue_position=None,
                patients_ahead=0,
                estimated_wait=None,
                grace_minutes=grace_mins,
                now_ts=now_ts,
            )
            for mt in missed_tokens
        ]

        cancelled_items = [
            QueueEngineService._serialize_patient_item(
                ct,
                queue_position=None,
                patients_ahead=0,
                estimated_wait=None,
                grace_minutes=grace_mins,
                now_ts=now_ts,
            )
            for ct in cancelled_tokens
        ]

        dept_doctors = sorted(dept.doctors or [], key=lambda d: d.name or "")
        any_doctor_available = any(
            getattr(d, "availability_status", "AVAILABLE") not in BLOCKED_FOR_NEW_CONSULT_STATUSES
            for d in dept_doctors
        ) if dept_doctors else True

        return DepartmentQueueResponse(
            department_id=dept.id,
            department_name=dept.name,
            department_code=dept.code,
            clinic_id=clinic.id,
            clinic_name=clinic.name,
            token_date=resolved_date,
            is_queue_paused=bool(dept.is_queue_paused),
            pause_reason=dept.pause_reason,
            paused_at=dept.paused_at,
            grace_period_minutes=grace_mins,
            grace_expired_count=grace_expired_count,
            is_any_doctor_available=any_doctor_available,
            doctors=[DoctorResponse.model_validate(d) for d in dept_doctors],
            total_registered=len(tokens),
            waiting_count=len(waiting_tokens),
            called_count=len(called_tokens),
            ready_count=len(ready_tokens),
            in_consultation_count=len(in_consult_tokens),
            completed_count=len(completed_tokens),
            cancelled_count=len(cancelled_tokens),
            missed_count=len(missed_tokens),
            current_consultation=current_consultation_item,
            current_called=current_called_item,
            current_ready=current_ready_item,
            called_patients=called_patient_items,
            ready_patients=ready_patient_items,
            missed_patients=missed_items,
            cancelled_patients=cancelled_items,
            waiting_patients=waiting_items,
            last_updated_at=now_ts,
        )

    # -----------------------------------------------------------------------
    # Concurrency-Safe Queue State Transitions (Checkpoints 3 & 4 + N1/N7/N14)
    # -----------------------------------------------------------------------

    @staticmethod
    def _execute_call_next(
        db: Session,
        dept: Department,
        today_date: date,
        actor: Optional[StaffUser] = None,
    ) -> CallNextResponse:
        if dept.is_queue_paused:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"{dept.name} queue is currently paused"
                    f"{f' ({dept.pause_reason})' if dept.pause_reason else ''}. "
                    "Resume the queue before calling the next patient."
                ),
            )

        bind = db.get_bind()
        query = (
            db.query(QueueToken)
            .options(
                joinedload(QueueToken.doctor),
                joinedload(QueueToken.patient),
                joinedload(QueueToken.clinic),
                joinedload(QueueToken.department),
            )
            .filter(
                QueueToken.clinic_id == dept.clinic_id,
                QueueToken.department_id == dept.id,
                QueueToken.token_date == today_date,
                QueueToken.status == "WAITING",
            )
        )
        if bind.dialect.name == "postgresql":
            query = query.with_for_update(skip_locked=True)

        candidates = query.all()
        if not candidates:
            return CallNextResponse(
                has_patient=False,
                called_token=None,
                message="Queue is currently empty. No waiting patients to call.",
                remaining_waiting_count=0,
            )

        ordered_candidates = sorted(candidates, key=QueueEngineService._priority_fifo_key)

        # N1: Prevent calling patients whose doctor is UNAVAILABLE or ON_BREAK
        eligible_candidates = [
            c
            for c in ordered_candidates
            if not c.doctor
            or getattr(c.doctor, "availability_status", "AVAILABLE")
            not in BLOCKED_FOR_NEW_CONSULT_STATUSES
        ]

        if not eligible_candidates:
            first_doc = ordered_candidates[0].doctor
            doc_name = first_doc.name if first_doc else "The assigned doctor"
            doc_status = (
                first_doc.availability_status.lower().replace("_", " ")
                if first_doc and first_doc.availability_status
                else "unavailable"
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Cannot call next patient while {doc_name} is {doc_status}. "
                    "Update doctor availability to AVAILABLE or DELAYED before calling patients."
                ),
            )

        selected = eligible_candidates[0]
        prev_status = selected.status
        now = now_utc()

        selected.status = "CALLED"
        selected.called_at = now
        selected.updated_at = now

        priority_tag = " [EMERGENCY PRIORITY]" if (selected.priority_level or 0) > 0 else ""
        ev = QueueEngineService._record_event(
            db,
            token=selected,
            previous_status=prev_status,
            new_status="CALLED",
            event_type="PATIENT_CALLED",
            description=f"Staff called token {selected.token_number}{priority_tag} for consultation check-in.",
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="CALL_NEXT_PATIENT",
            entity_type="QUEUE_TOKEN",
            entity_id=str(selected.id),
            actor=actor,
            details={
                "token_number": selected.token_number,
                "clinic_id": str(dept.clinic_id),
                "department_id": str(dept.id),
                "doctor_id": str(selected.doctor_id),
                "previous_status": prev_status,
                "new_status": "CALLED",
                "priority_level": selected.priority_level,
            },
        )
        db.commit()
        db.refresh(selected)

        eff_settings = QueueEngineService._get_effective_settings(
            db, dept.clinic_id, dept.id, department_obj=dept
        )
        NotificationService.dispatch_token_notification(
            db,
            token=selected,
            message_type="TOKEN_CALLED",
            idempotency_key=f"{selected.id}:TOKEN_CALLED:{ev.id}",
        )
        QueueEngineService._notify_approaching_waiting_patients(
            db,
            dept.clinic_id,
            dept.id,
            today_date,
            int(eff_settings["approaching_threshold"]),
        )
        try:
            db.commit()
        except Exception:
            db.rollback()

        remaining = len(ordered_candidates) - 1
        action_res = QueueEngineService._build_action_response(
            selected,
            prev_status,
            f"Called token {selected.token_number} ({selected.patient.full_name}).",
        )
        return CallNextResponse(
            has_patient=True,
            called_token=action_res,
            message=f"Patient {selected.token_number} called successfully.",
            remaining_waiting_count=remaining,
        )

    @staticmethod
    def call_next_patient(
        db: Session, department_id: uuid.UUID, actor: Optional[StaffUser] = None
    ) -> CallNextResponse:
        dept = QueueEngineService._get_department_or_404(db, department_id)
        today_date = get_clinic_date(dept.clinic.timezone if dept.clinic else "Asia/Kolkata")
        bind = db.get_bind()
        if bind.dialect.name == "postgresql":
            return QueueEngineService._execute_call_next(db, dept, today_date, actor=actor)
        with _sqlite_call_next_lock:
            return QueueEngineService._execute_call_next(db, dept, today_date, actor=actor)

    @staticmethod
    def mark_patient_present(
        db: Session, token_id: uuid.UUID, actor: Optional[StaffUser] = None
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status != "CALLED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot mark patient present because current token status is '{token.status}'. "
                    "Only CALLED tokens can transition to READY."
                ),
            )

        prev = token.status
        now = now_utc()
        token.status = "READY"
        token.updated_at = now

        QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="READY",
            event_type="PATIENT_MARKED_PRESENT",
            description=f"Staff verified patient arrival for token {token.token_number}.",
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="MARK_PATIENT_PRESENT",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "previous_status": prev,
                "new_status": "READY",
            },
        )
        db.commit()
        db.refresh(token)
        return QueueEngineService._build_action_response(
            token, prev, f"Token {token.token_number} is now READY for consultation."
        )

    @staticmethod
    def _execute_start_consultation(
        db: Session, token_id: uuid.UUID, actor: Optional[StaffUser] = None
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status != "READY":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot start consultation when token status is '{token.status}'. "
                    "Patient must be marked READY first."
                ),
            )

        doctor = token.doctor
        if doctor and doctor.availability_status in BLOCKED_FOR_NEW_CONSULT_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"{doctor.name} is currently {doctor.availability_status.lower().replace('_', ' ')}"
                    f"{f' ({doctor.availability_reason})' if doctor.availability_reason else ''}. "
                    "Update doctor availability to AVAILABLE or DELAYED before starting a consultation."
                ),
            )

        active_consultation = QueueEngineService._has_active_consultation(
            db, token.clinic_id, token.department_id, token.doctor_id, token.token_date
        )
        if active_consultation:
            doc_name = doctor.name if doctor else "Doctor"
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"{doc_name} is currently consulting another patient and already has an active consultation in progress "
                    f"(Token: {active_consultation.token_number}). Complete the ongoing consultation before starting the next one."
                ),
            )

        prev = token.status
        now = now_utc()
        token.status = "IN_CONSULTATION"
        token.consultation_started_at = now
        token.updated_at = now

        QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="IN_CONSULTATION",
            event_type="CONSULTATION_STARTED",
            description=f"Consultation started for token {token.token_number} with {token.doctor.name}.",
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="START_CONSULTATION",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "doctor_id": str(token.doctor_id),
                "previous_status": prev,
                "new_status": "IN_CONSULTATION",
            },
        )
        db.commit()
        db.refresh(token)
        return QueueEngineService._build_action_response(
            token, prev, f"Consultation started for token {token.token_number}."
        )

    @staticmethod
    def start_consultation(
        db: Session, token_id: uuid.UUID, actor: Optional[StaffUser] = None
    ) -> TokenActionResponse:
        bind = db.get_bind()
        if bind.dialect.name == "postgresql":
            return QueueEngineService._execute_start_consultation(db, token_id, actor=actor)
        with _sqlite_consult_lock:
            return QueueEngineService._execute_start_consultation(db, token_id, actor=actor)

    @staticmethod
    def complete_consultation(
        db: Session, token_id: uuid.UUID, actor: Optional[StaffUser] = None
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status != "IN_CONSULTATION":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot complete consultation when status is '{token.status}'. "
                    "Consultation must be IN_CONSULTATION before completion."
                ),
            )

        prev = token.status
        now = now_utc()
        token.status = "COMPLETED"
        token.completed_at = now
        token.updated_at = now

        ev = QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="COMPLETED",
            event_type="CONSULTATION_COMPLETED",
            description=f"Consultation completed for token {token.token_number}.",
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="COMPLETE_CONSULTATION",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "doctor_id": str(token.doctor_id),
                "previous_status": prev,
                "new_status": "COMPLETED",
            },
        )
        db.commit()
        db.refresh(token)

        NotificationService.dispatch_token_notification(
            db,
            token=token,
            message_type="CONSULTATION_COMPLETED",
            idempotency_key=f"{token.id}:CONSULTATION_COMPLETED:{ev.id}",
        )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return QueueEngineService._build_action_response(
            token, prev, f"Consultation completed cleanly for token {token.token_number}."
        )

    # -----------------------------------------------------------------------
    # Missed Turns, Grace Period, Late Re-Entry & Cancellation (N7 + N10)
    # -----------------------------------------------------------------------

    @staticmethod
    def mark_patient_missed(
        db: Session,
        token_id: uuid.UUID,
        *,
        reason: Optional[str] = None,
        force_override: bool = False,
        actor: Optional[StaffUser] = None,
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status == "MISSED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Token {token.token_number} has already been marked MISSED.",
            )
        if token.status != "CALLED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot mark token MISSED from status '{token.status}'. "
                    "Only CALLED patients who did not arrive can be marked MISSED."
                ),
            )

        eff_settings = QueueEngineService._get_effective_settings(
            db, token.clinic_id, token.department_id, department_obj=token.department
        )
        grace_minutes = int(eff_settings["grace_period_minutes"])
        now = now_utc()
        called_utc = ensure_utc(token.called_at) or ensure_utc(token.updated_at) or now
        elapsed_seconds = (now - called_utc).total_seconds()
        required_seconds = grace_minutes * 60

        if elapsed_seconds < required_seconds:
            remaining = int(required_seconds - elapsed_seconds)
            if not force_override:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Configured {grace_minutes}-minute grace period has not expired yet "
                        f"({remaining} seconds remaining). Wait until grace expires or provide an explicit override with a reason."
                    ),
                )
            if not reason or len(reason.strip()) < 3:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An explicit audit reason (at least 3 characters) is required when overriding the grace period.",
                )

        prev = token.status
        token.status = "MISSED"
        token.missed_at = now
        token.missed_by_user_id = actor.id if actor else None
        token.updated_at = now

        desc = f"Patient marked MISSED after {round(elapsed_seconds / 60.0, 1)} min(s) since call."
        if force_override and elapsed_seconds < required_seconds:
            desc += " [Staff Grace Override]"

        ev = QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="MISSED",
            event_type="PATIENT_MARKED_MISSED",
            description=desc,
            reason=reason,
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="MARK_PATIENT_MISSED",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            reason=reason or "Grace period expired",
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "previous_status": prev,
                "new_status": "MISSED",
                "called_at": called_utc.isoformat(),
                "grace_minutes": grace_minutes,
                "override": force_override and elapsed_seconds < required_seconds,
            },
        )
        db.commit()
        db.refresh(token)

        NotificationService.dispatch_token_notification(
            db,
            token=token,
            message_type="PATIENT_MARKED_MISSED",
            idempotency_key=f"{token.id}:PATIENT_MARKED_MISSED:{ev.id}",
        )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return QueueEngineService._build_action_response(
            token, prev, f"Token {token.token_number} marked MISSED."
        )

    @staticmethod
    def reenter_missed_token(
        db: Session,
        token_id: uuid.UUID,
        *,
        reason: Optional[str] = None,
        actor: Optional[StaffUser] = None,
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status != "MISSED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Only MISSED tokens can be re-entered into the queue. Current status: '{token.status}'."
                ),
            )

        duplicate_active = (
            db.query(QueueToken)
            .filter(
                QueueToken.patient_id == token.patient_id,
                QueueToken.clinic_id == token.clinic_id,
                QueueToken.department_id == token.department_id,
                QueueToken.token_date == token.token_date,
                QueueToken.id != token.id,
                QueueToken.status.in_(ACTIVE_IN_QUEUE_STATUSES),
            )
            .first()
        )
        if duplicate_active:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Patient already has another active token ({duplicate_active.token_number}) in this queue today."
                ),
            )

        prev = token.status
        now = now_utc()
        token.status = "WAITING"
        token.reentered_at = now
        token.queue_entered_at = now
        token.called_at = None
        token.updated_at = now

        QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="WAITING",
            event_type="LATE_REENTRY",
            description=f"Late arrival re-entry approved; original token number {token.token_number} preserved.",
            reason=reason or "Patient arrived after missed turn",
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="LATE_REENTRY",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            reason=reason or "Late arrival re-entry",
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "previous_status": prev,
                "new_status": "WAITING",
            },
        )
        db.commit()
        db.refresh(token)
        return QueueEngineService._build_action_response(
            token, prev, f"Token {token.token_number} re-entered into active waiting queue."
        )

    @staticmethod
    def cancel_token(
        db: Session,
        token_id: uuid.UUID,
        *,
        reason: str,
        actor: Optional[StaffUser] = None,
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.status == "COMPLETED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Completed consultations cannot be cancelled.",
            )
        if token.status == "CANCELLED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Token is already cancelled.",
            )
        if token.status == "IN_CONSULTATION":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot cancel a token while consultation is actively in progress.",
            )
        if token.status not in CANCELLABLE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Token in status '{token.status}' cannot be cancelled.",
            )

        prev = token.status
        now = now_utc()
        cleaned_reason = (reason or "Patient requested cancellation").strip()
        token.status = "CANCELLED"
        token.cancelled_at = now
        token.cancellation_reason = cleaned_reason
        token.updated_at = now

        ev = QueueEngineService._record_event(
            db,
            token=token,
            previous_status=prev,
            new_status="CANCELLED",
            event_type="TOKEN_CANCELLED",
            description=f"Token {token.token_number} cancelled. Reason: {cleaned_reason}",
            reason=cleaned_reason,
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="CANCEL_TOKEN",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            reason=cleaned_reason,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "previous_status": prev,
                "new_status": "CANCELLED",
            },
        )
        db.commit()
        db.refresh(token)

        NotificationService.dispatch_token_notification(
            db,
            token=token,
            message_type="TOKEN_CANCELLED",
            idempotency_key=f"{token.id}:TOKEN_CANCELLED:{ev.id}",
        )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return QueueEngineService._build_action_response(
            token, prev, f"Token {token.token_number} cancelled cleanly."
        )

    # -----------------------------------------------------------------------
    # Emergency Priority & Queue Pause / Doctor Availability
    # -----------------------------------------------------------------------

    @staticmethod
    def assign_emergency_priority(
        db: Session,
        token_id: uuid.UUID,
        *,
        reason: str,
        actor: Optional[StaffUser] = None,
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        cleaned_reason = (reason or "").strip()
        if len(cleaned_reason) < 3:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Emergency prioritization requires a clear staff reason (at least 3 characters).",
            )
        if token.status in ("COMPLETED", "CANCELLED"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot prioritize token with status '{token.status}'.",
            )
        if token.status not in PRIORITY_ELIGIBLE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot assign priority when token status is '{token.status}'.",
            )

        now = now_utc()
        token.priority_level = 1
        token.priority_reason = cleaned_reason
        token.priority_assigned_by_user_id = actor.id if actor else None
        token.priority_assigned_at = now
        token.updated_at = now

        QueueEngineService._record_event(
            db,
            token=token,
            previous_status=token.status,
            new_status=token.status,
            event_type="EMERGENCY_PRIORITY_ASSIGNED",
            description=f"Authorised staff elevated token {token.token_number} to EMERGENCY priority.",
            reason=cleaned_reason,
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="ASSIGN_EMERGENCY_PRIORITY",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            reason=cleaned_reason,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "status": token.status,
                "priority_level": 1,
            },
        )
        db.commit()
        db.refresh(token)
        return QueueEngineService._build_action_response(
            token, token.status, f"Emergency priority assigned to token {token.token_number}."
        )

    @staticmethod
    def remove_emergency_priority(
        db: Session,
        token_id: uuid.UUID,
        *,
        reason: Optional[str] = None,
        actor: Optional[StaffUser] = None,
    ) -> TokenActionResponse:
        token = QueueEngineService._get_token_or_404(db, token_id)
        if token.priority_level == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Token {token.token_number} is already at normal queue priority.",
            )
        if token.status in ("COMPLETED", "CANCELLED"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot modify priority for token in status '{token.status}'.",
            )

        now = now_utc()
        cleaned_reason = (reason or "Urgency resolved by clinical staff").strip()
        token.priority_level = 0
        token.priority_reason = None
        token.updated_at = now

        QueueEngineService._record_event(
            db,
            token=token,
            previous_status=token.status,
            new_status=token.status,
            event_type="EMERGENCY_PRIORITY_REMOVED",
            description=f"Token {token.token_number} returned to standard priority order.",
            reason=cleaned_reason,
            actor=actor,
        )
        AuditService.record_event(
            db,
            action="REMOVE_EMERGENCY_PRIORITY",
            entity_type="QUEUE_TOKEN",
            entity_id=str(token.id),
            actor=actor,
            reason=cleaned_reason,
            details={
                "token_number": token.token_number,
                "clinic_id": str(token.clinic_id),
                "department_id": str(token.department_id),
                "status": token.status,
                "priority_level": 0,
            },
        )
        db.commit()
        db.refresh(token)
        return QueueEngineService._build_action_response(
            token, token.status, f"Emergency priority removed from token {token.token_number}."
        )

    @staticmethod
    def pause_department_queue(
        db: Session,
        department_id: uuid.UUID,
        *,
        reason: str,
        actor: Optional[StaffUser] = None,
    ) -> QueuePauseResponse:
        dept = QueueEngineService._get_department_or_404(db, department_id)
        cleaned_reason = (reason or "").strip()
        if len(cleaned_reason) < 3:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please provide a short reason before pausing the queue.",
            )

        now = now_utc()
        dept.is_queue_paused = True
        dept.pause_reason = cleaned_reason
        dept.paused_at = now
        dept.paused_by_user_id = actor.id if actor else None
        dept.updated_at = now

        audit = AuditService.record_event(
            db,
            action="QUEUE_PAUSED",
            entity_type="DEPARTMENT",
            entity_id=str(dept.id),
            actor=actor,
            reason=cleaned_reason,
            details={
                "clinic_id": str(dept.clinic_id),
                "department_id": str(dept.id),
                "department_code": dept.code,
                "is_queue_paused": True,
            },
        )
        db.commit()
        db.refresh(dept)

        today_date = get_clinic_date(dept.clinic.timezone if dept.clinic else "Asia/Kolkata")
        waiting_tokens = QueueEngineService._get_waiting_tokens_ordered(
            db, dept.clinic_id, dept.id, today_date
        )
        for wt in waiting_tokens:
            NotificationService.dispatch_token_notification(
                db,
                token=wt,
                message_type="QUEUE_PAUSED",
                idempotency_key=f"{wt.id}:QUEUE_PAUSED:{audit.id}",
            )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return QueuePauseResponse(
            department_id=dept.id,
            department_name=dept.name,
            is_queue_paused=True,
            pause_reason=dept.pause_reason,
            paused_at=dept.paused_at,
            message=f"{dept.name} queue paused cleanly.",
        )

    @staticmethod
    def resume_department_queue(
        db: Session,
        department_id: uuid.UUID,
        *,
        actor: Optional[StaffUser] = None,
    ) -> QueuePauseResponse:
        dept = QueueEngineService._get_department_or_404(db, department_id)
        now = now_utc()
        dept.is_queue_paused = False
        dept.pause_reason = None
        dept.paused_at = None
        dept.updated_at = now

        audit = AuditService.record_event(
            db,
            action="QUEUE_RESUMED",
            entity_type="DEPARTMENT",
            entity_id=str(dept.id),
            actor=actor,
            details={
                "clinic_id": str(dept.clinic_id),
                "department_id": str(dept.id),
                "department_code": dept.code,
                "is_queue_paused": False,
            },
        )
        db.commit()
        db.refresh(dept)

        today_date = get_clinic_date(dept.clinic.timezone if dept.clinic else "Asia/Kolkata")
        waiting_tokens = QueueEngineService._get_waiting_tokens_ordered(
            db, dept.clinic_id, dept.id, today_date
        )
        for wt in waiting_tokens:
            NotificationService.dispatch_token_notification(
                db,
                token=wt,
                message_type="QUEUE_RESUMED",
                idempotency_key=f"{wt.id}:QUEUE_RESUMED:{audit.id}",
            )
        try:
            db.commit()
        except Exception:
            db.rollback()

        return QueuePauseResponse(
            department_id=dept.id,
            department_name=dept.name,
            is_queue_paused=False,
            pause_reason=None,
            paused_at=None,
            message=f"{dept.name} queue resumed cleanly.",
        )

    @staticmethod
    def update_doctor_availability(
        db: Session,
        doctor_id: uuid.UUID,
        *,
        availability_status: str,
        estimated_delay_minutes: Optional[int] = None,
        expected_return_at: Optional[datetime] = None,
        reason: Optional[str] = None,
        actor: Optional[StaffUser] = None,
    ) -> Doctor:
        doctor = (
            db.query(Doctor)
            .options(joinedload(Doctor.clinic), joinedload(Doctor.department))
            .filter(Doctor.id == doctor_id)
            .first()
        )
        if not doctor:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested doctor record was not found.",
            )
        if availability_status not in VALID_DOCTOR_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported availability status '{availability_status}'.",
            )
        if availability_status == "DELAYED" and (
            estimated_delay_minutes is None or estimated_delay_minutes <= 0
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Estimated delay minutes (> 0) must be specified when marking a doctor DELAYED.",
            )

        prev_status = doctor.availability_status or "AVAILABLE"
        now = now_utc()
        doctor.availability_status = availability_status
        doctor.is_available = availability_status not in BLOCKED_FOR_NEW_CONSULT_STATUSES
        doctor.availability_reason = (
            reason.strip() if isinstance(reason, str) and reason.strip() else None
        )
        doctor.estimated_delay_minutes = (
            estimated_delay_minutes if availability_status == "DELAYED" else None
        )
        doctor.expected_return_at = expected_return_at
        doctor.availability_updated_at = now
        doctor.updated_at = now

        history_row = DoctorAvailabilityHistory(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            previous_status=prev_status,
            new_status=availability_status,
            estimated_delay_minutes=doctor.estimated_delay_minutes,
            reason=doctor.availability_reason,
            expected_return_at=expected_return_at,
            changed_by_user_id=actor.id if actor else None,
            created_at=now,
        )
        db.add(history_row)

        AuditService.record_event(
            db,
            action="DOCTOR_AVAILABILITY_UPDATED",
            entity_type="DOCTOR",
            entity_id=str(doctor.id),
            actor=actor,
            reason=doctor.availability_reason,
            details={
                "doctor_name": doctor.name,
                "clinic_id": str(doctor.clinic_id),
                "department_id": str(doctor.department_id),
                "previous_status": prev_status,
                "new_status": availability_status,
                "estimated_delay_minutes": doctor.estimated_delay_minutes,
            },
        )
        db.commit()
        db.refresh(doctor)

        msg_type = None
        if availability_status == "DELAYED":
            msg_type = "DOCTOR_DELAYED"
        elif availability_status in ("UNAVAILABLE", "ON_BREAK"):
            msg_type = "DOCTOR_UNAVAILABLE"

        if msg_type:
            clinic_tz = doctor.clinic.timezone if doctor.clinic else "Asia/Kolkata"
            today_date = get_clinic_date(clinic_tz)
            affected_tokens = (
                db.query(QueueToken)
                .options(
                    joinedload(QueueToken.patient),
                    joinedload(QueueToken.clinic),
                    joinedload(QueueToken.department),
                    joinedload(QueueToken.doctor),
                )
                .filter(
                    QueueToken.doctor_id == doctor.id,
                    QueueToken.token_date == today_date,
                    QueueToken.status.in_(("WAITING", "CALLED", "READY")),
                )
                .all()
            )
            for tok in affected_tokens:
                NotificationService.dispatch_token_notification(
                    db,
                    token=tok,
                    message_type=msg_type,
                    idempotency_key=f"{tok.id}:{msg_type}:{history_row.id}",
                    delay_minutes=doctor.estimated_delay_minutes,
                )
            try:
                db.commit()
            except Exception:
                db.rollback()

        return doctor

    @staticmethod
    def get_doctor_availability_history(
        db: Session, doctor_id: uuid.UUID
    ) -> List[DoctorAvailabilityHistoryItem]:
        doctor = db.query(Doctor).filter(Doctor.id == doctor_id).first()
        if not doctor:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested doctor record was not found.",
            )
        rows = (
            db.query(DoctorAvailabilityHistory)
            .filter(DoctorAvailabilityHistory.doctor_id == doctor_id)
            .order_by(DoctorAvailabilityHistory.created_at.desc())
            .limit(30)
            .all()
        )
        return [DoctorAvailabilityHistoryItem.model_validate(r) for r in rows]

    @staticmethod
    def get_operational_settings(
        db: Session,
        clinic_id: Optional[uuid.UUID] = None,
        department_id: Optional[uuid.UUID] = None,
    ) -> OperationalSettingsResponse:
        eff = QueueEngineService._get_effective_settings(db, clinic_id, department_id)
        row = eff["row"]
        if row is not None:
            return OperationalSettingsResponse.model_validate(row)
        return OperationalSettingsResponse(
            id=None,
            clinic_id=clinic_id,
            department_id=department_id,
            grace_period_minutes=int(eff["grace_period_minutes"]),
            approaching_threshold=int(eff["approaching_threshold"]),
            default_consultation_minutes=int(eff["default_consultation_minutes"]),
            simulate_whatsapp_failure=bool(eff["simulate_whatsapp_failure"]),
            updated_at=now_utc(),
        )

    @staticmethod
    def update_operational_settings(
        db: Session,
        payload: OperationalSettingsUpdateRequest,
        actor: Optional[StaffUser] = None,
    ) -> OperationalSettingsResponse:
        now = now_utc()
        row = None
        if payload.clinic_id and payload.department_id:
            row = (
                db.query(OperationalSetting)
                .filter(
                    OperationalSetting.clinic_id == payload.clinic_id,
                    OperationalSetting.department_id == payload.department_id,
                )
                .first()
            )
        if row is None and payload.department_id:
            dept = QueueEngineService._get_department_or_404(db, payload.department_id)
            row = (
                db.query(OperationalSetting)
                .filter(
                    OperationalSetting.clinic_id == dept.clinic_id,
                    OperationalSetting.department_id == dept.id,
                )
                .first()
            )
            if row is None:
                row = OperationalSetting(
                    id=uuid.uuid4(),
                    clinic_id=dept.clinic_id,
                    department_id=dept.id,
                    grace_period_minutes=settings.DEFAULT_GRACE_PERIOD_MINUTES,
                    approaching_threshold=settings.APPROACHING_THRESHOLD_POSITIONS,
                    default_consultation_minutes=settings.DEFAULT_CONSULTATION_MINUTES,
                    simulate_whatsapp_failure=False,
                    created_at=now,
                    updated_at=now,
                )
                db.add(row)
                db.flush()
        if row is None:
            row = db.query(OperationalSetting).order_by(OperationalSetting.created_at.asc()).first()
        if row is None:
            dept = db.query(Department).order_by(Department.created_at.asc()).first()
            row = OperationalSetting(
                id=uuid.uuid4(),
                clinic_id=dept.clinic_id if dept else payload.clinic_id,
                department_id=dept.id if dept else payload.department_id,
                grace_period_minutes=settings.DEFAULT_GRACE_PERIOD_MINUTES,
                approaching_threshold=settings.APPROACHING_THRESHOLD_POSITIONS,
                default_consultation_minutes=settings.DEFAULT_CONSULTATION_MINUTES,
                simulate_whatsapp_failure=False,
                created_at=now,
                updated_at=now,
            )
            db.add(row)
            db.flush()

        if payload.grace_period_minutes is not None:
            row.grace_period_minutes = payload.grace_period_minutes
            if row.department_id:
                dept = db.query(Department).filter(Department.id == row.department_id).first()
                if dept:
                    dept.grace_period_minutes = payload.grace_period_minutes
                    dept.updated_at = now
        if payload.approaching_threshold is not None:
            row.approaching_threshold = payload.approaching_threshold
        if payload.default_consultation_minutes is not None:
            row.default_consultation_minutes = payload.default_consultation_minutes
        if payload.simulate_whatsapp_failure is not None:
            row.simulate_whatsapp_failure = payload.simulate_whatsapp_failure

        row.updated_by_user_id = actor.id if actor else None
        row.updated_at = now

        AuditService.record_event(
            db,
            action="OPERATIONAL_SETTINGS_UPDATED",
            entity_type="OPERATIONAL_SETTING",
            entity_id=str(row.id),
            actor=actor,
            details={
                "clinic_id": str(row.clinic_id) if row.clinic_id else None,
                "department_id": str(row.department_id) if row.department_id else None,
                "grace_period_minutes": row.grace_period_minutes,
                "approaching_threshold": row.approaching_threshold,
                "default_consultation_minutes": row.default_consultation_minutes,
                "simulate_whatsapp_failure": row.simulate_whatsapp_failure,
            },
        )
        db.commit()
        db.refresh(row)
        return OperationalSettingsResponse.model_validate(row)
