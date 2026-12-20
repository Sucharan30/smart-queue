from __future__ import annotations
import uuid
from datetime import date, timedelta
import pytest

from app.config import settings
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.patient import Patient
from app.models.queue import QueueToken, QueueEvent
from app.services.token_service import TokenService
from app.utils.timezone import now_utc, get_clinic_date


def _register_test_patient(
    staff_client, facility, name: str = "Test Patient", phone: str = "9820011223"
) -> dict:
    """Helper to register a patient and return the response dictionary."""
    payload = {
        "full_name": name,
        "phone_number": phone,
        "preferred_language": "en",
        "clinic_id": str(facility["clinic"].id),
        "department_id": str(facility["department"].id),
        "doctor_id": str(facility["doctor"].id),
        "registration_source": "STAFF",
    }
    resp = staff_client.post("/api/patients/register", json=payload)
    assert resp.status_code == 201
    return resp.json()


# ==============================================================================
# CATEGORY 1: QUEUE POSITION CALCULATION (Tests 1 to 6)
# ==============================================================================

def test_1_queue_position_multiple_waiting(staff_client, sample_facility):
    """Test 1: Multiple waiting patients receive sequential queue positions 1, 2, 3."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient One", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient Two", "9800000002")
    t3 = _register_test_patient(staff_client, sample_facility, "Patient Three", "9800000003")

    r1 = staff_client.get(f"/api/tokens/{t1['token_id']}/position")
    r2 = staff_client.get(f"/api/tokens/{t2['token_id']}/position")
    r3 = staff_client.get(f"/api/tokens/{t3['token_id']}/position")

    assert r1.status_code == 200
    assert r1.json()["queue_position"] == 1
    assert r1.json()["patients_ahead"] == 0

    assert r2.status_code == 200
    assert r2.json()["queue_position"] == 2
    assert r2.json()["patients_ahead"] == 1

    assert r3.status_code == 200
    assert r3.json()["queue_position"] == 3
    assert r3.json()["patients_ahead"] == 2


def test_2_queue_position_completed_excluded(staff_client, sample_facility, db_session):
    """Test 2: Completed tokens are excluded from queue positions."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient One", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient Two", "9800000002")

    # Manually complete token 1
    token1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    token1.status = "COMPLETED"
    token1.completed_at = now_utc()
    db_session.commit()

    # Token 1 should report Not in queue
    r1 = staff_client.get(f"/api/tokens/{t1['token_id']}/position")
    assert r1.status_code == 200
    assert r1.json()["queue_position"] is None
    assert r1.json()["position_display"] == "Not in queue"

    # Token 2 should now be position 1 with 0 patients ahead
    r2 = staff_client.get(f"/api/tokens/{t2['token_id']}/position")
    assert r2.status_code == 200
    assert r2.json()["queue_position"] == 1
    assert r2.json()["patients_ahead"] == 0


def test_3_queue_position_cancelled_excluded(staff_client, sample_facility, db_session):
    """Test 3: Cancelled tokens are excluded from queue positions."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient One", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient Two", "9800000002")

    token1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    token1.status = "CANCELLED"
    db_session.commit()

    r1 = staff_client.get(f"/api/tokens/{t1['token_id']}/position")
    assert r1.json()["queue_position"] is None
    assert r1.json()["position_display"] == "Not in queue"

    r2 = staff_client.get(f"/api/tokens/{t2['token_id']}/position")
    assert r2.json()["queue_position"] == 1
    assert r2.json()["patients_ahead"] == 0


def test_4_queue_position_department_isolation(staff_client, sample_facility, db_session):
    """Test 4: Tokens in different departments do not interfere with each other's queue positions."""
    c = sample_facility["clinic"]

    # Create second department
    now = now_utc()
    dept_peds = Department(
        id=uuid.uuid4(),
        clinic_id=c.id,
        name="Pediatrics",
        code="PED",
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    doc_peds = Doctor(
        id=uuid.uuid4(),
        clinic_id=c.id,
        department_id=dept_peds.id,
        name="Dr. Sneha Roy",
        is_available=True,
        created_at=now,
        updated_at=now,
    )
    db_session.add(dept_peds)
    db_session.add(doc_peds)
    db_session.commit()

    # Register in Dept 1 (General Medicine)
    t_gm = _register_test_patient(staff_client, sample_facility, "Patient GM", "9800000001")

    # Register in Dept 2 (Pediatrics)
    resp_ped = staff_client.post(
        "/api/patients/register",
        json={
            "full_name": "Child Patient",
            "phone_number": "9800000002",
            "preferred_language": "en",
            "clinic_id": str(c.id),
            "department_id": str(dept_peds.id),
            "doctor_id": str(doc_peds.id),
            "registration_source": "STAFF",
        },
    )
    t_ped = resp_ped.json()

    # Both must be position 1 in their respective departments!
    pos_gm = staff_client.get(f"/api/tokens/{t_gm['token_id']}/position").json()
    pos_ped = staff_client.get(f"/api/tokens/{t_ped['token_id']}/position").json()

    assert pos_gm["queue_position"] == 1
    assert pos_gm["department_code"] == "GM"
    assert pos_ped["queue_position"] == 1
    assert pos_ped["department_code"] == "PED"


def test_5_queue_position_clinic_isolation(staff_client, sample_facility, db_session):
    """Test 5: Tokens in different clinics do not interfere with each other's queue positions."""
    now = now_utc()
    clinic2 = Clinic(
        id=uuid.uuid4(),
        name="Apollo Metro East",
        address="456 East Road",
        timezone="Asia/Kolkata",
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    dept2 = Department(
        id=uuid.uuid4(),
        clinic_id=clinic2.id,
        name="General Medicine",
        code="GM",
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    doc2 = Doctor(
        id=uuid.uuid4(),
        clinic_id=clinic2.id,
        department_id=dept2.id,
        name="Dr. Sameer Khan",
        is_available=True,
        created_at=now,
        updated_at=now,
    )
    db_session.add(clinic2)
    db_session.add(dept2)
    db_session.add(doc2)
    db_session.commit()

    t_c1 = _register_test_patient(staff_client, sample_facility, "Clinic1 Patient", "9800000001")
    resp_c2 = staff_client.post(
        "/api/patients/register",
        json={
            "full_name": "Clinic2 Patient",
            "phone_number": "9800000002",
            "preferred_language": "en",
            "clinic_id": str(clinic2.id),
            "department_id": str(dept2.id),
            "doctor_id": str(doc2.id),
            "registration_source": "STAFF",
        },
    )
    t_c2 = resp_c2.json()

    assert staff_client.get(f"/api/tokens/{t_c1['token_id']}/position").json()["queue_position"] == 1
    assert staff_client.get(f"/api/tokens/{t_c2['token_id']}/position").json()["queue_position"] == 1


def test_6_queue_position_previous_day_excluded(staff_client, sample_facility, db_session):
    """Test 6: Tokens from previous calendar dates are excluded from today's queue position."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    # Create token dated yesterday directly in DB
    yesterday = get_clinic_date(c.timezone) - timedelta(days=1)
    now = now_utc()
    pat = Patient(id=uuid.uuid4(), full_name="Yesterday Patient", phone_number="9800000001", created_at=now, updated_at=now)
    db_session.add(pat)
    db_session.flush()

    old_token = QueueToken(
        id=uuid.uuid4(),
        clinic_id=c.id,
        department_id=d.id,
        doctor_id=doc.id,
        patient_id=pat.id,
        token_date=yesterday,
        sequence_number=1,
        token_number="GM-001",
        registration_source="STAFF",
        status="WAITING",
        registration_time=now - timedelta(days=1),
        created_at=now,
        updated_at=now,
    )
    db_session.add(old_token)
    db_session.commit()

    # Register today's patient
    t_today = _register_test_patient(staff_client, sample_facility, "Today Patient", "9800000002")

    pos = staff_client.get(f"/api/tokens/{t_today['token_id']}/position").json()
    assert pos["queue_position"] == 1
    assert pos["patients_ahead"] == 0


# ==============================================================================
# CATEGORY 2: TOKEN STATUS MANAGEMENT (Tests 7 to 14)
# ==============================================================================

def test_7_valid_normal_journey_transitions(staff_client, sample_facility):
    """Test 7: Complete normal status journey: WAITING -> CALLED -> READY -> IN_CONSULTATION -> COMPLETED."""
    t = _register_test_patient(staff_client, sample_facility, "Journey Patient", "9800000001")
    token_id = t["token_id"]
    dept_id = str(sample_facility["department"].id)

    # 1. Call next
    call_resp = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert call_resp.status_code == 200
    assert call_resp.json()["called_token"]["status"] == "CALLED"

    # 2. Mark present
    pres_resp = staff_client.post(f"/api/tokens/{token_id}/present")
    assert pres_resp.status_code == 200
    assert pres_resp.json()["status"] == "READY"

    # 3. Start consultation
    start_resp = staff_client.post(f"/api/tokens/{token_id}/start-consultation")
    assert start_resp.status_code == 200
    assert start_resp.json()["status"] == "IN_CONSULTATION"
    assert start_resp.json()["consultation_started_at"] is not None

    # 4. Complete consultation
    comp_resp = staff_client.post(f"/api/tokens/{token_id}/complete-consultation")
    assert comp_resp.status_code == 200
    assert comp_resp.json()["status"] == "COMPLETED"
    assert comp_resp.json()["completed_at"] is not None


def test_8_invalid_transition_start_from_waiting(staff_client, sample_facility):
    """Test 8: Starting consultation directly from WAITING is rejected with 400."""
    t = _register_test_patient(staff_client, sample_facility, "Waiting Patient", "9800000001")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/start-consultation")
    assert resp.status_code == 400
    assert "READY" in resp.json()["detail"]


def test_9_invalid_transition_complete_from_ready(staff_client, sample_facility):
    """Test 9: Completing consultation before starting it is rejected with 400."""
    t = _register_test_patient(staff_client, sample_facility, "Ready Patient", "9800000001")
    dept_id = str(sample_facility["department"].id)
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t['token_id']}/present")

    resp = staff_client.post(f"/api/tokens/{t['token_id']}/complete-consultation")
    assert resp.status_code == 400
    assert "IN_CONSULTATION" in resp.json()["detail"]


def test_10_invalid_transition_mark_present_from_waiting(staff_client, sample_facility):
    """Test 10: Marking present when token is WAITING (not CALLED) is rejected with 400."""
    t = _register_test_patient(staff_client, sample_facility, "Waiting Patient", "9800000001")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/present")
    assert resp.status_code == 400
    assert "CALLED" in resp.json()["detail"]


def test_11_missing_token_operations_return_404(staff_client, sample_facility):
    """Test 11: Operations on non-existent token IDs return 404 Not Found."""
    fake_id = str(uuid.uuid4())
    assert staff_client.get(f"/api/tokens/{fake_id}/position").status_code == 404
    assert staff_client.get(f"/api/tokens/{fake_id}/waiting-time").status_code == 404
    assert staff_client.post(f"/api/tokens/{fake_id}/present").status_code == 404
    assert staff_client.post(f"/api/tokens/{fake_id}/start-consultation").status_code == 404
    assert staff_client.post(f"/api/tokens/{fake_id}/complete-consultation").status_code == 404


def test_12_cancelled_token_transitions_rejected(staff_client, sample_facility, db_session):
    """Test 12: Cancelled token cannot be marked present or started."""
    t = _register_test_patient(staff_client, sample_facility, "Cancelled Patient", "9800000001")
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t["token_id"])).first()
    tok.status = "CANCELLED"
    db_session.commit()

    assert staff_client.post(f"/api/tokens/{t['token_id']}/present").status_code == 400
    assert staff_client.post(f"/api/tokens/{t['token_id']}/start-consultation").status_code == 400


def test_13_completed_token_transitions_rejected(staff_client, sample_facility, db_session):
    """Test 13: Completed token cannot be marked present, started, or completed again."""
    t = _register_test_patient(staff_client, sample_facility, "Completed Patient", "9800000001")
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t["token_id"])).first()
    tok.status = "COMPLETED"
    tok.consultation_started_at = now_utc()
    tok.completed_at = now_utc()
    db_session.commit()

    assert staff_client.post(f"/api/tokens/{t['token_id']}/present").status_code == 400
    assert staff_client.post(f"/api/tokens/{t['token_id']}/start-consultation").status_code == 400
    assert staff_client.post(f"/api/tokens/{t['token_id']}/complete-consultation").status_code == 400


def test_14_status_change_creates_queue_event_history(staff_client, sample_facility):
    """Test 14: Every status transition generates an audit entry in queue_events."""
    t = _register_test_patient(staff_client, sample_facility, "Audit Patient", "9800000001")
    token_id = t["token_id"]
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{token_id}/present")
    staff_client.post(f"/api/tokens/{token_id}/start-consultation")
    staff_client.post(f"/api/tokens/{token_id}/complete-consultation")

    events_resp = staff_client.get(f"/api/tokens/{token_id}/events")
    assert events_resp.status_code == 200
    events = events_resp.json()

    # Initial + 4 transitions = 5 total events
    assert len(events) == 5
    event_types = [e["event_type"] for e in events]
    assert event_types == [
        "TOKEN_CREATED",
        "PATIENT_CALLED",
        "PATIENT_MARKED_PRESENT",
        "CONSULTATION_STARTED",
        "CONSULTATION_COMPLETED",
    ]


# ==============================================================================
# CATEGORY 3: CALL NEXT PATIENT (Tests 15 to 19)
# ==============================================================================

def test_15_call_next_selects_lowest_sequence(staff_client, sample_facility):
    """Test 15: Call next selects the earliest registered eligible waiting patient."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient 1", "9800000001")
    _register_test_patient(staff_client, sample_facility, "Patient 2", "9800000002")

    dept_id = str(sample_facility["department"].id)
    resp = staff_client.post(f"/api/queues/{dept_id}/call-next")

    assert resp.status_code == 200
    data = resp.json()
    assert data["has_patient"] is True
    assert data["called_token"]["token_id"] == t1["token_id"]
    assert data["called_token"]["status"] == "CALLED"
    assert data["remaining_waiting_count"] == 1


def test_16_call_next_empty_queue(staff_client, sample_facility):
    """Test 16: Call next on an empty queue gracefully returns has_patient=False."""
    dept_id = str(sample_facility["department"].id)
    resp = staff_client.post(f"/api/queues/{dept_id}/call-next")

    assert resp.status_code == 200
    data = resp.json()
    assert data["has_patient"] is False
    assert data["called_token"] is None
    assert "empty" in data["message"].lower()


def test_17_call_next_already_called_excluded(staff_client, sample_facility):
    """Test 17: Already called patients are not selected again by call next."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient 1", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient 2", "9800000002")
    dept_id = str(sample_facility["department"].id)

    # First call picks t1
    r1 = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert r1["called_token"]["token_id"] == t1["token_id"]

    # Second call picks t2
    r2 = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert r2["called_token"]["token_id"] == t2["token_id"]

    # Third call finds queue empty
    r3 = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert r3["has_patient"] is False


def test_18_call_next_in_consultation_excluded(staff_client, sample_facility, db_session):
    """Test 18: Tokens currently IN_CONSULTATION are never selected by call next."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient 1", "9800000001")
    tok1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t1["token_id"])).first()
    tok1.status = "IN_CONSULTATION"
    tok1.consultation_started_at = now_utc()
    db_session.commit()

    dept_id = str(sample_facility["department"].id)
    resp = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert resp["has_patient"] is False


def test_19_call_next_concurrency_protection(staff_client, sample_facility):
    """Test 19: Sequential calls smoothly decrement waiting count without collision."""
    dept_id = str(sample_facility["department"].id)
    tokens = [_register_test_patient(staff_client, sample_facility, f"Patient {i}", f"980000000{i}") for i in range(1, 4)]

    called_ids = []
    for _ in range(3):
        r = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
        assert r["has_patient"] is True
        called_ids.append(r["called_token"]["token_id"])

    assert len(called_ids) == 3
    assert len(set(called_ids)) == 3  # All distinct patients
    assert called_ids[0] == tokens[0]["token_id"]
    assert called_ids[1] == tokens[1]["token_id"]
    assert called_ids[2] == tokens[2]["token_id"]


# ==============================================================================
# CATEGORY 4: PATIENT PRESENT (Tests 20 to 22)
# ==============================================================================

def test_20_valid_called_to_ready(staff_client, sample_facility):
    """Test 20: Called patient successfully transitions to READY."""
    t = _register_test_patient(staff_client, sample_facility, "Present Patient", "9800000001")
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/present")

    assert resp.status_code == 200
    assert resp.json()["status"] == "READY"


def test_21_invalid_present_transition_rejected(staff_client, sample_facility):
    """Test 21: Marking present on non-CALLED token fails with 400."""
    t = _register_test_patient(staff_client, sample_facility, "Uncalled Patient", "9800000001")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/present")
    assert resp.status_code == 400


def test_22_patient_present_records_queue_event(staff_client, sample_facility):
    """Test 22: Marking present writes a PATIENT_MARKED_PRESENT event to audit log."""
    t = _register_test_patient(staff_client, sample_facility, "Present Patient", "9800000001")
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t['token_id']}/present")

    events = staff_client.get(f"/api/tokens/{t['token_id']}/events").json()
    assert any(e["event_type"] == "PATIENT_MARKED_PRESENT" for e in events)


# ==============================================================================
# CATEGORY 5: CONSULTATION MANAGEMENT (Tests 23 to 28)
# ==============================================================================

def test_23_valid_consultation_start(staff_client, sample_facility):
    """Test 23: READY patient transitions to IN_CONSULTATION."""
    t = _register_test_patient(staff_client, sample_facility, "Consult Patient", "9800000001")
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t['token_id']}/present")

    resp = staff_client.post(f"/api/tokens/{t['token_id']}/start-consultation")
    assert resp.status_code == 200
    assert resp.json()["status"] == "IN_CONSULTATION"
    assert resp.json()["consultation_started_at"] is not None


def test_24_invalid_consultation_start_rejected(staff_client, sample_facility):
    """Test 24: Starting consultation from CALLED status (without being marked READY) is rejected."""
    t = _register_test_patient(staff_client, sample_facility, "Premature Patient", "9800000001")
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/start-consultation")
    assert resp.status_code == 400
    assert "READY" in resp.json()["detail"]


def test_25_valid_consultation_completion(staff_client, sample_facility):
    """Test 25: IN_CONSULTATION token transitions to COMPLETED with duration computed."""
    t = _register_test_patient(staff_client, sample_facility, "Done Patient", "9800000001")
    token_id = t["token_id"]
    dept_id = str(sample_facility["department"].id)

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{token_id}/present")
    staff_client.post(f"/api/tokens/{token_id}/start-consultation")

    resp = staff_client.post(f"/api/tokens/{token_id}/complete-consultation")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "COMPLETED"
    assert data["completed_at"] is not None
    assert data["consultation_duration_seconds"] is not None
    assert data["consultation_duration_minutes"] is not None


def test_26_completion_without_start_rejected(staff_client, sample_facility):
    """Test 26: Completing consultation for WAITING token is rejected with 400."""
    t = _register_test_patient(staff_client, sample_facility, "Skipped Patient", "9800000001")
    resp = staff_client.post(f"/api/tokens/{t['token_id']}/complete-consultation")
    assert resp.status_code == 400


def test_27_consultation_duration_calculation(staff_client, sample_facility, db_session):
    """Test 27: Verify exact duration calculation from start and completed timestamps."""
    t = _register_test_patient(staff_client, sample_facility, "Timed Patient", "9800000001")
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t["token_id"])).first()

    started = now_utc() - timedelta(minutes=15, seconds=30)
    tok.status = "IN_CONSULTATION"
    tok.consultation_started_at = started
    db_session.commit()

    resp = staff_client.post(f"/api/tokens/{t['token_id']}/complete-consultation")
    assert resp.status_code == 200
    data = resp.json()
    # Should be approx 15.5 minutes / 930 seconds
    assert data["consultation_duration_seconds"] >= 930
    assert data["consultation_duration_minutes"] >= 15.0


def test_28_one_active_consultation_per_doctor_enforced(staff_client, sample_facility):
    """Test 28: Doctor cannot have two active consultations simultaneously (409 Conflict)."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient 1", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient 2", "9800000002")
    dept_id = str(sample_facility["department"].id)

    # Put t1 in consultation
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")

    # Put t2 into READY
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t2['token_id']}/present")

    # Attempt to start consultation for t2 with the same doctor -> must fail with 409!
    resp2 = staff_client.post(f"/api/tokens/{t2['token_id']}/start-consultation")
    assert resp2.status_code == 409
    assert "already has an active consultation" in resp2.json()["detail"]


# ==============================================================================
# CATEGORY 6: WAITING-TIME ESTIMATION (Tests 29 to 33)
# ==============================================================================

def test_29_waiting_time_default_duration_fallback(staff_client, sample_facility):
    """Test 29: Uses DEFAULT_CONSULTATION_MINUTES when no completed history exists."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient 1", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient 2", "9800000002")

    wt1 = staff_client.get(f"/api/tokens/{t1['token_id']}/waiting-time").json()
    assert wt1["calculation_basis"] == "DEFAULT_DURATION"
    assert wt1["consultation_duration_assumed_mins"] == settings.DEFAULT_CONSULTATION_MINUTES
    assert wt1["estimated_waiting_minutes"] == 0  # 0 patients ahead

    wt2 = staff_client.get(f"/api/tokens/{t2['token_id']}/waiting-time").json()
    assert wt2["calculation_basis"] == "DEFAULT_DURATION"
    assert wt2["patients_ahead"] == 1
    assert wt2["estimated_waiting_minutes"] == settings.DEFAULT_CONSULTATION_MINUTES


def test_30_waiting_time_historical_average(staff_client, sample_facility, db_session):
    """Test 30: Uses doctor historical average when >= 3 completed visits exist."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]
    now = now_utc()
    today = get_clinic_date(c.timezone)

    # Seed 3 completed consultations with 20 minutes duration each
    for i in range(1, 4):
        pat = Patient(id=uuid.uuid4(), full_name=f"Hist {i}", phone_number=f"987000000{i}", created_at=now, updated_at=now)
        db_session.add(pat)
        db_session.flush()

        tok = QueueToken(
            id=uuid.uuid4(),
            clinic_id=c.id,
            department_id=d.id,
            doctor_id=doc.id,
            patient_id=pat.id,
            token_date=today,
            sequence_number=100 + i,
            token_number=f"GM-10{i}",
            registration_source="STAFF",
            status="COMPLETED",
            registration_time=now - timedelta(minutes=60),
            consultation_started_at=now - timedelta(minutes=40),
            completed_at=now - timedelta(minutes=20),
            created_at=now,
            updated_at=now,
        )
        db_session.add(tok)
    db_session.commit()

    # Now register a new waiting patient
    t_wait1 = _register_test_patient(staff_client, sample_facility, "Wait One", "9800000010")
    t_wait2 = _register_test_patient(staff_client, sample_facility, "Wait Two", "9800000011")

    wt2 = staff_client.get(f"/api/tokens/{t_wait2['token_id']}/waiting-time").json()
    assert wt2["calculation_basis"] == "HISTORICAL_AVERAGE"
    assert wt2["consultation_duration_assumed_mins"] == 20
    assert wt2["patients_ahead"] == 1
    assert wt2["estimated_waiting_minutes"] == 20


def test_31_waiting_time_accounts_for_in_progress_consultation(staff_client, sample_facility, db_session):
    """Test 31: Active in-progress consultation contributes remaining time to waiting estimate."""
    t1 = _register_test_patient(staff_client, sample_facility, "In Room", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Waiting", "9800000002")
    dept_id = str(sample_facility["department"].id)

    # Move t1 into consultation
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")

    wt2 = staff_client.get(f"/api/tokens/{t2['token_id']}/waiting-time").json()
    assert wt2["is_consultation_in_progress"] is True
    assert wt2["patients_ahead"] == 0  # t1 is already inside room; 0 patients waiting ahead
    assert wt2["estimated_waiting_minutes"] > 0


def test_32_waiting_time_updates_as_queue_progresses(staff_client, sample_facility):
    """Test 32: As consultations complete, waiting time for remaining patients reduces."""
    t1 = _register_test_patient(staff_client, sample_facility, "Patient One", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient Two", "9800000002")
    dept_id = str(sample_facility["department"].id)

    # Initial wait for t2: 1 patient ahead (10 mins)
    init_wt = staff_client.get(f"/api/tokens/{t2['token_id']}/waiting-time").json()["estimated_waiting_minutes"]
    assert init_wt == 10

    # Progress t1 to completion
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")
    staff_client.post(f"/api/tokens/{t1['token_id']}/complete-consultation")

    # Now t2 has 0 patients ahead, wait drops to 0
    updated_wt = staff_client.get(f"/api/tokens/{t2['token_id']}/waiting-time").json()["estimated_waiting_minutes"]
    assert updated_wt == 0


def test_33_waiting_time_never_negative(staff_client, sample_facility, db_session):
    """Test 33: Waiting time estimate is guaranteed never to return negative minutes."""
    t = _register_test_patient(staff_client, sample_facility, "Overtime Patient", "9800000001")
    tok = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(t["token_id"])).first()
    # Started 30 mins ago (exceeding default 10 min)
    tok.status = "IN_CONSULTATION"
    tok.consultation_started_at = now_utc() - timedelta(minutes=30)
    db_session.commit()

    wt = staff_client.get(f"/api/tokens/{t['token_id']}/waiting-time").json()
    assert wt["estimated_waiting_minutes"] >= 0


# ==============================================================================
# CATEGORY 7: DEPARTMENT QUEUE SUMMARY & INTEGRATION (Tests 34 to 36)
# ==============================================================================

def test_34_department_queue_summary_api(staff_client, sample_facility):
    """Test 34: GET /api/queues/{department_id} provides accurate real-time queue metrics."""
    dept_id = str(sample_facility["department"].id)

    # Register 3 patients
    t1 = _register_test_patient(staff_client, sample_facility, "Patient One", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Patient Two", "9800000002")
    _register_test_patient(staff_client, sample_facility, "Patient Three", "9800000003")

    # Complete t1
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")
    staff_client.post(f"/api/tokens/{t1['token_id']}/complete-consultation")

    # Call t2
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    # Fetch department queue summary
    resp = staff_client.get(f"/api/queues/{dept_id}")
    assert resp.status_code == 200
    data = resp.json()

    assert data["total_registered"] == 3
    assert data["completed_count"] == 1
    assert data["called_count"] == 1
    assert data["waiting_count"] == 1
    assert data["current_called"]["token_id"] == t2["token_id"]
    assert len(data["called_patients"]) == 1
    assert len(data["waiting_patients"]) == 1
    assert data["waiting_patients"][0]["queue_position"] == 2
    assert data["waiting_patients"][0]["patients_ahead"] == 1


def test_35_full_patient_journey_end_to_end(staff_client, sample_facility):
    """Test 35: Complete end-to-end patient lifecycle from registration through completion."""
    dept_id = str(sample_facility["department"].id)

    # Step 1: Register patient
    reg = _register_test_patient(staff_client, sample_facility, "Ramesh Rao", "9821098210")
    token_id = reg["token_id"]
    assert reg["status"] == "WAITING"

    # Step 2: Verify queue position
    pos = staff_client.get(f"/api/tokens/{token_id}/position").json()
    assert pos["queue_position"] == 1
    assert pos["status"] == "WAITING"

    # Step 3: Staff calls next patient
    call = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert call["has_patient"] is True
    assert call["called_token"]["token_id"] == token_id
    assert call["called_token"]["status"] == "CALLED"

    # Step 4: Patient marked present
    pres = staff_client.post(f"/api/tokens/{token_id}/present").json()
    assert pres["status"] == "READY"

    # Step 5: Start consultation
    cons = staff_client.post(f"/api/tokens/{token_id}/start-consultation").json()
    assert cons["status"] == "IN_CONSULTATION"
    assert cons["consultation_started_at"] is not None

    # Step 6: Complete consultation
    comp = staff_client.post(f"/api/tokens/{token_id}/complete-consultation").json()
    assert comp["status"] == "COMPLETED"
    assert comp["completed_at"] is not None
    assert comp["consultation_duration_seconds"] is not None

    # Step 7: Verify final token details & event trail
    final_tok = staff_client.get(f"/api/tokens/{token_id}").json()
    assert final_tok["status"] == "COMPLETED"

    events = staff_client.get(f"/api/tokens/{token_id}/events").json()
    assert len(events) == 5
    assert [e["new_status"] for e in events] == [
        "WAITING",
        "CALLED",
        "READY",
        "IN_CONSULTATION",
        "COMPLETED",
    ]


def test_36_next_patient_becomes_eligible_after_completion(staff_client, sample_facility):
    """Test 36: Next patient advances to the front and can be called after prior patient completes."""
    dept_id = str(sample_facility["department"].id)

    t1 = _register_test_patient(staff_client, sample_facility, "First In Line", "9800000001")
    t2 = _register_test_patient(staff_client, sample_facility, "Second In Line", "9800000002")

    # Complete first patient
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/start-consultation")
    staff_client.post(f"/api/tokens/{t1['token_id']}/complete-consultation")

    # Check position of second patient -> now position 1
    pos2 = staff_client.get(f"/api/tokens/{t2['token_id']}/position").json()
    assert pos2["queue_position"] == 1

    # Call next -> must be t2
    call2 = staff_client.post(f"/api/queues/{dept_id}/call-next").json()
    assert call2["has_patient"] is True
    assert call2["called_token"]["token_id"] == t2["token_id"]
    assert call2["called_token"]["status"] == "CALLED"
