from __future__ import annotations
import asyncio
import hashlib
import hmac
import logging
import random
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from fastapi import HTTPException, status
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session, joinedload, selectinload

from app.config import settings
from app.models.operations import NotificationAttempt, OperationalSetting
from app.models.patient import Patient
from app.models.queue import NotificationLog, QueueToken
from app.models.staff import StaffUser
from app.schemas.operations import (
    NotificationAttemptItem,
    NotificationLogItem,
    NotificationOutboxProcessResponse,
)
from app.services.audit_service import AuditService
from app.utils.phone import mask_phone_number, validate_and_normalize_indian_phone
from app.utils.timezone import now_utc


logger = logging.getLogger("smart_queue.notifications")

DEFAULT_WHATSAPP_SIMULATION_BANNER = "WhatsApp Simulation — No real message sent."
LIVE_META_WHATSAPP_BANNER = "WhatsApp Cloud API delivery tracking active."

DELIVERED_FINAL_STATUSES = ("SIMULATED", "SENT", "DELIVERED", "READ")
TERMINAL_NO_RETRY_STATUSES = ("SIMULATED", "SENT", "DELIVERED", "READ", "SKIPPED_NO_CONSENT")
STOP_OPT_OUT_KEYWORDS = {"STOP", "UNSUBSCRIBE", "STOP ALL", "OPTOUT", "OPT OUT"}

# Meta error codes that should NOT retry automatically (permanent recipient / template / auth issues)
NON_RETRYABLE_META_ERROR_CODES = {
    "131026",  # Message undeliverable / recipient not on WhatsApp
    "131031",  # Account locked / restricted
    "131047",  # Re-engagement message outside allowed window (session mode)
    "131051",  # Unsupported message type
    "132000",  # Template param count mismatch
    "132001",  # Template does not exist
    "132005",  # Template hydrated text too long
    "132012",  # Template parameter format mismatch
    "133010",  # Phone number not registered on WhatsApp Business
    "190",     # Invalid OAuth access token
    "META_CONFIG_MISSING",
    "INVALID_RECIPIENT",
    "SKIPPED_NO_CONSENT",
}

_STATUS_RANK = {
    "GENERATED": 0,
    "QUEUED": 1,
    "SENT": 2,
    "FAILED": 2,
    "DELIVERED": 3,
    "READ": 4,
    "SIMULATED": 4,
    "SKIPPED_NO_CONSENT": 5,
}

# Lightweight async wakeup signal for immediate background outbox dispatch
_outbox_wakeup_event: Optional[asyncio.Event] = None
_outbox_event_loop: Optional[asyncio.AbstractEventLoop] = None


def register_outbox_wakeup(event: asyncio.Event, loop: asyncio.AbstractEventLoop) -> None:
    global _outbox_wakeup_event, _outbox_event_loop
    _outbox_wakeup_event = event
    _outbox_event_loop = loop


def clear_outbox_wakeup() -> None:
    global _outbox_wakeup_event, _outbox_event_loop
    _outbox_wakeup_event = None
    _outbox_event_loop = None


def trigger_outbox_wakeup() -> None:
    if _outbox_wakeup_event is not None and _outbox_event_loop is not None:
        try:
            _outbox_event_loop.call_soon_threadsafe(_outbox_wakeup_event.set)
        except Exception:
            pass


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
    external_message_id: Optional[str] = None
    provider_error_code: Optional[str] = None
    error_message: Optional[str] = None
    retryable: bool = True


class NotificationProvider(ABC):
    """Abstract provider boundary enabling MockWhatsAppProvider & MetaWhatsAppProvider interchangeability."""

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
    Simulated WhatsApp provider for development/demo verification.
    Produces simulated logs without contacting external Meta WhatsApp APIs.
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
                provider_error_code="SIMULATED_OUTAGE",
                error_message="Simulated WhatsApp gateway outage (simulation flag is enabled).",
                retryable=True,
            )

        if failure_rate > 0.0 and random.random() < failure_rate:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="SIMULATED_TRANSIENT",
                error_message="Simulated transient WhatsApp delivery failure.",
                retryable=True,
            )

        return NotificationDispatchResult(
            success=True,
            status="SIMULATED",
            provider=self.provider_name,
            external_message_id=None,
            provider_error_code=None,
            error_message=None,
        )


class MetaWhatsAppProvider(NotificationProvider):
    """
    Real Meta WhatsApp Business Cloud API provider (Graph API).
    Dispatches approved multilingual utility templates (or optional test-window text only when configured)
    and returns the accepted external wamid without ever logging secrets or raw patient phones.
    """

    provider_name: str = "META_WHATSAPP"

    def __init__(self, http_client: Optional[httpx.Client] = None):
        self._http_client = http_client

    @staticmethod
    def _strip_to_wa_digits(raw_phone: str) -> str:
        digits = "".join(ch for ch in (raw_phone or "") if ch.isdigit())
        return digits

    def build_request_payload(
        self,
        *,
        to_digits: str,
        message_content: str,
        metadata: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Optional[str]]:
        message_type = str(metadata.get("message_type") or "PATIENT_REGISTERED")
        language = str(metadata.get("language") or "en")
        use_templates = bool(settings.META_WA_USE_TEMPLATES)

        if not use_templates:
            return (
                {
                    "messaging_product": "whatsapp",
                    "recipient_type": "individual",
                    "to": to_digits,
                    "type": "text",
                    "text": {"preview_url": False, "body": message_content},
                },
                None,
            )

        test_override = (settings.META_WA_TEST_TEMPLATE_OVERRIDE or "").strip()
        if test_override:
            tpl_name = test_override
            lang_code = (settings.META_WA_TEST_TEMPLATE_LANGUAGE or "en_US").strip()
            template_obj: Dict[str, Any] = {
                "name": tpl_name,
                "language": {"code": lang_code},
            }
            return (
                {
                    "messaging_product": "whatsapp",
                    "recipient_type": "individual",
                    "to": to_digits,
                    "type": "template",
                    "template": template_obj,
                },
                tpl_name,
            )

        template_map = settings.get_meta_template_map()
        lang_map = settings.get_meta_language_map()
        tpl_name = str(
            metadata.get("template_name")
            or template_map.get(message_type, "cow_patient_registered")
        )
        lang_code = lang_map.get(language, language or "en")
        params = [str(p) for p in (metadata.get("template_params") or []) if p is not None]

        template_obj = {
            "name": tpl_name,
            "language": {"code": lang_code},
        }
        if params:
            template_obj["components"] = [
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": p} for p in params],
                }
            ]

        return (
            {
                "messaging_product": "whatsapp",
                "recipient_type": "individual",
                "to": to_digits,
                "type": "template",
                "template": template_obj,
            },
            tpl_name,
        )

    def send(
        self,
        *,
        recipient_masked: str,
        message_content: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> NotificationDispatchResult:
        meta = metadata or {}
        if bool(meta.get("simulate_failure", False)):
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="SIMULATED_OUTAGE",
                error_message="Simulated WhatsApp gateway outage (simulation flag is enabled).",
                retryable=True,
            )

        token_secret = (settings.META_WA_ACCESS_TOKEN or "").strip()
        phone_number_id = (settings.META_WA_PHONE_NUMBER_ID or "").strip()
        api_version = (settings.META_WA_API_VERSION or "v27.0").strip()

        if not token_secret or not phone_number_id:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="META_CONFIG_MISSING",
                error_message="Meta WhatsApp credentials (Phone Number ID or access token) are not configured.",
                retryable=False,
            )

        raw_phone = str(meta.get("recipient_phone") or "")
        to_digits = self._strip_to_wa_digits(raw_phone)
        if len(to_digits) < 10:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="INVALID_RECIPIENT",
                error_message="Invalid or missing recipient phone number for Meta WhatsApp dispatch.",
                retryable=False,
            )

        payload, _ = self.build_request_payload(
            to_digits=to_digits,
            message_content=message_content,
            metadata=meta,
        )
        endpoint = f"https://graph.facebook.com/{api_version}/{phone_number_id}/messages"
        headers = {
            "Authorization": f"Bearer {token_secret}",
            "Content-Type": "application/json",
        }

        try:
            if self._http_client is not None:
                resp = self._http_client.post(endpoint, json=payload, headers=headers)
            else:
                timeout = float(settings.META_WA_TIMEOUT_SECONDS or 8.0)
                with httpx.Client(timeout=timeout) as client:
                    resp = client.post(endpoint, json=payload, headers=headers)
        except httpx.TimeoutException:
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="META_TIMEOUT",
                error_message="Timed out connecting to Meta WhatsApp Cloud API.",
                retryable=True,
            )
        except httpx.RequestError as exc:
            logger.warning("Meta Graph API network error (%s)", type(exc).__name__)
            return NotificationDispatchResult(
                success=False,
                status="FAILED",
                provider=self.provider_name,
                provider_error_code="META_NETWORK_ERROR",
                error_message="Network error communicating with Meta WhatsApp Cloud API.",
                retryable=True,
            )

        if 200 <= resp.status_code < 300:
            try:
                body = resp.json()
            except Exception:
                body = {}
            messages = body.get("messages") or []
            wamid = messages[0].get("id") if messages and isinstance(messages[0], dict) else None
            return NotificationDispatchResult(
                success=True,
                status="SENT",
                provider=self.provider_name,
                external_message_id=wamid,
                provider_error_code=None,
                error_message=None,
            )

        # Parse Meta API structured error response safely
        err_code = f"HTTP_{resp.status_code}"
        err_msg = f"Meta WhatsApp API returned HTTP {resp.status_code}."
        try:
            err_body = resp.json().get("error") or {}
            if err_body.get("code") is not None:
                err_code = str(err_body.get("code"))
            meta_detail = (err_body.get("error_data") or {}).get("details")
            base_msg = err_body.get("message") or err_body.get("error_user_msg") or err_msg
            err_msg = f"{base_msg} ({meta_detail})" if meta_detail else str(base_msg)
        except Exception:
            pass

        is_retryable = (
            (resp.status_code == 429 or resp.status_code >= 500)
            and err_code not in NON_RETRYABLE_META_ERROR_CODES
        )
        if err_code in NON_RETRYABLE_META_ERROR_CODES:
            is_retryable = False

        logger.warning(
            "Meta WhatsApp API send rejected status=%s code=%s recipient=%s",
            resp.status_code,
            err_code,
            recipient_masked,
        )
        return NotificationDispatchResult(
            success=False,
            status="FAILED",
            provider=self.provider_name,
            provider_error_code=err_code[:64],
            error_message=err_msg[:500],
            retryable=is_retryable,
        )


def get_notification_provider() -> NotificationProvider:
    if settings.active_notification_provider == "META_WHATSAPP":
        return MetaWhatsAppProvider()
    return MockWhatsAppProvider()


def verify_meta_webhook_signature(raw_body: bytes, signature_header: Optional[str]) -> bool:
    """Validates Meta X-Hub-Signature-256 HMAC using META_WA_APP_SECRET in constant time."""
    app_secret = (settings.META_WA_APP_SECRET or "").strip()
    if not app_secret or not signature_header or not signature_header.startswith("sha256="):
        return False
    expected_hex = hmac.new(
        app_secret.encode("utf-8"), raw_body, hashlib.sha256
    ).hexdigest()
    provided_hex = signature_header[len("sha256="):].strip()
    return hmac.compare_digest(expected_hex, provided_hex)


class NotificationService:
    @staticmethod
    def _serialize_log_item(log_entry: NotificationLog) -> NotificationLogItem:
        token = log_entry.token
        patient = token.patient if token else None
        dept = token.department if token else None
        return NotificationLogItem(
            id=log_entry.id,
            token_id=log_entry.token_id,
            token_number=token.token_number if token else None,
            patient_name=patient.full_name if patient else None,
            department_name=dept.name if dept else None,
            channel=log_entry.channel,
            provider=log_entry.provider,
            message_type=log_entry.message_type,
            template_name=getattr(log_entry, "template_name", None),
            language=log_entry.language,
            recipient_masked=log_entry.recipient_masked,
            message_content=log_entry.message_content,
            delivery_status=log_entry.delivery_status,
            consent_captured=bool(getattr(log_entry, "consent_captured", False)),
            external_message_id=getattr(log_entry, "external_message_id", None),
            provider_error_code=getattr(log_entry, "provider_error_code", None),
            error_message=log_entry.error_message,
            retry_count=log_entry.retry_count,
            max_retries=log_entry.max_retries,
            next_retry_at=log_entry.next_retry_at,
            sent_at=log_entry.sent_at,
            delivered_at=log_entry.delivered_at,
            read_at=getattr(log_entry, "read_at", None),
            failed_at=getattr(log_entry, "failed_at", None),
            updated_at=log_entry.updated_at,
            created_at=log_entry.created_at,
            attempts=[NotificationAttemptItem.model_validate(a) for a in (log_entry.attempts or [])],
        )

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
    def build_template_params(
        *,
        message_type: str,
        patient_name: str,
        token_number: str,
        clinic_name: str,
        department_name: str,
        doctor_name: str,
        delay_minutes: Optional[int] = None,
    ) -> List[str]:
        if message_type == "PATIENT_REGISTERED":
            return [patient_name, token_number, clinic_name, department_name, doctor_name]
        if message_type == "TURN_APPROACHING":
            return [token_number, doctor_name]
        if message_type == "TOKEN_CALLED":
            return [token_number, department_name, doctor_name]
        if message_type == "PATIENT_MARKED_MISSED":
            return [token_number]
        if message_type == "TOKEN_CANCELLED":
            return [token_number, clinic_name]
        if message_type == "DOCTOR_DELAYED":
            return [token_number, doctor_name, str(delay_minutes if delay_minutes is not None else 15)]
        if message_type == "DOCTOR_UNAVAILABLE":
            return [token_number, doctor_name]
        if message_type in ("QUEUE_PAUSED", "QUEUE_RESUMED"):
            return [token_number, department_name]
        if message_type == "CONSULTATION_COMPLETED":
            return [clinic_name, token_number, doctor_name]
        return [token_number, clinic_name]

    @staticmethod
    def _build_token_template_metadata(
        token: QueueToken,
        message_type: str,
        language: str,
        delay_minutes: Optional[int] = None,
    ) -> Dict[str, Any]:
        patient = token.patient
        clinic = token.clinic
        department = token.department
        doctor = token.doctor

        params = NotificationService.build_template_params(
            message_type=message_type,
            patient_name=patient.full_name if patient else "Patient",
            token_number=token.token_number,
            clinic_name=clinic.name if clinic else "Hospital",
            department_name=department.name if department else "Department",
            doctor_name=doctor.name if doctor else "Doctor",
            delay_minutes=delay_minutes,
        )
        template_map = settings.get_meta_template_map()
        tpl_name = (
            (settings.META_WA_TEST_TEMPLATE_OVERRIDE or "").strip()
            if (settings.META_WA_TEST_TEMPLATE_OVERRIDE or "").strip()
            else template_map.get(message_type, "cow_patient_registered")
        )
        return {
            "token_id": str(token.id),
            "message_type": message_type,
            "language": language,
            "template_name": tpl_name if settings.META_WA_USE_TEMPLATES else None,
            "template_params": params,
            "recipient_phone": patient.phone_number if patient else "",
        }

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
        if op is None:
            op = db.query(OperationalSetting).order_by(OperationalSetting.created_at.asc()).first()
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
        Idempotently records & dispatches a localized WhatsApp notification inside a savepoint.
        - Under META_WHATSAPP:
            * Strict consent enforcement: NEVER sends externally unless patient.whatsapp_opt_in == True
              (records SKIPPED_NO_CONSENT cleanly).
            * When NOTIFICATION_SYNC_IN_REQUEST is False (default), queues cleanly as QUEUED
              for non-blocking outbox worker transmission without slowing queue operations.
        - Under MOCK_WHATSAPP:
            * Preserves immediate simulated logs for dev/demo & isolated test suites.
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
            consent_granted = bool(getattr(patient, "whatsapp_opt_in", False)) if patient else False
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
            is_meta = provider.provider_name == "META_WHATSAPP"
            sim_failure = NotificationService._should_simulate_failure(
                db, token, force_simulate_failure
            )
            send_meta = NotificationService._build_token_template_metadata(
                token, message_type, language, delay_minutes=delay_minutes
            )
            send_meta["simulate_failure"] = sim_failure

            with db.begin_nested():
                log_entry = NotificationLog(
                    id=uuid.uuid4(),
                    token_id=token.id,
                    idempotency_key=idempotency_key,
                    template_name=send_meta.get("template_name") if is_meta else None,
                    channel="WHATSAPP",
                    provider=provider.provider_name,
                    message_type=message_type,
                    language=language,
                    recipient_masked=recipient_masked,
                    message_content=message_content,
                    delivery_status="GENERATED",
                    consent_captured=consent_granted,
                    retry_count=0,
                    max_retries=settings.MAX_NOTIFICATION_RETRIES,
                    created_at=now,
                    updated_at=now,
                )
                db.add(log_entry)
                db.flush()

                # Strict consent gate for real Meta WhatsApp Cloud API delivery
                if is_meta and not consent_granted:
                    log_entry.delivery_status = "SKIPPED_NO_CONSENT"
                    log_entry.provider_error_code = "SKIPPED_NO_CONSENT"
                    log_entry.error_message = (
                        "Skipped outbound WhatsApp message: patient has not opted in."
                    )
                    log_entry.next_retry_at = None
                    log_entry.updated_at = now
                    db.flush()
                    return log_entry

                # Non-blocking outbox queueing for real Meta provider (unless sync mode enabled)
                if is_meta and not settings.NOTIFICATION_SYNC_IN_REQUEST and force_simulate_failure is None:
                    log_entry.delivery_status = "QUEUED"
                    log_entry.next_retry_at = now
                    log_entry.updated_at = now
                    db.flush()
                    trigger_outbox_wakeup()
                    return log_entry

                # Synchronous send (MOCK_WHATSAPP or explicit sync dispatch mode)
                result = provider.send(
                    recipient_masked=recipient_masked,
                    message_content=message_content,
                    metadata=send_meta,
                )

                attempt = NotificationAttempt(
                    id=uuid.uuid4(),
                    notification_log_id=log_entry.id,
                    attempt_number=1,
                    provider=result.provider,
                    status=result.status,
                    external_message_id=result.external_message_id,
                    provider_error_code=result.provider_error_code,
                    error_message=result.error_message,
                    attempted_at=now,
                )
                db.add(attempt)

                if result.success:
                    log_entry.delivery_status = result.status  # SIMULATED or SENT
                    log_entry.external_message_id = result.external_message_id
                    log_entry.sent_at = now
                    if result.status == "SIMULATED":
                        log_entry.delivered_at = now
                    log_entry.next_retry_at = None
                    log_entry.provider_error_code = None
                    log_entry.error_message = None
                else:
                    log_entry.delivery_status = "FAILED"
                    log_entry.retry_count = 0
                    log_entry.provider_error_code = result.provider_error_code
                    log_entry.failed_at = now
                    if result.retryable and (log_entry.max_retries or 0) > 0:
                        log_entry.next_retry_at = now + timedelta(
                            seconds=settings.NOTIFICATION_RETRY_BASE_SECONDS
                        )
                    else:
                        log_entry.next_retry_at = None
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
    def _execute_outbox_delivery(
        db: Session,
        log_entry: NotificationLog,
        *,
        provider: NotificationProvider,
        sim_failure: bool,
        now: datetime,
    ) -> str:
        """Executes single delivery attempt for a QUEUED or due FAILED outbox row cleanly."""
        token = log_entry.token
        patient = token.patient if token else None
        is_meta = provider.provider_name == "META_WHATSAPP"

        # Guard: Never duplicate already accepted Meta messages or missing consent
        if log_entry.external_message_id or log_entry.delivery_status in TERMINAL_NO_RETRY_STATUSES:
            return "SKIPPED"

        if is_meta and (not patient or not getattr(patient, "whatsapp_opt_in", False)):
            log_entry.delivery_status = "SKIPPED_NO_CONSENT"
            log_entry.consent_captured = False
            log_entry.provider_error_code = "SKIPPED_NO_CONSENT"
            log_entry.error_message = "Skipped outbound WhatsApp message: patient opted out or has not consented."
            log_entry.next_retry_at = None
            log_entry.updated_at = now
            return "SKIPPED"

        delay_mins: Optional[int] = None
        if token and token.doctor and token.doctor.estimated_delay_minutes is not None:
            delay_mins = token.doctor.estimated_delay_minutes

        send_meta = NotificationService._build_token_template_metadata(
            token,
            log_entry.message_type,
            log_entry.language or "en",
            delay_minutes=delay_mins,
        )
        if log_entry.template_name:
            send_meta["template_name"] = log_entry.template_name
        send_meta["simulate_failure"] = sim_failure

        is_first_attempt = (log_entry.delivery_status == "QUEUED") and (len(log_entry.attempts or []) == 0)
        next_retry_num = 0 if is_first_attempt else (log_entry.retry_count or 0) + 1
        attempt_num = len(log_entry.attempts or []) + 1

        result = provider.send(
            recipient_masked=log_entry.recipient_masked or "",
            message_content=log_entry.message_content or "",
            metadata=send_meta,
        )

        attempt = NotificationAttempt(
            id=uuid.uuid4(),
            notification_log_id=log_entry.id,
            attempt_number=attempt_num,
            provider=result.provider,
            status=result.status,
            external_message_id=result.external_message_id,
            provider_error_code=result.provider_error_code,
            error_message=result.error_message,
            attempted_at=now,
        )
        db.add(attempt)

        log_entry.provider = result.provider
        log_entry.retry_count = next_retry_num
        log_entry.updated_at = now
        if result.success:
            log_entry.delivery_status = result.status  # SIMULATED or SENT
            log_entry.external_message_id = result.external_message_id
            log_entry.sent_at = now
            if result.status == "SIMULATED":
                log_entry.delivered_at = now
            log_entry.next_retry_at = None
            log_entry.provider_error_code = None
            log_entry.error_message = None
            return "SENT"

        log_entry.delivery_status = "FAILED"
        log_entry.provider_error_code = result.provider_error_code
        log_entry.failed_at = now
        log_entry.error_message = result.error_message
        max_r = log_entry.max_retries or settings.MAX_NOTIFICATION_RETRIES
        if not result.retryable or next_retry_num >= max_r:
            log_entry.next_retry_at = None
        else:
            exp = max(0, next_retry_num)
            backoff_seconds = settings.NOTIFICATION_RETRY_BASE_SECONDS * (2 ** exp)
            log_entry.next_retry_at = now + timedelta(seconds=backoff_seconds)
        return "FAILED"

    @staticmethod
    def process_outbox_batch(
        db: Session,
        limit: int = 25,
        include_queued: bool = True,
        include_due_retries: bool = True,
    ) -> NotificationOutboxProcessResponse:
        """
        Persistent outbox worker processing QUEUED initial sends & due FAILED backoff retries
        safely using row locks on PostgreSQL to prevent duplicate sends across workers.
        """
        now = now_utc()
        conditions = []
        if include_queued:
            conditions.append(NotificationLog.delivery_status == "QUEUED")
        if include_due_retries:
            conditions.append(
                and_(
                    NotificationLog.delivery_status == "FAILED",
                    NotificationLog.retry_count < NotificationLog.max_retries,
                    NotificationLog.next_retry_at.isnot(None),
                    NotificationLog.next_retry_at <= now,
                )
            )
        if not conditions:
            return NotificationOutboxProcessResponse(processed_count=0)

        query = (
            db.query(NotificationLog)
            .options(
                selectinload(NotificationLog.attempts),
                joinedload(NotificationLog.token).joinedload(QueueToken.patient),
                joinedload(NotificationLog.token).joinedload(QueueToken.clinic),
                joinedload(NotificationLog.token).joinedload(QueueToken.department),
                joinedload(NotificationLog.token).joinedload(QueueToken.doctor),
            )
            .filter(
                NotificationLog.external_message_id.is_(None),
                or_(*conditions),
            )
            .order_by(NotificationLog.created_at.asc())
            .limit(limit)
        )
        bind = db.get_bind()
        if bind is not None and bind.dialect.name == "postgresql":
            query = query.with_for_update(skip_locked=True)

        rows = query.all()
        if not rows:
            return NotificationOutboxProcessResponse(processed_count=0)

        provider = get_notification_provider()
        sent_cnt = 0
        failed_cnt = 0
        skipped_cnt = 0

        for row in rows:
            sim_failure = NotificationService._should_simulate_failure(db, row.token, None)
            outcome = NotificationService._execute_outbox_delivery(
                db, row, provider=provider, sim_failure=sim_failure, now=now
            )
            if outcome == "SENT":
                sent_cnt += 1
            elif outcome == "FAILED":
                failed_cnt += 1
            else:
                skipped_cnt += 1

        db.commit()
        return NotificationOutboxProcessResponse(
            processed_count=len(rows),
            sent_count=sent_cnt,
            failed_count=failed_cnt,
            skipped_count=skipped_cnt,
        )

    @staticmethod
    def get_token_notifications(db: Session, token_id: uuid.UUID) -> List[NotificationLog]:
        token = db.query(QueueToken).filter(QueueToken.id == token_id).first()
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested token was not found.",
            )
        return (
            db.query(NotificationLog)
            .options(
                selectinload(NotificationLog.attempts),
                joinedload(NotificationLog.token).joinedload(QueueToken.patient),
                joinedload(NotificationLog.token).joinedload(QueueToken.department),
            )
            .filter(NotificationLog.token_id == token_id)
            .order_by(NotificationLog.created_at.asc())
            .all()
        )

    @staticmethod
    def get_token_notifications_with_meta(
        db: Session, token_id: uuid.UUID
    ) -> Tuple[QueueToken, List[NotificationLogItem]]:
        token = (
            db.query(QueueToken)
            .options(joinedload(QueueToken.patient))
            .filter(QueueToken.id == token_id)
            .first()
        )
        if not token:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Requested token was not found.",
            )
        logs = (
            db.query(NotificationLog)
            .options(
                selectinload(NotificationLog.attempts),
                joinedload(NotificationLog.token).joinedload(QueueToken.patient),
                joinedload(NotificationLog.token).joinedload(QueueToken.department),
            )
            .filter(NotificationLog.token_id == token_id)
            .order_by(NotificationLog.created_at.asc())
            .all()
        )
        return token, [NotificationService._serialize_log_item(item) for item in logs]

    @staticmethod
    def list_notifications(
        db: Session,
        *,
        status_filter: Optional[str] = None,
        token_number: Optional[str] = None,
        department_id: Optional[uuid.UUID] = None,
        limit: int = 50,
    ) -> List[NotificationLogItem]:
        query = db.query(NotificationLog).options(
            selectinload(NotificationLog.attempts),
            joinedload(NotificationLog.token).joinedload(QueueToken.patient),
            joinedload(NotificationLog.token).joinedload(QueueToken.department),
        )
        if status_filter and status_filter.upper() != "ALL":
            query = query.filter(NotificationLog.delivery_status == status_filter.upper())
        if token_number or department_id:
            query = query.join(QueueToken, QueueToken.id == NotificationLog.token_id)
            if token_number:
                cleaned = token_number.strip().upper()
                query = query.filter(QueueToken.token_number.ilike(f"%{cleaned}%"))
            if department_id:
                query = query.filter(QueueToken.department_id == department_id)

        rows = (
            query.order_by(NotificationLog.created_at.desc())
            .limit(limit)
            .all()
        )
        return [NotificationService._serialize_log_item(r) for r in rows]

    @staticmethod
    def list_failed_notifications(db: Session, limit: int = 50) -> List[NotificationLog]:
        return (
            db.query(NotificationLog)
            .options(
                selectinload(NotificationLog.attempts),
                joinedload(NotificationLog.token).joinedload(QueueToken.patient),
                joinedload(NotificationLog.token).joinedload(QueueToken.department),
            )
            .filter(NotificationLog.delivery_status == "FAILED")
            .order_by(NotificationLog.created_at.desc())
            .limit(limit)
            .all()
        )

    @staticmethod
    def list_failed_notification_items(
        db: Session, limit: int = 50
    ) -> List[NotificationLogItem]:
        rows = NotificationService.list_failed_notifications(db=db, limit=limit)
        return [NotificationService._serialize_log_item(row) for row in rows]

    @staticmethod
    def retry_notification(
        db: Session,
        *,
        notification_id: uuid.UUID,
        actor: Optional[StaffUser] = None,
        override_clear_simulation_failure: bool = False,
    ) -> NotificationLog:
        log_entry = (
            db.query(NotificationLog)
            .options(
                selectinload(NotificationLog.attempts),
                joinedload(NotificationLog.token).joinedload(QueueToken.patient),
                joinedload(NotificationLog.token).joinedload(QueueToken.clinic),
                joinedload(NotificationLog.token).joinedload(QueueToken.department),
                joinedload(NotificationLog.token).joinedload(QueueToken.doctor),
            )
            .filter(NotificationLog.id == notification_id)
            .first()
        )
        if not log_entry:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Notification log record not found.",
            )

        if log_entry.delivery_status in DELIVERED_FINAL_STATUSES or log_entry.external_message_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This notification has already been accepted/delivered; duplicate send blocked.",
            )

        if log_entry.delivery_status == "SKIPPED_NO_CONSENT":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot retry: patient has opted out or did not consent to WhatsApp notifications.",
            )

        if log_entry.delivery_status == "QUEUED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This notification is already queued in the outbox for delivery.",
            )

        if (log_entry.retry_count or 0) >= (log_entry.max_retries or settings.MAX_NOTIFICATION_RETRIES):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Maximum bounded retry limit ({log_entry.max_retries}) reached for this notification."
                ),
            )

        now = now_utc()
        token = log_entry.token
        patient = token.patient if token else None
        provider = get_notification_provider()

        # Re-enforce consent on every retry under real Meta provider
        if provider.provider_name == "META_WHATSAPP" and (
            not patient or not getattr(patient, "whatsapp_opt_in", False)
        ):
            log_entry.delivery_status = "SKIPPED_NO_CONSENT"
            log_entry.consent_captured = False
            log_entry.provider_error_code = "SKIPPED_NO_CONSENT"
            log_entry.error_message = (
                "Retry aborted: patient is no longer opted in to WhatsApp notifications."
            )
            log_entry.next_retry_at = None
            log_entry.updated_at = now
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot retry: patient opted out of WhatsApp notifications.",
            )

        sim_failure = (
            False
            if override_clear_simulation_failure
            else NotificationService._should_simulate_failure(db, token, None)
        )

        # Preserve retry backoff exponent for explicit manual retry (next_retry_num = retry_count + 1)
        next_retry_num = (log_entry.retry_count or 0) + 1
        attempt_num = len(log_entry.attempts or []) + 1
        delay_mins = token.doctor.estimated_delay_minutes if token and token.doctor else None
        send_meta = NotificationService._build_token_template_metadata(
            token,
            log_entry.message_type,
            log_entry.language or "en",
            delay_minutes=delay_mins,
        )
        if log_entry.template_name:
            send_meta["template_name"] = log_entry.template_name
        send_meta["simulate_failure"] = sim_failure

        result = provider.send(
            recipient_masked=log_entry.recipient_masked or "",
            message_content=log_entry.message_content or "",
            metadata=send_meta,
        )

        attempt = NotificationAttempt(
            id=uuid.uuid4(),
            notification_log_id=log_entry.id,
            attempt_number=attempt_num,
            provider=result.provider,
            status=result.status,
            external_message_id=result.external_message_id,
            provider_error_code=result.provider_error_code,
            error_message=result.error_message,
            attempted_at=now,
        )
        db.add(attempt)

        log_entry.provider = result.provider
        log_entry.retry_count = next_retry_num
        log_entry.updated_at = now
        if result.success:
            log_entry.delivery_status = result.status
            log_entry.external_message_id = result.external_message_id
            log_entry.sent_at = now
            if result.status == "SIMULATED":
                log_entry.delivered_at = now
            log_entry.next_retry_at = None
            log_entry.provider_error_code = None
            log_entry.error_message = None
        else:
            log_entry.delivery_status = "FAILED"
            log_entry.provider_error_code = result.provider_error_code
            log_entry.failed_at = now
            max_r = log_entry.max_retries or settings.MAX_NOTIFICATION_RETRIES
            if not result.retryable or next_retry_num >= max_r:
                log_entry.next_retry_at = None
            else:
                backoff_seconds = settings.NOTIFICATION_RETRY_BASE_SECONDS * (2 ** next_retry_num)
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
                "token_number": token.token_number if token else None,
                "provider": result.provider,
                "retry_count": next_retry_num,
                "attempt_number": attempt_num,
                "result_status": log_entry.delivery_status,
            },
        )
        db.commit()
        db.refresh(log_entry)
        return log_entry

    @staticmethod
    def retry_notification_item(
        db: Session,
        *,
        notification_id: uuid.UUID,
        actor: Optional[StaffUser] = None,
        override_clear_simulation_failure: bool = False,
    ) -> NotificationLogItem:
        updated = NotificationService.retry_notification(
            db=db,
            notification_id=notification_id,
            actor=actor,
            override_clear_simulation_failure=override_clear_simulation_failure,
        )
        return NotificationService._serialize_log_item(updated)

    @staticmethod
    def process_due_retries(db: Session, limit: int = 20) -> int:
        """Executes bounded backoff retries for failed records whose next_retry_at is due."""
        res = NotificationService.process_outbox_batch(
            db=db, limit=limit, include_queued=False, include_due_retries=True
        )
        return res.processed_count

    @staticmethod
    def _parse_webhook_timestamp(raw_ts: Any) -> datetime:
        try:
            return datetime.fromtimestamp(int(raw_ts), tz=timezone.utc)
        except Exception:
            return now_utc()

    @staticmethod
    def _extract_inbound_command(msg_obj: Dict[str, Any]) -> str:
        mtype = msg_obj.get("type")
        if mtype == "text":
            return str((msg_obj.get("text") or {}).get("body") or "").strip().upper()
        if mtype == "button":
            return str((msg_obj.get("button") or {}).get("text") or "").strip().upper()
        if mtype == "interactive":
            inter = msg_obj.get("interactive") or {}
            if "button_reply" in inter:
                return str((inter["button_reply"] or {}).get("title") or "").strip().upper()
        return ""

    @staticmethod
    def process_meta_webhook_payload(db: Session, payload: Dict[str, Any]) -> Dict[str, int]:
        """
        Idempotently processes Meta WhatsApp Cloud API webhook callbacks:
        - Status updates (`sent`, `delivered`, `read`, `failed`) matched strictly by external `wamid`.
        - Inbound `STOP` / `UNSUBSCRIBE` replies revoking patient WhatsApp consent cleanly.
        Logs zero sensitive phone numbers or secrets.
        """
        statuses_updated = 0
        opt_outs_processed = 0
        entries = payload.get("entry") or []
        now = now_utc()

        for entry in entries:
            for change in entry.get("changes") or []:
                val = change.get("value") or {}

                # 1. Process delivery / read / failure statuses
                for st in val.get("statuses") or []:
                    wamid = str(st.get("id") or "").strip()
                    raw_status = str(st.get("status") or "").strip().lower()
                    if not wamid or not raw_status:
                        continue

                    status_map = {
                        "sent": "SENT",
                        "delivered": "DELIVERED",
                        "read": "READ",
                        "failed": "FAILED",
                    }
                    mapped = status_map.get(raw_status)
                    if not mapped:
                        continue

                    log_entry = (
                        db.query(NotificationLog)
                        .options(selectinload(NotificationLog.attempts))
                        .filter(NotificationLog.external_message_id == wamid)
                        .first()
                    )
                    if not log_entry:
                        continue

                    event_ts = NotificationService._parse_webhook_timestamp(st.get("timestamp"))
                    cur_status = log_entry.delivery_status or "SENT"

                    # Populate milestone timestamps monotonically regardless of delivery ordering
                    if mapped == "SENT" and log_entry.sent_at is None:
                        log_entry.sent_at = event_ts
                    elif mapped == "DELIVERED":
                        if log_entry.delivered_at is None:
                            log_entry.delivered_at = event_ts
                        if log_entry.sent_at is None:
                            log_entry.sent_at = event_ts
                    elif mapped == "READ":
                        if log_entry.read_at is None:
                            log_entry.read_at = event_ts
                        if log_entry.delivered_at is None:
                            log_entry.delivered_at = event_ts
                        if log_entry.sent_at is None:
                            log_entry.sent_at = event_ts

                    if mapped == "FAILED":
                        errs = st.get("errors") or []
                        first_err = errs[0] if errs and isinstance(errs[0], dict) else {}
                        err_code = (
                            str(first_err.get("code"))
                            if first_err.get("code") is not None
                            else "META_DELIVERY_FAILED"
                        )
                        err_detail = (first_err.get("error_data") or {}).get("details")
                        err_msg = str(
                            first_err.get("message")
                            or first_err.get("title")
                            or "Meta reported WhatsApp delivery failure."
                        )
                        if err_detail:
                            err_msg = f"{err_msg} ({err_detail})"

                        if cur_status == "FAILED" and log_entry.provider_error_code == err_code:
                            continue  # Idempotent repeat callback
                        # Never let late failure regress an already DELIVERED/READ record
                        if _STATUS_RANK.get(cur_status, 0) > _STATUS_RANK["SENT"]:
                            continue

                        log_entry.delivery_status = "FAILED"
                        log_entry.provider_error_code = err_code[:64]
                        log_entry.error_message = err_msg[:500]
                        log_entry.failed_at = event_ts
                        log_entry.next_retry_at = None  # Permanent async delivery rejection after send
                        log_entry.updated_at = now
                        db.add(
                            NotificationAttempt(
                                id=uuid.uuid4(),
                                notification_log_id=log_entry.id,
                                attempt_number=len(log_entry.attempts or []) + 1,
                                provider="META_WHATSAPP_WEBHOOK",
                                status="FAILED",
                                external_message_id=wamid,
                                provider_error_code=err_code[:64],
                                error_message=err_msg[:500],
                                attempted_at=event_ts,
                            )
                        )
                        statuses_updated += 1
                        continue

                    # Skip duplicate or out-of-order lower/equal status rank
                    if cur_status == mapped or _STATUS_RANK.get(cur_status, 0) >= _STATUS_RANK.get(mapped, 0):
                        continue

                    log_entry.delivery_status = mapped
                    log_entry.provider_error_code = None
                    log_entry.error_message = None
                    log_entry.next_retry_at = None
                    log_entry.updated_at = now
                    db.add(
                        NotificationAttempt(
                            id=uuid.uuid4(),
                            notification_log_id=log_entry.id,
                            attempt_number=len(log_entry.attempts or []) + 1,
                            provider="META_WHATSAPP_WEBHOOK",
                            status=mapped,
                            external_message_id=wamid,
                            attempted_at=event_ts,
                        )
                    )
                    statuses_updated += 1

                # 2. Process inbound STOP / UNSUBSCRIBE consent opt-outs
                for msg_obj in val.get("messages") or []:
                    cmd_text = NotificationService._extract_inbound_command(msg_obj)
                    if cmd_text not in STOP_OPT_OUT_KEYWORDS:
                        continue
                    sender_raw = str(msg_obj.get("from") or "").strip()
                    if not sender_raw:
                        continue

                    ok_phone, normalized_phone, _ = validate_and_normalize_indian_phone(sender_raw)
                    lookup_candidates = [sender_raw, f"+{sender_raw.lstrip('+')}"]
                    if ok_phone:
                        lookup_candidates.append(normalized_phone)

                    matched_patients = (
                        db.query(Patient)
                        .filter(Patient.phone_number.in_(list(set(lookup_candidates))))
                        .all()
                    )
                    if not matched_patients:
                        continue

                    event_ts = NotificationService._parse_webhook_timestamp(msg_obj.get("timestamp"))
                    patient_ids = []
                    for p in matched_patients:
                        if p.whatsapp_opt_in:
                            p.whatsapp_opt_in = False
                            p.whatsapp_consent_updated_at = event_ts
                            p.whatsapp_opt_in_source = "WHATSAPP_WEBHOOK_STOP"
                            p.updated_at = now
                            opt_outs_processed += 1
                        patient_ids.append(p.id)

                    # Cancel any queued/retryable pending outbox items for those patients
                    pending_logs = (
                        db.query(NotificationLog)
                        .join(QueueToken, QueueToken.id == NotificationLog.token_id)
                        .filter(
                            QueueToken.patient_id.in_(patient_ids),
                            NotificationLog.delivery_status.in_(("QUEUED", "FAILED")),
                            NotificationLog.external_message_id.is_(None),
                        )
                        .all()
                    )
                    for plog in pending_logs:
                        plog.delivery_status = "SKIPPED_NO_CONSENT"
                        plog.consent_captured = False
                        plog.provider_error_code = "SKIPPED_NO_CONSENT"
                        plog.error_message = "Stopped via patient WhatsApp STOP/UNSUBSCRIBE opt-out."
                        plog.next_retry_at = None
                        plog.updated_at = now

                    AuditService.record_event(
                        db,
                        action="WHATSAPP_OPT_OUT_WEBHOOK",
                        entity_type="PATIENT",
                        entity_id=str(patient_ids[0]),
                        actor=None,
                        reason=f"Inbound WhatsApp {cmd_text}",
                        details={
                            "matched_patient_count": len(patient_ids),
                            "recipient_masked": mask_phone_number(
                                normalized_phone if ok_phone else sender_raw
                            ),
                            "command": cmd_text,
                        },
                    )

        db.commit()
        return {
            "statuses_updated": statuses_updated,
            "opt_outs_processed": opt_outs_processed,
        }
