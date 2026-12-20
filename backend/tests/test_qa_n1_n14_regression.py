from __future__ import annotations
import json
import time
import uuid
from datetime import timedelta
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from app.main import app
from app.models.operations import NotificationAttempt
from app.models.queue import NotificationLog, QueueEvent, QueueToken
from app.services.clinic_service import ClinicService
from app.services.notification_service import NotificationService
from app.utils.timezone import now_utc


def _register(client, facility, name: str, phone: str, opt_in: bool = False) -> dict:
    res = client.post(
        "/api/patients/register",
        json={
            "full_name": name,
            "phone_number": phone,
            "preferred_language": "en",
            "clinic_id": str(facility["clinic"].id),
            "department_id": str(facility["department"].id),
            "doctor_id": str(facility["doctor"].id),
            "registration_source": "WEB",
            "whatsapp_opt_in": opt_in,
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


# ---------------------------------------------------------------------------
# N1 — Doctor unavailable/break blocks Call Next & Start Consultation
# ---------------------------------------------------------------------------
def test_n1_doctor_unavailable_or_break_blocks_call_next_and_start_consult(
    staff_client, sample_facility
):
    doc_id = str(sample_facility["doctor"].id)
    dept_id = str(sample_facility["department"].id)

    t1 = _register(staff_client, sample_facility, "Aarav Sharma", "9811110001")
    t2 = _register(staff_client, sample_facility, "Meera Nair", "9811110002")

    # Call and mark t1 READY while doctor is AVAILABLE
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")

    # Mark doctor UNAVAILABLE -> both Call Next and Start Consultation must be blocked (409)
    avail_res = staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "UNAVAILABLE", "reason": "Emergency ward round"},
    )
    assert avail_res.status_code == 200
    assert avail_res.json()["is_available"] is False

    blocked_call = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert blocked_call.status_code == 409
    assert "unavailable" in blocked_call.json()["detail"].lower()

    blocked_start = staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")
    assert blocked_start.status_code == 409
    assert "unavailable" in blocked_start.json()["detail"].lower()

    # Switch to ON_BREAK -> still blocked cleanly
    break_res = staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "ON_BREAK", "reason": "Lunch break"},
    )
    assert break_res.status_code == 200
    assert staff_client.post(f"/api/queues/{dept_id}/call-next").status_code == 409

    # Switch to DELAYED -> allowed to resume calling/starting
    delay_res = staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "DELAYED", "estimated_delay_minutes": 10},
    )
    assert delay_res.status_code == 200
    ok_call = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert ok_call.status_code == 200
    assert ok_call.json()["called_token"]["token_id"] == t2["token_id"]

    # Restore AVAILABLE -> Start Consultation succeeds
    staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "AVAILABLE"},
    )
    ok_start = staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")
    assert ok_start.status_code == 200
    assert ok_start.json()["status"] == "IN_CONSULTATION"


# ---------------------------------------------------------------------------
# N2 — Bounded SQL queries (no N+1) and low latency across core endpoints
# ---------------------------------------------------------------------------
def test_n2_bounded_sql_query_counts_and_fast_response_across_endpoints(
    client, staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    tokens = []
    for i in range(1, 41):
        res = client.post(
            "/api/patients/register",
            json={
                "full_name": f"Benchmark Patient {i}",
                "phone_number": f"987600{i:04d}",
                "preferred_language": "en",
                "clinic_id": str(sample_facility["clinic"].id),
                "department_id": dept_id,
                "doctor_id": str(sample_facility["doctor"].id),
                "registration_source": "WEB",
            },
        )
        assert res.status_code == 201, res.text
        tokens.append(res.json())

    target = tokens[25]
    engine = db_session.get_bind()
    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(engine, "before_cursor_execute", count_queries)
    try:
        query_count = 0
        t0 = time.perf_counter()
        r_track = client.get(f"/api/tokens/{target['token_id']}/track")
        track_ms = (time.perf_counter() - t0) * 1000
        track_queries = query_count

        query_count = 0
        t0 = time.perf_counter()
        r_lookup = client.get(
            "/api/tokens/lookup",
            params={"token_number": target["token_number"], "department_id": dept_id},
        )
        lookup_ms = (time.perf_counter() - t0) * 1000
        lookup_queries = query_count

        query_count = 0
        t0 = time.perf_counter()
        r_queue = staff_client.get(f"/api/queues/{dept_id}")
        queue_ms = (time.perf_counter() - t0) * 1000
        queue_queries = query_count
    finally:
        event.remove(engine, "before_cursor_execute", count_queries)

    assert r_track.status_code == 200
    assert r_lookup.status_code == 200
    assert r_queue.status_code == 200
    assert r_queue.json()["waiting_count"] == 40

    # Constant query count independent of 40 patients (proving no N+1)
    assert track_queries <= 12, f"/track ran {track_queries} SQL queries"
    assert lookup_queries <= 12, f"/lookup ran {lookup_queries} SQL queries"
    assert queue_queries <= 15, f"/queues ran {queue_queries} SQL queries"
    assert track_ms < 1000 and lookup_ms < 1000 and queue_ms < 1000


# ---------------------------------------------------------------------------
# N3 — Failed WhatsApp notifications identify token, patient & department
# ---------------------------------------------------------------------------
def test_n3_failed_notification_exposes_token_and_patient_without_raw_phone(
    admin_client, staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "simulate_whatsapp_failure": True,
        },
    )

    reg = _register(
        staff_client,
        sample_facility,
        "Kamala Devi",
        "9810000333",
        opt_in=True,
    )

    failed_res = staff_client.get("/api/staff/notifications/failed")
    assert failed_res.status_code == 200
    items = failed_res.json()
    assert len(items) == 1
    item = items[0]
    assert item["token_number"] == reg["token_number"]
    assert item["patient_name"] == "Kamala Devi"
    assert item["department_name"] == "General Medicine"
    assert item["message_type"] == "PATIENT_REGISTERED"
    assert item["error_message"]
    assert "9810000333" not in item["recipient_masked"]


# ---------------------------------------------------------------------------
# N4 — Invalid patient names rejected; Indian/Indic/initial names accepted
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "invalid_name",
    ["123456", "0000", "@@@@", "----", "!@#$%", "123abc", "a1", "A", "   ", "Dr.. Kumar"],
)
def test_n4_invalid_patient_names_rejected_with_clean_422(client, sample_facility, invalid_name):
    res = client.post(
        "/api/patients/register",
        json={
            "full_name": invalid_name,
            "phone_number": "9812345678",
            "preferred_language": "en",
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": str(sample_facility["department"].id),
            "doctor_id": str(sample_facility["doctor"].id),
            "registration_source": "WEB",
        },
    )
    assert res.status_code == 422, f"Expected 422 for {invalid_name!r}, got {res.status_code}: {res.text}"


@pytest.mark.parametrize(
    "valid_name,phone",
    [
        ("Dr. A. P. J. Abdul Kalam", "9812345001"),
        ("R. K. Narayan", "9812345002"),
        ("सीता शर्मा", "9812345003"),
        ("सुनीता पाटील", "9812345004"),
        ("Mary-Jane O'Connor", "9812345005"),
    ],
)
def test_n4_valid_indian_and_unicode_names_accepted(client, sample_facility, valid_name, phone):
    reg = _register(client, sample_facility, valid_name, phone)
    assert reg["patient_name"] == valid_name


# ---------------------------------------------------------------------------
# N6 — Notification retry accuracy, bounded exponential backoff & idempotency
# ---------------------------------------------------------------------------
def test_n6_retry_respects_outage_max_retries_backoff_and_due_worker(
    admin_client, staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "simulate_whatsapp_failure": True,
        },
    )

    reg = _register(staff_client, sample_facility, "Rohan Kulkarni", "9810000444", opt_in=True)
    failed_items = staff_client.get("/api/staff/notifications/failed").json()
    assert len(failed_items) == 1
    notif_id = failed_items[0]["id"]
    assert failed_items[0]["retry_count"] == 0
    assert failed_items[0]["max_retries"] == 3
    assert failed_items[0]["next_retry_at"] is not None

    # Default retry while outage is active -> must remain FAILED & increment retry_count
    r1 = staff_client.post(f"/api/staff/notifications/{notif_id}/retry", json={})
    assert r1.status_code == 200
    assert r1.json()["delivery_status"] == "FAILED"
    assert r1.json()["retry_count"] == 1

    r2 = staff_client.post(f"/api/staff/notifications/{notif_id}/retry", json={})
    assert r2.status_code == 200
    assert r2.json()["delivery_status"] == "FAILED"
    assert r2.json()["retry_count"] == 2

    r3 = staff_client.post(f"/api/staff/notifications/{notif_id}/retry", json={})
    assert r3.status_code == 200
    assert r3.json()["delivery_status"] == "FAILED"
    assert r3.json()["retry_count"] == 3
    assert r3.json()["next_retry_at"] is None  # Retry budget exhausted

    # 4th attempt rejected cleanly (409)
    r4 = staff_client.post(f"/api/staff/notifications/{notif_id}/retry", json={})
    assert r4.status_code == 409

    # Test due-retry worker on a fresh failed log once outage is recovered
    reg2 = _register(staff_client, sample_facility, "Anjali Deshmukh", "9810000445", opt_in=True)
    log2 = (
        db_session.query(NotificationLog)
        .filter(NotificationLog.token_id == uuid.UUID(reg2["token_id"]))
        .first()
    )
    assert log2 is not None and log2.delivery_status == "FAILED"

    admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "simulate_whatsapp_failure": False,
        },
    )
    log2.next_retry_at = now_utc() - timedelta(seconds=5)
    db_session.commit()

    processed = NotificationService.process_due_retries(db_session)
    db_session.commit()
    assert processed >= 1
    db_session.refresh(log2)
    assert log2.delivery_status == "SIMULATED"
    assert log2.retry_count == 1

    # Retrying an already SIMULATED notification must return 409
    dup_retry = staff_client.post(f"/api/staff/notifications/{log2.id}/retry", json={})
    assert dup_retry.status_code == 409


# ---------------------------------------------------------------------------
# N7 — Grace period expiration surfaced live + no duplicate miss events
# ---------------------------------------------------------------------------
def test_n7_grace_period_expiry_warning_and_no_duplicate_miss_event(
    staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    t1 = _register(staff_client, sample_facility, "Grace Test Patient", "9810000555")
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    # Immediately called: not expired yet
    q_before = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q_before["grace_expired_count"] == 0
    assert q_before["called_patients"][0]["is_grace_expired"] is False

    # Backdate called_at past 5m grace period
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok.called_at = now_utc() - timedelta(minutes=7)
    db_session.commit()

    q_expired = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q_expired["grace_expired_count"] == 1
    assert q_expired["called_patients"][0]["is_grace_expired"] is True
    assert q_expired["called_patients"][0]["grace_overdue_seconds"] >= 60

    # Mark MISSED succeeds once, blocks duplicate without duplicate event
    m1 = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert m1.status_code == 200
    assert m1.json()["status"] == "MISSED"

    m2 = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert m2.status_code == 409

    missed_events = (
        db_session.query(QueueEvent)
        .filter(QueueEvent.token_id == uuid.UUID(t1["token_id"]), QueueEvent.event_type == "PATIENT_MARKED_MISSED")
        .count()
    )
    assert missed_events == 1


# ---------------------------------------------------------------------------
# N8 — Waiting estimate hides numeric ETA when doctor unavailable or paused
# ---------------------------------------------------------------------------
def test_n8_waiting_estimate_reflects_doctor_unavailability_and_queue_pause(
    staff_client, sample_facility
):
    doc_id = str(sample_facility["doctor"].id)
    dept_id = str(sample_facility["department"].id)
    t1 = _register(staff_client, sample_facility, "Estimate Patient", "9810000666")

    # Initially AVAILABLE -> estimate available
    wt_ok = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert wt_ok["estimate_available"] is True
    assert wt_ok["estimated_waiting_minutes"] == 0

    # Doctor UNAVAILABLE -> estimate_available=False, estimated_waiting_minutes=None
    staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "UNAVAILABLE", "reason": "Doctor in OT"},
    )
    wt_unavail = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert wt_unavail["estimate_available"] is False
    assert wt_unavail["estimated_waiting_minutes"] is None
    assert wt_unavail["calculation_basis"] == "UNAVAILABLE_PAUSED"
    assert wt_unavail["availability_note"]

    track_unavail = staff_client.get(f"/api/tokens/{t1['token_id']}/track").json()
    assert track_unavail["waiting_time"]["estimate_available"] is False
    assert track_unavail["doctor_availability_status"] == "UNAVAILABLE"

    q_unavail = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q_unavail["is_any_doctor_available"] is False

    # Restore AVAILABLE -> Pause queue -> also Unavailable/Paused
    staff_client.patch(f"/api/doctors/{doc_id}/availability", json={"availability_status": "AVAILABLE"})
    staff_client.post(f"/api/queues/{dept_id}/pause", json={"reason": "Sanitization break"})
    wt_paused = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert wt_paused["estimate_available"] is False
    assert wt_paused["estimated_waiting_minutes"] is None
    assert "paused" in wt_paused["availability_note"].lower()

    # Resume -> estimate restored cleanly
    staff_client.post(f"/api/queues/{dept_id}/resume")
    wt_resumed = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert wt_resumed["estimate_available"] is True
    assert wt_resumed["estimated_waiting_minutes"] == 0


# ---------------------------------------------------------------------------
# N12 & N13 — Patient-friendly 500 error masking & sanitized public status
# ---------------------------------------------------------------------------
def test_n12_unhandled_internal_exception_returns_sanitized_500_without_secrets():
    with patch.object(
        ClinicService,
        "get_active_clinics",
        side_effect=RuntimeError("psql password=SuperSecret123 SELECT * FROM clinics failed"),
    ):
        with TestClient(app, raise_server_exceptions=False) as safe_client:
            res = safe_client.get("/api/clinics")
    assert res.status_code == 500
    body_text = res.text.lower()
    assert "supersecret123" not in body_text
    assert "select * from" not in body_text
    assert "traceback" not in body_text
    assert "unexpected hospital service error" in body_text


def test_n13_public_health_sanitized_and_admin_diagnostics_rbac(
    client, receptionist_client, staff_client, admin_client
):
    h_res = client.get("/api/health")
    assert h_res.status_code == 200
    h_json = h_res.json()
    assert h_json["api"] == "online"
    assert "database" in h_json
    serialized_h = json.dumps(h_json).lower()
    for forbidden in ("postgresql", "supabase", "database_url", "environment", "version", ".env"):
        assert forbidden not in serialized_h

    r_res = client.get("/api/ready")
    assert r_res.status_code == 200
    serialized_r = json.dumps(r_res.json()).lower()
    for forbidden in ("postgresql", "supabase", "database_url", "psycopg", ".env"):
        assert forbidden not in serialized_r

    # Internal diagnostics require ADMIN strictly
    assert client.get("/api/admin/system-status").status_code == 401
    assert receptionist_client.get("/api/admin/system-status").status_code == 403
    assert staff_client.get("/api/admin/system-status").status_code == 403
    diag = admin_client.get("/api/admin/system-status")
    assert diag.status_code == 200
    assert "database_status" in diag.json()
    assert "environment" in diag.json()


# ---------------------------------------------------------------------------
# N14 — Rich immutable audit logs restricted to ADMIN
# ---------------------------------------------------------------------------
def test_n14_audit_logs_complete_immutable_and_admin_only(
    receptionist_client, staff_client, admin_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    reg = _register(staff_client, sample_facility, "Audit Check Patient", "9810000777")
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{reg['token_id']}/present")
    staff_client.post(f"/api/tokens/{reg['token_id']}/start-consultation")
    staff_client.post(f"/api/tokens/{reg['token_id']}/complete-consultation")

    # Non-admin blocked 403
    assert receptionist_client.get("/api/admin/audit-logs").status_code == 403
    assert staff_client.get("/api/admin/audit-logs").status_code == 403

    # Admin reads rich audit trail
    logs_res = admin_client.get("/api/admin/audit-logs", params={"page_size": 50})
    assert logs_res.status_code == 200
    items = logs_res.json()["items"]
    actions = {it["action"]: it for it in items}
    assert "CALL_NEXT_PATIENT" in actions
    assert "COMPLETE_CONSULTATION" in actions
    details = json.loads(actions["COMPLETE_CONSULTATION"]["details_json"])
    assert details["token_number"] == reg["token_number"]
    assert details["clinic_id"] == str(sample_facility["clinic"].id)
    assert details["department_id"] == dept_id
    assert actions["COMPLETE_CONSULTATION"]["actor_username"]

    # Audit logs have no mutating endpoints
    assert admin_client.delete(f"/api/admin/audit-logs/{items[0]['id']}").status_code in (404, 405)
    assert admin_client.patch(f"/api/admin/audit-logs/{items[0]['id']}", json={}).status_code in (404, 405)


# ---------------------------------------------------------------------------
# Phase 5 — Explicit WhatsApp Opt-In Unchecked Default & Opt-Out Readiness
# ---------------------------------------------------------------------------
def test_phase5_whatsapp_consent_unchecked_default_opt_in_and_opt_out_preserves_queue(
    client, sample_facility, db_session
):
    # Default registration leaves whatsapp_opt_in False
    reg1 = _register(client, sample_facility, "Consent Default Patient", "9810000881")
    assert reg1["whatsapp_opt_in"] is False
    assert reg1["whatsapp_consent_updated_at"] is None

    feed1 = client.get(f"/api/tokens/{reg1['token_id']}/notifications").json()
    assert feed1["whatsapp_opt_in"] is False
    assert feed1["notifications"][0]["consent_captured"] is False

    # Position before consent update
    pos_before = client.get(f"/api/tokens/{reg1['token_id']}/position").json()
    assert pos_before["queue_position"] == 1

    # Patient opts IN later
    opt_in_res = client.post(
        f"/api/tokens/{reg1['token_id']}/whatsapp-consent",
        json={"whatsapp_opt_in": True},
    )
    assert opt_in_res.status_code == 200
    assert opt_in_res.json()["whatsapp_opt_in"] is True
    assert opt_in_res.json()["whatsapp_consent_updated_at"] is not None

    # Patient opts OUT later -> queue position and token status preserved intact
    opt_out_res = client.post(
        f"/api/tokens/{reg1['token_id']}/whatsapp-consent",
        json={"whatsapp_opt_in": False},
    )
    assert opt_out_res.status_code == 200
    assert opt_out_res.json()["whatsapp_opt_in"] is False

    pos_after = client.get(f"/api/tokens/{reg1['token_id']}/position").json()
    assert pos_after["status"] == "WAITING"
    assert pos_after["queue_position"] == 1

    # Direct opt-in during registration
    reg2 = _register(client, sample_facility, "Consent OptIn Patient", "9810000882", opt_in=True)
    assert reg2["whatsapp_opt_in"] is True
    assert reg2["whatsapp_consent_updated_at"] is not None
    log2 = (
        db_session.query(NotificationLog)
        .filter(NotificationLog.token_id == uuid.UUID(reg2["token_id"]))
        .first()
    )
    assert log2.consent_captured is True
