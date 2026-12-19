from __future__ import annotations
import uuid
import time
import pytest


def _reg(client, facility, name: str, phone: str) -> dict:
    resp = client.post(
        "/api/patients/register",
        json={
            "full_name": name,
            "phone_number": phone,
            "preferred_language": "en",
            "clinic_id": str(facility["clinic"].id),
            "department_id": str(facility["department"].id),
            "doctor_id": str(facility["doctor"].id),
            "registration_source": "STAFF",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def test_bug1_multiple_called_patients_all_remain_visible(staff_client, sample_facility):
    """BUG 1 Regression: Calling a 2nd patient before 1st is marked present keeps BOTH visible in called_patients."""
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Called One", "9810000001")
    t2 = _reg(staff_client, sample_facility, "Called Two", "9810000002")
    _reg(staff_client, sample_facility, "Waiting Three", "9810000003")

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    q = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q["called_count"] == 2
    assert len(q["called_patients"]) == 2
    called_ids = [item["token_id"] for item in q["called_patients"]]
    assert called_ids == [t1["token_id"], t2["token_id"]]
    assert q["current_called"]["token_id"] == t1["token_id"]


def test_bug4_deterministic_fifo_ordering_when_multiple_ready(staff_client, sample_facility):
    """BUG 4 Regression: Even when 2nd patient is marked READY before 1st, 1st stays first in READY order."""
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "First Reg", "9810000001")
    t2 = _reg(staff_client, sample_facility, "Second Reg", "9810000002")

    # Call both
    staff_client.post(f"/api/queues/{dept_id}/call-next")
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    # Mark second present FIRST, then first present SECOND
    staff_client.post(f"/api/tokens/{t2['token_id']}/present")
    staff_client.post(f"/api/tokens/{t1['token_id']}/present")

    q = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q["ready_count"] == 2
    ready_ids = [item["token_id"] for item in q["ready_patients"]]
    assert ready_ids == [t1["token_id"], t2["token_id"]]
    assert q["current_ready"]["token_id"] == t1["token_id"]


def test_bug5_position_and_patients_ahead_consistency(staff_client, sample_facility):
    """BUG 5 Regression: Waiting token behind a CALLED token reports Position 2 (1 patient ahead), never #1 next."""
    dept_id = str(sample_facility["department"].id)
    t1 = _reg(staff_client, sample_facility, "Patient A", "9810000001")
    t2 = _reg(staff_client, sample_facility, "Patient B", "9810000002")

    # Call Patient A (CALLED, not yet consulting)
    staff_client.post(f"/api/queues/{dept_id}/call-next")

    track_b = staff_client.get(f"/api/tokens/{t2['token_id']}/track").json()
    assert track_b["position"]["queue_position"] == 2
    assert track_b["position"]["patients_ahead"] == 1
    assert track_b["waiting_time"]["queue_position"] == 2
    assert track_b["waiting_time"]["patients_ahead"] == 1
    assert track_b["position"]["patients_ahead"] == track_b["position"]["queue_position"] - 1

    # Also verify department queue list matches identically
    q = staff_client.get(f"/api/queues/{dept_id}").json()
    assert q["waiting_patients"][0]["token_id"] == t2["token_id"]
    assert q["waiting_patients"][0]["queue_position"] == 2
    assert q["waiting_patients"][0]["patients_ahead"] == 1


def test_bug6_and_bug7_lookup_beyond_50_tokens_and_single_request_speed(staff_client, client, sample_facility):
    """BUG 6 & 7 Regression: Create 60 synthetic registrations and verify direct indexed lookup finds GM-060 quickly in 1 call."""
    # Register 60 synthetic patients (each with unique phone last 2 digits)
    last_token = None
    for i in range(1, 61):
        last_token = _reg(staff_client, sample_facility, f"Synthetic Patient {i}", f"982000{i:04d}")

    assert last_token["token_number"] == "GM-060"

    t0 = time.perf_counter()
    res = client.get("/api/tokens/lookup?token_number=gm-060")
    elapsed = time.perf_counter() - t0

    assert res.status_code == 200
    data = res.json()
    assert data["token"]["id"] == last_token["token_id"]
    assert data["token"]["token_number"] == "GM-060"
    assert data["position"]["queue_position"] == 60
    assert data["position"]["patients_ahead"] == 59
    assert elapsed < 1.0  # Direct indexed lookup without N+1 sequential page fetches


def test_bug6_lookup_invalid_and_missing_tokens(client, sample_facility):
    """Direct token lookup validates format (422) and returns clear 404 when missing."""
    bad = client.get("/api/tokens/lookup?token_number=invalid!!")
    assert bad.status_code == 422

    missing = client.get("/api/tokens/lookup?token_number=GM-999")
    assert missing.status_code == 404
    assert "GM-999" in missing.json()["detail"]
