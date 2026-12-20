import hashlib
import hmac
import json
import uuid
from datetime import timedelta

import httpx

from app.config import settings
from app.models.queue import NotificationLog, QueueToken
from app.services.notification_service import (
    MetaWhatsAppProvider,
    NotificationService,
)
from app.utils.timezone import now_utc


def _configure_meta_settings(
    monkeypatch,
    *,
    use_templates: bool = True,
    test_override: str = "",
    sync_in_request: bool = False,
):
    monkeypatch.setattr(settings, "NOTIFICATION_PROVIDER", "META_WHATSAPP")
    monkeypatch.setattr(settings, "META_WA_API_VERSION", "v27.0")
    monkeypatch.setattr(settings, "META_WA_ACCESS_TOKEN", "meta-test-token-secret")
    monkeypatch.setattr(settings, "META_WA_PHONE_NUMBER_ID", "99887766554433")
    monkeypatch.setattr(settings, "META_WA_BUSINESS_ACCOUNT_ID", "11223344556677")
    monkeypatch.setattr(settings, "META_WA_APP_SECRET", "meta-app-secret-for-tests")
    monkeypatch.setattr(settings, "META_WA_VERIFY_TOKEN", "meta-verify-token-xyz")
    monkeypatch.setattr(settings, "META_WA_USE_TEMPLATES", use_templates)
    monkeypatch.setattr(settings, "META_WA_TEST_TEMPLATE_OVERRIDE", test_override)
    monkeypatch.setattr(settings, "META_WA_TEST_TEMPLATE_LANGUAGE", "en_US")
    monkeypatch.setattr(settings, "NOTIFICATION_SYNC_IN_REQUEST", sync_in_request)
    monkeypatch.setattr(settings, "NOTIFICATION_WORKER_ENABLED", False)


def _sign_payload(body_bytes: bytes, secret: str = "meta-app-secret-for-tests") -> str:
    digest = hmac.new(secret.encode("utf-8"), body_bytes, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _register(
    client,
    sample_facility,
    *,
    full_name: str,
    phone: str,
    lang: str = "en",
    opt_in: bool = False,
    source: str = "WEB",
):
    payload = {
        "full_name": full_name,
        "phone_number": phone,
        "preferred_language": lang,
        "clinic_id": str(sample_facility["clinic"].id),
        "department_id": str(sample_facility["department"].id),
        "doctor_id": str(sample_facility["doctor"].id),
        "registration_source": source,
        "whatsapp_opt_in": opt_in,
    }
    res = client.post("/api/patients/register", json=payload)
    assert res.status_code == 201, res.text
    return res.json()


def test_meta_1_provider_sends_multilingual_utility_templates_and_override(monkeypatch):
    _configure_meta_settings(monkeypatch, use_templates=True, test_override="")
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(
            {
                "url": str(request.url),
                "auth": request.headers.get("Authorization"),
                "json": json.loads(request.content.decode("utf-8")),
            }
        )
        return httpx.Response(
            200,
            json={
                "messaging_product": "whatsapp",
                "contacts": [{"input": "919876543210", "wa_id": "919876543210"}],
                "messages": [{"id": f"wamid.test.{len(captured)}"}],
            },
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(handler))
    provider = MetaWhatsAppProvider(http_client=mock_http)

    for idx, (lang, expected_lang) in enumerate([("en", "en"), ("hi", "hi"), ("mr", "mr")], start=1):
        res = provider.send(
            recipient_masked="XXXXXX3210",
            message_content="Fallback text",
            metadata={
                "recipient_phone": "+919876543210",
                "message_type": "TOKEN_CALLED",
                "language": lang,
                "template_params": ["Aarav", "GM-001", "General Medicine"],
            },
        )
        assert res.success is True
        assert res.status == "SENT"
        assert res.external_message_id == f"wamid.test.{idx}"
        req = captured[-1]
        assert req["url"] == "https://graph.facebook.com/v27.0/99887766554433/messages"
        assert req["auth"] == "Bearer meta-test-token-secret"
        assert req["json"]["type"] == "template"
        assert req["json"]["to"] == "919876543210"
        assert req["json"]["template"]["name"] == "cow_token_called"
        assert req["json"]["template"]["language"]["code"] == expected_lang
        assert len(req["json"]["template"]["components"][0]["parameters"]) == 3

    # Verify hello_world test-mode override produces clean template payload with no param mismatch
    monkeypatch.setattr(settings, "META_WA_TEST_TEMPLATE_OVERRIDE", "hello_world")
    monkeypatch.setattr(settings, "META_WA_TEST_TEMPLATE_LANGUAGE", "en_US")
    res_hw = provider.send(
        recipient_masked="XXXXXX3210",
        message_content="Hello",
        metadata={"recipient_phone": "+919876543210", "message_type": "PATIENT_REGISTERED"},
    )
    assert res_hw.success is True
    assert captured[-1]["json"]["template"] == {"name": "hello_world", "language": {"code": "en_US"}}


def test_meta_2_consent_strictly_enforced_no_opt_in_zero_http_calls(client, staff_client, db_session, sample_facility, monkeypatch):
    _configure_meta_settings(monkeypatch, sync_in_request=False)
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(200, json={"messages": [{"id": "wamid.unexpected"}]})

    provider = MetaWhatsAppProvider(http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr("app.services.notification_service.get_notification_provider", lambda: provider)

    reg = _register(
        client,
        sample_facility,
        full_name="No Consent Patient",
        phone="9876501001",
        lang="hi",
        opt_in=False,
    )

    outbox_res = staff_client.post("/api/staff/notifications/process-outbox")
    assert outbox_res.status_code == 200, outbox_res.text
    assert len(captured) == 0

    feed_res = client.get(f"/api/tokens/{reg['token_id']}/notifications")
    assert feed_res.status_code == 200, feed_res.text
    feed = feed_res.json()
    assert feed["provider"] == "META_WHATSAPP"
    assert feed["is_simulation"] is False
    assert feed["whatsapp_opt_in"] is False
    assert len(feed["notifications"]) == 1
    assert feed["notifications"][0]["delivery_status"] == "SKIPPED_NO_CONSENT"
    assert feed["notifications"][0]["external_message_id"] is None

    # Staff manual retry of SKIPPED_NO_CONSENT must be rejected (409)
    notif_id = feed["notifications"][0]["id"]
    retry_res = staff_client.post(f"/api/staff/notifications/{notif_id}/retry")
    assert retry_res.status_code == 409
    assert len(captured) == 0


def test_meta_3_consented_patient_outbox_delivery_and_duplicate_block(client, staff_client, sample_facility, monkeypatch):
    _configure_meta_settings(monkeypatch, sync_in_request=False)
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json={"messages": [{"id": f"wamid.consented.{len(captured)}"}]})

    provider = MetaWhatsAppProvider(http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr("app.services.notification_service.get_notification_provider", lambda: provider)

    reg = _register(
        client,
        sample_facility,
        full_name="Consented Patient",
        phone="9876501002",
        lang="mr",
        opt_in=True,
    )

    # Registration must stay decoupled/queued without waiting on Meta HTTP inside registration request
    assert len(captured) == 0
    feed_before = client.get(f"/api/tokens/{reg['token_id']}/notifications").json()
    assert feed_before["notifications"][0]["delivery_status"] == "QUEUED"

    # Process outbox dispatches once and persists wamid
    proc1 = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc1.status_code == 200
    assert proc1.json()["processed_count"] == 1
    assert proc1.json()["sent_count"] == 1
    assert len(captured) == 1
    assert captured[0]["template"]["name"] == "cow_patient_registered"
    assert captured[0]["template"]["language"]["code"] == "mr"

    # Running outbox again must NOT duplicate an already-SENT message
    proc2 = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc2.status_code == 200
    assert proc2.json()["processed_count"] == 0
    assert len(captured) == 1

    # Manual retry of an already-accepted Meta message must return 409 Conflict
    notif_id = feed_before["notifications"][0]["id"]
    retry_res = staff_client.post(f"/api/staff/notifications/{notif_id}/retry")
    assert retry_res.status_code == 409
    assert len(captured) == 1


def test_meta_4_api_failure_keeps_queue_intact_and_handles_backoff_and_permanent_errors(
    client, staff_client, db_session, sample_facility, monkeypatch
):
    _configure_meta_settings(monkeypatch, sync_in_request=False)
    dept_id = str(sample_facility["department"].id)
    mode = {"behavior": "server_error", "seq": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if mode["behavior"] == "server_error":
            return httpx.Response(
                500,
                json={"error": {"message": "Meta temporary error", "code": 2}},
            )
        if mode["behavior"] == "permanent_error":
            return httpx.Response(
                400,
                json={"error": {"message": "Recipient not on WhatsApp", "code": 131026}},
            )
        mode["seq"] += 1
        return httpx.Response(200, json={"messages": [{"id": f"wamid.recovered.{mode['seq']}"}]})

    provider = MetaWhatsAppProvider(http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr("app.services.notification_service.get_notification_provider", lambda: provider)

    reg = _register(
        client,
        sample_facility,
        full_name="Transient Test",
        phone="9876501003",
        lang="en",
        opt_in=True,
    )

    # First clear registration alert cleanly
    mode["behavior"] = "ok"
    assert staff_client.post("/api/staff/notifications/process-outbox").json()["sent_count"] == 1

    # Simulate Meta 500 during Call Next -> queue call-next MUST still succeed cleanly!
    mode["behavior"] = "server_error"
    call_res = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert call_res.status_code == 200, call_res.text
    assert call_res.json()["called_token"]["status"] == "CALLED"

    # Worker processes TOKEN_CALLED queued alert -> records FAILED with bounded backoff
    proc_fail = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc_fail.status_code == 200
    assert proc_fail.json()["failed_count"] == 1

    call_log = (
        db_session.query(NotificationLog)
        .filter(
            NotificationLog.token_id == uuid.UUID(reg["token_id"]),
            NotificationLog.message_type == "TOKEN_CALLED",
        )
        .first()
    )
    assert call_log is not None
    assert call_log.delivery_status == "FAILED"
    assert call_log.retry_count == 0
    assert len(call_log.attempts) == 1
    assert call_log.next_retry_at is not None

    # Advance next_retry_at while still failing -> increments retry_count to 1 cleanly
    call_log.next_retry_at = now_utc() - timedelta(seconds=5)
    db_session.commit()
    assert staff_client.post("/api/staff/notifications/process-outbox").json()["failed_count"] == 1
    db_session.refresh(call_log)
    assert call_log.retry_count == 1
    assert len(call_log.attempts) == 2

    # Advance next_retry_at and allow recovery -> recovers cleanly
    call_log.next_retry_at = now_utc() - timedelta(seconds=5)
    db_session.commit()
    mode["behavior"] = "ok"

    proc_recover = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc_recover.status_code == 200
    assert proc_recover.json()["sent_count"] == 1
    db_session.refresh(call_log)
    assert call_log.delivery_status == "SENT"
    assert call_log.external_message_id == "wamid.recovered.2"

    # Permanent error 131026 must NOT schedule auto-retry (next_retry_at is None)
    reg2 = _register(
        client,
        sample_facility,
        full_name="Permanent Fail Test",
        phone="9876501004",
        lang="en",
        opt_in=True,
    )
    mode["behavior"] = "permanent_error"
    proc_perm = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc_perm.status_code == 200
    assert proc_perm.json()["failed_count"] == 1

    perm_log = (
        db_session.query(NotificationLog)
        .filter(NotificationLog.token_id == uuid.UUID(reg2["token_id"]))
        .first()
    )
    assert perm_log.delivery_status == "FAILED"
    assert perm_log.provider_error_code == "131026"
    assert perm_log.next_retry_at is None


def test_meta_5_opt_out_stops_queued_and_retry_without_changing_queue_position(
    client, staff_client, db_session, sample_facility, monkeypatch
):
    _configure_meta_settings(monkeypatch, sync_in_request=False)
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(200, json={"messages": [{"id": "wamid.blocked"}]})

    provider = MetaWhatsAppProvider(http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr("app.services.notification_service.get_notification_provider", lambda: provider)

    reg = _register(
        client,
        sample_facility,
        full_name="Opt Out Mid Queue",
        phone="9876501005",
        lang="en",
        opt_in=True,
    )
    pos_before = client.get(f"/api/tokens/{reg['token_id']}/position").json()
    assert pos_before["queue_position"] == 1

    # Patient opts out via endpoint while notification is still QUEUED
    opt_out_res = client.post(
        f"/api/tokens/{reg['token_id']}/whatsapp-consent",
        json={"whatsapp_opt_in": False, "source": "WEB"},
    )
    assert opt_out_res.status_code == 200
    assert opt_out_res.json()["whatsapp_opt_in"] is False

    # Queue position and token status are completely preserved
    pos_after = client.get(f"/api/tokens/{reg['token_id']}/position").json()
    assert pos_after["status"] == "WAITING"
    assert pos_after["queue_position"] == 1

    # Outbox processing skips without sending HTTP to Meta
    proc = staff_client.post("/api/staff/notifications/process-outbox")
    assert proc.status_code == 200
    assert len(captured) == 0

    feed = client.get(f"/api/tokens/{reg['token_id']}/notifications").json()
    assert feed["notifications"][0]["delivery_status"] == "SKIPPED_NO_CONSENT"


def test_meta_6_webhooks_verify_hmac_monotonic_statuses_and_inbound_stop(
    client, staff_client, db_session, sample_facility, monkeypatch
):
    _configure_meta_settings(monkeypatch, sync_in_request=False)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"messages": [{"id": "wamid.track.555"}]})

    provider = MetaWhatsAppProvider(http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr("app.services.notification_service.get_notification_provider", lambda: provider)

    # 1. GET webhook verification challenge
    ok_get = client.get(
        "/api/webhooks/whatsapp",
        params={
            "hub.mode": "subscribe",
            "hub.verify_token": "meta-verify-token-xyz",
            "hub.challenge": "CHALLENGE_ABC_99",
        },
    )
    assert ok_get.status_code == 200
    assert ok_get.text == "CHALLENGE_ABC_99"

    bad_get = client.get(
        "/api/webhooks/whatsapp",
        params={
            "hub.mode": "subscribe",
            "hub.verify_token": "wrong-token",
            "hub.challenge": "CHALLENGE_ABC_99",
        },
    )
    assert bad_get.status_code == 403

    # 2. Dispatch message -> gets wamid.track.555
    reg = _register(
        client,
        sample_facility,
        full_name="Webhook Patient",
        phone="9876501006",
        lang="en",
        opt_in=True,
    )
    assert staff_client.post("/api/staff/notifications/process-outbox").json()["sent_count"] == 1

    # 3. Invalid signature rejected with 403
    bad_body = json.dumps({"entry": []}).encode("utf-8")
    bad_post = client.post(
        "/api/webhooks/whatsapp",
        content=bad_body,
        headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=invalid"},
    )
    assert bad_post.status_code == 403

    # 4. Signed DELIVERED -> READ -> duplicate/out-of-order DELIVERED stays READ
    for status_name in ("delivered", "read", "delivered"):
        event_body = json.dumps(
            {
                "object": "whatsapp_business_account",
                "entry": [
                    {
                        "id": "11223344556677",
                        "changes": [
                            {
                                "field": "messages",
                                "value": {
                                    "statuses": [
                                        {
                                            "id": "wamid.track.555",
                                            "status": status_name,
                                            "timestamp": "1766200000",
                                        }
                                    ]
                                },
                            }
                        ],
                    }
                ],
            }
        ).encode("utf-8")
        wh_res = client.post(
            "/api/webhooks/whatsapp",
            content=event_body,
            headers={
                "Content-Type": "application/json",
                "X-Hub-Signature-256": _sign_payload(event_body),
            },
        )
        assert wh_res.status_code == 200, wh_res.text

    log = db_session.query(NotificationLog).filter(NotificationLog.token_id == uuid.UUID(reg["token_id"])).first()
    assert log.delivery_status == "READ"
    assert log.delivered_at is not None
    assert log.read_at is not None

    # 5. Staff filter API finds the READ notification
    staff_read = staff_client.get("/api/staff/notifications", params={"status_filter": "READ"})
    assert staff_read.status_code == 200
    assert any(item["external_message_id"] == "wamid.track.555" for item in staff_read.json())

    # 6. Inbound STOP message via webhook revokes consent without altering queue token status
    # Enqueue another pending message first to verify STOP cancels queued alerts cleanly
    token_obj = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(reg["token_id"])).first()
    NotificationService.dispatch_token_notification(
        db=db_session,
        token=token_obj,
        message_type="TURN_APPROACHING",
        idempotency_key=f"TURN_APPROACHING:{token_obj.id}",
    )
    db_session.commit()

    stop_body = json.dumps(
        {
            "object": "whatsapp_business_account",
            "entry": [
                {
                    "id": "11223344556677",
                    "changes": [
                        {
                            "field": "messages",
                            "value": {
                                "messages": [
                                    {
                                        "from": "919876501006",
                                        "type": "text",
                                        "text": {"body": "STOP"},
                                    }
                                ]
                            },
                        }
                    ],
                }
            ],
        }
    ).encode("utf-8")
    stop_res = client.post(
        "/api/webhooks/whatsapp",
        content=stop_body,
        headers={
            "Content-Type": "application/json",
            "X-Hub-Signature-256": _sign_payload(stop_body),
        },
    )
    assert stop_res.status_code == 200
    assert stop_res.json()["opt_outs_processed"] == 1

    feed_after_stop = client.get(f"/api/tokens/{reg['token_id']}/notifications").json()
    assert feed_after_stop["whatsapp_opt_in"] is False
    statuses = {n["message_type"]: n["delivery_status"] for n in feed_after_stop["notifications"]}
    assert statuses["TURN_APPROACHING"] == "SKIPPED_NO_CONSENT"
    db_session.refresh(token_obj)
    assert token_obj.status == "WAITING"


def test_meta_7_mock_provider_remains_operational_independently(client, sample_facility, monkeypatch):
    monkeypatch.setattr(settings, "NOTIFICATION_PROVIDER", "MOCK_WHATSAPP")
    reg = _register(
        client,
        sample_facility,
        full_name="Mock Regression Check",
        phone="9876501007",
        lang="en",
        opt_in=False,
    )
    feed = client.get(f"/api/tokens/{reg['token_id']}/notifications").json()
    assert feed["provider"] == "MOCK_WHATSAPP"
    assert feed["is_simulation"] is True
    assert len(feed["notifications"]) == 1
    assert feed["notifications"][0]["delivery_status"] == "SIMULATED"
