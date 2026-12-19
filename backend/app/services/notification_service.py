from __future__ import annotations
import logging
import random
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Dict, List, Optional
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.config import settings
from app.models.operations import NotificationAttempt, OperationalSetting
from app.models.queue import NotificationLog, QueueToken
from app.models.staff import StaffUser
from app.services.audit_service import AuditService
from app.utils.phone import mask_phone_number
from app.utils.timezone import now_utc


logger = logging.getLogger("smart_queue.notifications")

DEFAULT_WHATSAPP_SIMULATION_BANNER = "WhatsApp Simulation — No real message sent."

# Multilingual Notification Templates (strictly free of diagnoses or sensitive clinical notes)
_TEMPLATES: Dict[str, Dict[str, str]] = {
    "en": {
        "PATIENT_REGISTERED": (
            "Hello {patient_name}, your OPD queue token {token_number} at {clinic_name} "
            "({department_name}, {doctor_name}) is confirmed. Status: WAITING. Track live position via your queue link."
        ),
        "TURN_APPROACHING": (
            "Reminder for token {token_number}: Your turn with {doctor_name} is approaching soon. "
            "Please remain near the consultation waiting area."
        ),
        "TOKEN_CALLED": (
            "Token {token_number} CALLED: Please proceed immediately to the {department_name} consultation desk for {doctor_name}."
        ),
        "PATIENT_MARKED_MISSED": (
            "Token {token_number} was marked MISSED after the grace period. "
            "Please contact the reception counter to request late re-entry."
        ),
        "TOKEN_CANCELLED": (
            "Token {token_number} has been CANCELLED at {clinic_name}. "
            "Please contact reception if you require a new outpatient registration."
        ),
        "DOCTOR_DELAYED": (
            "Update for token {token_number}: {doctor_name} is delayed by approximately {delay_minutes} minutes. "
            "Your token remains active in queue."
        ),
        "DOCTOR_UNAVAILABLE": (
            "Update for token {token_number}: {doctor_name} is temporarily unavailable. "
            "Please await reception guidance; your queue token remains safely recorded."
        ),
        "QUEUE_PAUSED": (
            "Queue update for token {token_number}: {department_name} queue is temporarily paused. "
            "Please wait for staff resumption notice."
        ),
        "QUEUE_RESUMED": (
            "Queue update for token {token_number}: {department_name} queue has resumed. "
            "Watch your live tracker for updated turn timing."
        ),
        "CONSULTATION_COMPLETED": (
            "Thank you for visiting {clinic_name}. Consultation for token {token_number} with {doctor_name} is completed."
        ),
    },
    "hi": {
        "PATIENT_REGISTERED": (
            "नमस्ते {patient_name}, {clinic_name} ({department_name}, {doctor_name}) में आपका ओपीडी टोकन {token_number} दर्ज हो गया है। "
            "स्थिति: प्रतीक्षारत। कृपया कतार लिंक से लाइव स्थिति देखें।"
        ),
        "TURN_APPROACHING": (
            "टोकन {token_number} सूचना: {doctor_name} के साथ आपकी बारी जल्द आने वाली है। "
            "कृपया परामर्श प्रतीक्षालय के पास ही रहें।"
        ),
        "TOKEN_CALLED": (
            "टोकन {token_number} बुलाया गया है: कृपया तुरंत {department_name} डेस्क ({doctor_name}) पर पहुंचें।"
        ),
        "PATIENT_MARKED_MISSED": (
            "निर्धारित समय के बाद टोकन {token_number} छूटा (MISSED) दर्ज किया गया है। "
            "पुनः प्रवेश के लिए कृपया रिसेप्शन काउंटर से संपर्क करें।"
        ),
        "TOKEN_CANCELLED": (
            "{clinic_name} में आपका टोकन {token_number} रद्द कर दिया गया है।"
        ),
        "DOCTOR_DELAYED": (
            "टोकन {token_number} अपडेट: {doctor_name} लगभग {delay_minutes} मिनट देरी से उपलब्ध होंगे। "
            "आपका टोकन कतार में सुरक्षित है।"
        ),
        "DOCTOR_UNAVAILABLE": (
            "टोकन {token_number} अपडेट: {doctor_name} अस्थायी रूप से अनुपलब्ध हैं। कृपया रिसेप्शन की सूचना की प्रतीक्षा करें।"
        ),
        "QUEUE_PAUSED": (
            "कतार सूचना ({token_number}): {department_name} की कतार अस्थायी रूप से रोकी गई है। कृपया पुनः प्रारंभ होने की प्रतीक्षा करें।"
        ),
        "QUEUE_RESUMED": (
            "कतार सूचना ({token_number}): {department_name} की कतार फिर से शुरू हो गई है।"
        ),
        "CONSULTATION_COMPLETED": (
            "{clinic_name} आने के लिए धन्यवाद। {doctor_name} के साथ टोकन {token_number} का परामर्श पूर्ण हुआ।"
        ),
    },
    "mr": {
        "PATIENT_REGISTERED": (
            "नमस्कार {patient_name}, {clinic_name} ({department_name}, {doctor_name}) येथे तुमचे ओपीडी टोकन {token_number} निश्चित झाले आहे. "
            "स्थिती: प्रतीक्षेत. थेट स्थिती पाहण्यासाठी ट्रॅकिंग लिंक वापरा."
        ),
        "TURN_APPROACHING": (
            "टोकन {token_number} सूचना: {doctor_name} यांच्यासोबत तुमची पाळी लवकरच येणार आहे. "
            "कृपया तपासणी कक्षाजवळ थांबा."
        ),
        "TOKEN_CALLED": (
            "टोकन {token_number} बोलावले आहे: कृपया त्वरित {department_name} डेस्क ({doctor_name}) येथे या."
        ),
        "PATIENT_MARKED_MISSED": (
            "निर्धारित वेळेनंतर टोकन {token_number} चुकले (MISSED) म्हणून नोंदवले आहे. "
            "पुन्हा प्रवेशासाठी कृपया स्वागत कक्षाशी संपर्क साधा."
        ),
        "TOKEN_CANCELLED": (
            "{clinic_name} येथे तुमचे टोकन {token_number} रद्द केले आहे."
        ),
        "DOCTOR_DELAYED": (
            "टोकन {token_number} अद्यतन: {doctor_name} अंदाजे {delay_minutes} मिनिटे उशिरा उपलब्ध होतील. तुमचे टोकन रांगेत सुरक्षित आहे."
        ),
        "DOCTOR_UNAVAILABLE": (
            "टोकन {token_number} अद्यतन: {doctor_name} तात्पुरते उपलब्ध नाहीत. कृपया स्वागत कक्षाच्या सूचनेची वाट पहा."
        ),
        "QUEUE_PAUSED": (
            "रांग सूचना ({token_number}): {department_name} रांग तात्पुरती थांबवली आहे. कृपया सुरू होण्याची वाट पहा."
        ),
        "QUEUE_RESUMED": (
            "रांग सूचना ({token_number}): {department_name} रांग पुन्हा सुरू झाली आहे."
        ),
        "CONSULTATION_COMPLETED": (
            "{clinic_name} ला भेट दिल्याबद्दल धन्यवाद. {doctor_name} यांच्यासोबत टोकन {token_number} ची तपासणी पूर्ण झाली आहे."
        ),
    },
}


@dataclass
class NotificationDispatchResult:
    success: bool
    status: str  # SIMULATED, SENT, FAILED
    provider: str
    error_message: Optional[str] = None


class NotificationProvider(ABC):
    """Abstract provider boundary allowing future real Meta WhatsApp Cloud API replacement."""

    provider_name: str = "ABSTRACT"

    @abstractmethod
    def send(
        self,
        *,
        recipient_masked: str,
        message_content: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> NotificationDispatchResult:
        raise NotImplementedError


class MockWhatsAppProvider(NotificationProvider):
    """
    Simulated WhatsApp provider for Checkpoints 4-6.
    Produces authentic delivery logs without communicating with external Meta WhatsApp APIs.
    """

    provider_name: str = "MOCK_WHATSAPP"

    def send(
        self,
        *,
        recipient_masked: str,
        message_content: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> NotificationDispatchResult:
        meta = metadata or {}
        force_fail = bool(meta.get("simulate_failure", False))
        failure_rate = float(meta.get("failure_rate", settings.MOCK_WHATSAPP_FAILURE_RATE or 0.0))

        if force_fail:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                error_message="Simulated WhatsApp gateway timeout (test/admin simulation enabled).",
            )

        if failure_rate > 0.0 and random.random() < failure_rate:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                error_message="Simulated transient WhatsApp delivery failure.",
            )

        return NotificationDispatchResult(
            success=True,
            status="SIMULATED",
            provider=self.provider_name,
            error_message=None,
        )


def get_notification_provider() -> NotificationProvider:
    # Future Checkpoint 7+ can swap to MetaWhatsAppCloudProvider via settings.NOTIFICATION_PROVIDER
    return MockWhatsAppProvider()


class NotificationService:
    @staticmethod
    def render_localized_message(
        *,
        language: str,
        message_type: str,
        patient_name: str,
        token_number: str,
        clinic_name: str,
        department_name: str,
        doctor_name: str,
        delay_minutes: Optional[int] = None,
    ) -> str:
        lang = language if language in _TEMPLATES else "en"
        templates = _TEMPLATES[lang]
        template = templates.get(message_type) or _TEMPLATES["en"].get(
            message_type,
            "Queue update for token {token_number} at {clinic_name}.",
        )
        return template.format(
            patient_name=patient_name,
            token_number=token_number,
            clinic_name=clinic_name,
            department_name=department_name,
            doctor_name=doctor_name,
            delay_minutes=delay_minutes if delay_minutes is not None else 15,
        )

    @staticmethod
    def _should_simulate_failure(db: Session, token: QueueToken, force_fail: Optional[bool]) -> bool:
        if force_fail is not None:
            return bool(force_fail)
        op = (
            db.query(OperationalSetting)
            .filter(
                OperationalSetting.clinic_id == token.clinic_id,
                OperationalSetting.department_id == token.department_id,
            )
            .first()
        )
        return bool(op.simulate_whatsapp_failure) if op else False

    @staticmethod
    def dispatch_token_notification(
        db: Session,
        *,
        token: QueueToken,
        message_type: str,
        idempotency_key: str,
        delay_minutes: Optional[int] = None,
        force_simulate_failure: Optional[bool] = None,
        raise_on_error: bool = False,
    ) -> Optional[NotificationLog]:
        """
        Idempotently records & delivers a localized simulated WhatsApp notification inside a savepoint.
        A delivery failure NEVER rolls back patient registration or queue transitions.
        """
        try:
            existing = (
                db.query(NotificationLog)
                .filter(NotificationLog.idempotency_key == idempotency_key)
                .first()
            )
            if existing is not None:
                return existing

            now = now_utc()
            patient = token.patient
            clinic = token.clinic
            department = token.department
            doctor = token.doctor

            language = (patient.preferred_language if patient else "en") or "en"
            recipient_masked = mask_phone_number(patient.phone_number if patient else "")
            message_content = NotificationService.render_localized_message(
                language=language,
                message_type=message_type,
                patient_name=patient.full_name if patient else "Patient",
                token_number=token.token_number,
                clinic_name=clinic.name if clinic else "Hospital",
                department_name=department.name if department else "Department",
                doctor_name=doctor.name if doctor else "Doctor",
                delay_minutes=delay_minutes,
            )

            provider = get_notification_provider()
            sim_failure = NotificationService._should_simulate_failure(
                db, token, force_simulate_failure
            )

            with db.begin_nested():
                log_entry = NotificationLog(
                    id=uuid.uuid4(),
                    token_id=token.id,
                    idempotency_key=idempotency_key,
                    channel="WHATSAPP",
                    provider=provider.provider_name,
                    message_type=message_type,
                    language=language,
                    recipient_masked=recipient_masked,
                    message_content=message_content,
                    delivery_status="GENERATED",
                    retry_count=0,
                    max_retries=settings.MAX_NOTIFICATION_RETRIES,
                    created_at=now,
                    updated_at=now,
                )
                db.add(log_entry)
                db.flush()

                result = provider.send(
                    recipient_masked=recipient_masked,
                    message_content=message_content,
                    metadata={"simulate_failure": sim_failure, "token_id": str(token.id)},
                )

                attempt = NotificationAttempt(
                    id=uuid.uuid4(),
                    notification_log_id=log_entry.id,
                    attempt_number=1,
                    provider=result.provider,
                    status=result.status,
                    error_message=result.error_message,
                    attempted_at=now,
                )
                db.add(attempt)

                if result.success:
                    log_entry.delivery_status = result.status  # SIMULATED
                    log_entry.sent_at = now
                    log_entry.delivered_at = now
                    log_entry.error_message = None
                else:
                    log_entry.delivery_status = "FAILED"
                    log_entry.retry_count = 1
                    backoff_seconds = settings.NOTIFICATION_RETRY_BASE_SECONDS * (2 ** 1)
                    log_entry.next_retry_at = now + timedelta(seconds=backoff_seconds)
                    log_entry.error_message = result.error_message

                log_entry.updated_at = now
                db.flush()
                return log_entry
        except Exception as exc:
            logger.exception(
                "Notification dispatch failure isolated for token=%s type=%s: %s",
                getattr(token, "id", None),
                message_type,
                exc,
            )
            if raise_on_error:
                raise
            return None

    @staticmethod
    def get_token_notifications(db: Session, token_id: uuid.UUID) -> List[NotificationLog]:
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Token with ID '{token_id}' not found.",
            )
        return (
            db.query(NotificationLog)
            .filter(NotificationLog.token_id == token_id)
            .order_by(NotificationLog.created_at.asc())
            .all()
        )

    @staticmethod
    def list_failed_notifications(db: Session, limit: int = 50) -> List[NotificationLog]:
        return (
            db.query(NotificationLog)
            .filter(NotificationLog.delivery_status == "FAILED")
            .order_by(NotificationLog.created_at.desc())
            .limit(limit)
            .all()
        )

    @staticmethod
    def retry_notification(
        db: Session,
        *,
        notification_id: uuid.UUID,
        actor: Optional[StaffUser] = None,
        override_clear_simulation_failure: bool = True,
    ) -> NotificationLog:
        log_entry = (
            db.query(NotificationLog)
            .filter(NotificationLog.id == notification_id)
            .first()
        )
        if not log_entry:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Notification log '{notification_id}' not found.",
            )

        if log_entry.retry_count >= log_entry.max_retries and log_entry.delivery_status == "FAILED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Maximum bounded retry limit ({log_entry.max_retries}) reached for this notification.",
            )

        now = now_utc()
        token = log_entry.token
        sim_failure = (
            False
            if override_clear_simulation_failure
            else NotificationService._should_simulate_failure(db, token, None)
        )
        provider = get_notification_provider()
        result = provider.send(
            recipient_masked=log_entry.recipient_masked or "",
            message_content=log_entry.message_content or "",
            metadata={"simulate_failure": sim_failure},
        )

        next_attempt_num = (log_entry.retry_count or 0) + 1
        attempt = NotificationAttempt(
            id=uuid.uuid4(),
            notification_log_id=log_entry.id,
            attempt_number=next_attempt_num,
            provider=result.provider,
            status=result.status,
            error_message=result.error_message,
            attempted_at=now,
        )
        db.add(attempt)

        log_entry.retry_count = next_attempt_num
        log_entry.updated_at = now
        if result.success:
            log_entry.delivery_status = result.status
            log_entry.sent_at = now
            log_entry.delivered_at = now
            log_entry.next_retry_at = None
            log_entry.error_message = None
        else:
            log_entry.delivery_status = "FAILED"
            backoff_seconds = settings.NOTIFICATION_RETRY_BASE_SECONDS * (2 ** next_attempt_num)
            log_entry.next_retry_at = now + timedelta(seconds=backoff_seconds)
            log_entry.error_message = result.error_message

        AuditService.record_event(
            db,
            action="NOTIFICATION_RETRY",
            entity_type="NOTIFICATION",
            entity_id=str(log_entry.id),
            actor=actor,
            details={
                "token_id": str(log_entry.token_id),
                "attempt_number": next_attempt_num,
                "result_status": log_entry.delivery_status,
            },
        )
        db.commit()
        db.refresh(log_entry)
        return log_entry
