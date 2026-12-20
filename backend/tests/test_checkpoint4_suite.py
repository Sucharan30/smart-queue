from __future__ import annotations
import uuid
from datetime import timedelta

from app.models.operations import NotificationAttempt, OperationalSetting
from app.models.queue import NotificationLog, QueueToken
from app.services.notification_service import NotificationService
from app.utils.timezone import now_utc


def _reg(client, facility, name: str, phone: str, lang: str = "en") -> dict:
    res = client.post(
        "/api/patients/register",
        json={
            "full_name": name,
            "phone_number": phone,
            "preferred_language": lang,
            "clinic_id": str(facility["clinic"].id),
            "department_id": str(facility["department"].id),
            "doctor_id": str(facility["doctor"].id),
            "registration_source": "WEB",
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_cp4_1_grace_period_blocks_early_miss_without_override(staff_client, sample_facility):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Late Patient", "9810000101")

    staff_client.post(f"/api/queues/{dept_id}/call-next")

    # Immediately trying to mark MISSED without override must fail during 5-min grace period
    res = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert res.status_code == 409
    assert "grace period" in res.json()["detail"].lower()


def test_cp4_2_mark_missed_after_grace_expires_preserves_history(
    staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Patient Missed", "9810000102")
    t2 = _reg(staff_client, sample_facility, "Patient Next", "9810000103")

    staff_client.post(f"/api/queues/{dept_id}/call-next")

    # Backdate called_at past 5-minute grace window
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok.called_at = now_utc() - timedelta(minutes=6)
    db_session.commit()

    miss_res = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert miss_res.status_code == 200, miss_res.text
    assert miss_res.json()["status"] == "MISSED"
    assert miss_res.json()["missed_at"] is not None

    # Token remains in DB and events preserve history; appears in missed_patients on queue summary
    q = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q["missed_count"] == 1
    assert q["missed_patients"][0]["token_id"] == t1["token_id"]

    # Calling next now proceeds cleanly to t2
    call2 = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert call2["called_token"]["token_id"] == t2["token_id"]

    events = staff_client.get(f"/api/tokens/{t1['token_id']}/events").json()
    assert any(ev["event_type"] == "PATIENT_MARKED_MISSED" for ev in events)


def test_cp4_3_early_miss_override_requires_reason_and_audits(staff_client, sample_facility):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Early Override", "9810000104")
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    bad = staff_client.post(
        f"/api/tokens/{t1['token_id']}/miss",
        json={"force_override": True, "reason": ""},
    )
    assert bad.status_code == 400

    ok = staff_client.post(
        f"/api/tokens/{t1['token_id']}/miss",
        json={"force_override": True, "reason": "Patient informed desk they left briefly"},
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "MISSED"


def test_cp4_4_invalid_miss_transitions_rejected(staff_client, sample_facility):
    t1 = _reg(staff_client, sample_facility, "Waiting Only", "9810000105")
    res = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert res.status_code == 400


def test_cp4_5_late_reentry_preserves_token_number_and_fair_order(
    staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Returning Late", "9810000106")
    t2 = _reg(staff_client, sample_facility, "Waiting OnTime", "9810000107")

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    tok1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok1.called_at = now_utc() - timedelta(minutes=7)
    db_session.commit()

    staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})

    # Re-enter patient t1 cleanly; original token number GM-001 must remain intact
    reenter = staff_client.post(
        f"/api/tokens/{t1['token_id']}/reenter",
        json={"reason": "Arrived 7 minutes after call"},
    )
    assert reenter.status_code == 200, reenter.text
    assert reenter.json()["status"] == "WAITING"
    assert reenter.json()["token_number"] == t1["token_number"]

    # Verify fair order: t2 (arrived earlier/on time) is Position 1 ahead of re-entered t1 (Position 2)
    q = staff_client.get(f"/api/queues/{dept_id}").json()
    waiting_ids = [item["token_id"] for item in q["waiting_patients"]]
    assert waiting_ids == [t2["token_id"], t1["token_id"]]


def test_cp4_6_duplicate_active_token_prevents_missed_reentry(
    staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Same Person", "9810000108")
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    tok1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok1.called_at = now_utc() - timedelta(minutes=8)
    db_session.commit()
    staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})

    # Same patient re-registers a new active token GM-002 (MISSED does not block registration)
    t2 = _reg(staff_client, sample_facility, "Same Person", "9810000108")
    assert t2["token_number"] == "GM-002"

    # Re-entering old missed token must now be blocked (409) because active token exists
    bad_reenter = staff_client.post(f"/api/tokens/{t1['token_id']}/reenter", json={})
    assert bad_reenter.status_code == 409


def test_cp4_7_cancellation_workflow_and_completed_protection(staff_client, sample_facility):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Cancel First", "9810000109")
    t2 = _reg(staff_client, sample_facility, "Wait Second", "9810000110")

    cancel_res = staff_client.post(
        f"/api/tokens/{t1['token_id']}/cancel",
        json={"reason": "Patient went to emergency ward elsewhere"},
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "CANCELLED"

    # t2 immediately becomes position 1
    track2 = staff_client.get(f"/api/tokens/{t2['token_id']}/track").json()
    assert track2["position"]["queue_position"] == 1

    # Double cancel rejected; completed token cannot be cancelled
    again = staff_client.post(f"/api/tokens/{t1['token_id']}/cancel", json={"reason": "Repeat"})
    assert again.status_code == 400

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t2['token_id']}/present")
    staff_client.post(f"/api/tokens/{t2['token_id']}/start-consultation")
    staff_client.post(f"/api/tokens/{t2['token_id']}/complete-consultation")

    cancel_done = staff_client.post(
        f"/api/tokens/{t2['token_id']}/cancel", json={"reason": "Invalid"}
    )
    assert cancel_done.status_code == 400


def test_cp4_8_emergency_priority_jumps_waiting_without_interrupting_consultation(
    staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Consulting Patient", "9810000111")
    t2 = _reg(staff_client, sample_facility, "Routine Waiter", "9810000112")
    t3 = _reg(staff_client, sample_facility, "Emergency Patient", "9810000113")

    # t1 enters active consultation
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")

    # Staff elevates t3 to emergency priority
    em = staff_client.post(
        f"/api/tokens/{t3['token_id']}/emergency",
        json={"reason": "Severe chest distress flagged at triage desk"},
    )
    assert em.status_code == 200
    assert em.json()["priority_level"] == 1

    # Ongoing consultation with t1 stays untouched; in queue t3 is ahead of t2!
    q = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q["current_consultation"]["token_id"] == t1["token_id"]
    waiting_ids = [w["token_id"] for w in q["waiting_patients"]]
    assert waiting_ids == [t3["token_id"], t2["token_id"]]

    # Call next picks emergency patient t3 first
    call_next = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert call_next["called_token"]["token_id"] == t3["token_id"]


def test_cp4_9_emergency_priority_reason_required_and_removable(staff_client, sample_facility):
    t1 = _reg(staff_client, sample_facility, "Priority Toggle", "9810000114")

    bad = staff_client.post(f"/api/tokens/{t1['token_id']}/emergency", json={"reason": "a"})
    assert bad.status_code == 422

    ok = staff_client.post(
        f"/api/tokens/{t1['token_id']}/emergency",
        json={"reason": "Triage escalation needed"},
    )
    assert ok.status_code == 200
    assert ok.json()["priority_level"] == 1

    rem = staff_client.delete(f"/api/tokens/{t1['token_id']}/emergency")
    assert rem.status_code == 200
    assert rem.json()["priority_level"] == 0


def test_cp4_10_doctor_delay_adjusts_wait_time_and_records_history(
    staff_client, sample_facility
):
    doc_id = str(sample_facility["doctor"].id)
    t1 = _reg(staff_client, sample_facility, "Delay Affected", "9810000115")

    before_wait = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert before_wait["estimated_waiting_minutes"] == 0

    upd = staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={
            "availability_status": "DELAYED",
            "estimated_delay_minutes": 15,
            "reason": "Doctor assisting urgent inpatient round",
        },
    )
    assert upd.status_code == 200
    assert upd.json()["availability_status"] == "DELAYED"
    assert upd.json()["estimated_delay_minutes"] == 15

    after_wait = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert after_wait["estimated_waiting_minutes"] == 15
    assert after_wait["doctor_delay_minutes_added"] == 15

    hist = staff_client.get(f"/api/doctors/{doc_id}/availability-history").json()
    assert len(hist) == 1
    assert hist[0]["new_status"] == "DELAYED"

    # Simulated WhatsApp delay notice must have been generated
    notifs = staff_client.get(f"/api/tokens/{t1['token_id']}/notifications").json()["notifications"]
    assert any(n["message_type"] == "DOCTOR_DELAYED" for n in notifs)


def test_cp4_11_doctor_unavailable_blocks_new_consult_without_disrupting_active(
    staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    doc_id = str(sample_facility["doctor"].id)

    t1 = _reg(staff_client, sample_facility, "Active Consult", "9810000116")
    t2 = _reg(staff_client, sample_facility, "Ready Waiter", "9810000117")

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t2['token_id']}/present")

    # Mark doctor ON_BREAK -> existing active consultation t1 continues, completion succeeds!
    brk = staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "ON_BREAK", "reason": "Scheduled clinic shift break"},
    )
    assert brk.status_code == 200

    comp = staff_client.post(f"/api/tokens/{t1['token_id']}/complete-consultation")
    assert comp.status_code == 200

    # Starting consultation for ready patient t2 is blocked while doctor is ON_BREAK
    blocked_start = staff_client.post(f"/api/tokens/{t2['token_id']}/start-consultation")
    assert blocked_start.status_code == 409

    # Resume doctor -> consultation starts cleanly
    staff_client.patch(
        f"/api/doctors/{doc_id}/availability",
        json={"availability_status": "AVAILABLE"},
    )
    resumed_start = staff_client.post(f"/api/tokens/{t2['token_id']}/start-consultation")
    assert resumed_start.status_code == 200


def test_cp4_12_queue_pause_and_resume_workflow(staff_client, sample_facility):
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Pause Test Patient", "9810000118")

    paused = staff_client.post(
        f"/api/queues/{dept_id}/pause",
        json={"reason": "Sanitization of outpatient room"},
    )
    assert paused.status_code == 200
    assert paused.json()["is_queue_paused"] is True

    # Tracker visibly reports paused status
    track = staff_client.get(f"/api/tokens/{t1['token_id']}/track").json()
    assert track["is_queue_paused"] is True
    assert "Sanitization" in track["pause_reason"]

    # Call-next blocked while paused
    blocked_call = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert blocked_call.status_code == 409

    # Resume queue
    resumed = staff_client.post(f"/api/queues/{dept_id}/resume")
    assert resumed.status_code == 200
    assert resumed.json()["is_queue_paused"] is False

    call_ok = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert call_ok.status_code == 200
    assert call_ok.json()["has_patient"] is True


def test_cp4_13_operational_settings_configurable_grace_and_threshold(
    admin_client, staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    upd = admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "grace_period_minutes": 2,
            "approaching_threshold": 3,
            "default_consultation_minutes": 12,
        },
    )
    assert upd.status_code == 200
    assert upd.json()["grace_period_minutes"] == 2

    t1 = _reg(staff_client, sample_facility, "Grace 2 Min", "9810000119")
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok.called_at = now_utc() - timedelta(minutes=3)
    db_session.commit()

    # After 3 minutes, new 2-minute configured grace period allows MISSED cleanly!
    miss = staff_client.post(f"/api/tokens/{t1['token_id']}/miss", json={})
    assert miss.status_code == 200


def test_cp4_14_multilingual_notifications_and_idempotency(
    client, sample_facility, db_session
):
    t_hi = _reg(client, sample_facility, "रमेश शर्मा", "9810000120", lang="hi")
    t_mr = _reg(client, sample_facility, "सुनीता पाटील", "9810000121", lang="mr")

    feed_hi = client.get(f"/api/tokens/{t_hi['token_id']}/notifications").json()
    feed_mr = client.get(f"/api/tokens/{t_mr['token_id']}/notifications").json()

    assert feed_hi["is_simulation"] is True
    assert "No real message sent" in feed_hi["simulation_banner"]
    assert len(feed_hi["notifications"]) == 1
    assert feed_hi["notifications"][0]["language"] == "hi"
    assert feed_hi["notifications"][0]["delivery_status"] == "SIMULATED"
    assert "9810000120" not in feed_hi["notifications"][0]["message_content"]
    assert "ओपीडी टोकन" in feed_hi["notifications"][0]["message_content"]

    assert feed_mr["notifications"][0]["language"] == "mr"
    assert "मराठी" not in feed_mr["notifications"][0]["message_content"]
    assert "ओपीडी टोकन" in feed_mr["notifications"][0]["message_content"]

    # Idempotency: re-dispatching same event key does not duplicate notification rows
    tok_hi = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t_hi["token_id"])).first()
    NotificationService.dispatch_token_notification(
        db_session,
        token=tok_hi,
        message_type="PATIENT_REGISTERED",
        idempotency_key=f"{tok_hi.id}:PATIENT_REGISTERED",
    )
    count = (
        db_session.query(NotificationLog)
        .filter(NotificationLog.token_id == tok_hi.id)
        .count()
    )
    assert count == 1


def test_cp4_15_notification_failure_isolated_and_retry_bounded(
    admin_client, staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    # Turn ON simulated WhatsApp delivery failure
    admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "simulate_whatsapp_failure": True,
        },
    )

    # Registration MUST SUCCEED even though simulated notification fails!
    t1 = _reg(staff_client, sample_facility, "Resilient Reg", "9810000122")
    assert t1["status"] == "WAITING"

    failed_list = staff_client.get("/api/staff/notifications/failed").json()
    assert len(failed_list) == 1
    notif_id = failed_list[0]["id"]
    assert failed_list[0]["delivery_status"] == "FAILED"
    assert failed_list[0]["retry_count"] == 0
    assert failed_list[0]["token_number"] == t1["token_number"]
    assert failed_list[0]["patient_name"] == "Resilient Reg"

    # Retry while outage flag remains True -> must remain FAILED (N6 fix)
    fail_again = staff_client.post(
        f"/api/staff/notifications/{notif_id}/retry",
        json={"clear_simulation_failure": False},
    )
    assert fail_again.status_code == 200
    assert fail_again.json()["delivery_status"] == "FAILED"
    assert fail_again.json()["retry_count"] == 1

    # Recover gateway simulation flag first, then retry cleanly
    admin_client.patch(
        "/api/settings/operational",
        json={
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "simulate_whatsapp_failure": False,
        },
    )
    ok_retry = staff_client.post(
        f"/api/staff/notifications/{notif_id}/retry",
        json={},
    )
    assert ok_retry.status_code == 200
    assert ok_retry.json()["delivery_status"] == "SIMULATED"
    assert ok_retry.json()["retry_count"] == 2
    assert len(ok_retry.json()["attempts"]) == 3


def test_cp4_16_turn_approaching_notification_fires_on_queue_advance(
    staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    _reg(staff_client, sample_facility, "Patient One", "9810000123")
    t2 = _reg(staff_client, sample_facility, "Patient Two", "9810000124")

    staff_client.post(f"/api/queues/{dept_id}/call-next")

    notifs_t2 = staff_client.get(f"/api/tokens/{t2['token_id']}/notifications").json()["notifications"]
    types_t2 = [n["message_type"] for n in notifs_t2]
    assert "PATIENT_REGISTERED" in types_t2
    assert "TURN_APPROACHING" in types_t2
