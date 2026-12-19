from __future__ import annotations
import uuid
import pytest
from datetime import datetime, timezone
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError, ProgrammingError

from app.main import app, _clean_pydantic_message
from app.database import get_db, DatabaseUnavailableError
from app.models.queue import QueueToken, QueueCounter
from app.utils.phone import normalize_phone_number, validate_and_normalize_indian_phone
from app.utils.timezone import ensure_utc


# ==============================================================================
# 1. UNIT TESTS (Phone Validation, Formatting, Error Cleaning, Timezone)
# ==============================================================================

@pytest.mark.parametrize(
    "valid_input,expected",
    [
        ("6123456789", "+916123456789"),
        ("7123456789", "+917123456789"),
        ("8123456789", "+918123456789"),
        ("9876543210", "+919876543210"),
        ("09876543210", "+919876543210"),
        ("919876543210", "+919876543210"),
        ("+919876543210", "+919876543210"),
        ("+91 98765-43210", "+919876543210"),
        ("(0) 98765.43210", "+919876543210"),
    ],
)
def test_unit_valid_indian_mobile_numbers_and_prefixes(valid_input, expected):
    """Valid Indian mobile numbers starting with 6-9 across accepted formats normalize to +91XXXXXXXXXX."""
    assert normalize_phone_number(valid_input) == expected


@pytest.mark.parametrize(
    "invalid_input",
    [
        "1234567890",
        "0000000000",
        "00000000000",
        "+910000000000",
        "+911234567890",
        "01234567890",
        "911234567890",
        "5987654321",
        "2345678901",
        "98765",
        "+14155552671",
        "abcdefghij",
        "",
    ],
)
def test_unit_invalid_indian_mobile_numbers_rejected(invalid_input):
    """Invalid numbers (leading 0-5, all zeros, 1234567890, short strings) are strictly rejected."""
    is_valid, normalized, err = validate_and_normalize_indian_phone(invalid_input)
    assert is_valid is False
    assert normalized == ""
    assert len(err) > 0
    with pytest.raises(ValueError):
        normalize_phone_number(invalid_input)


def test_unit_clean_pydantic_message_strips_jargon():
    """Verify Pydantic internal prefixes are stripped into friendly validation messages."""
    assert _clean_pydantic_message("Value error, Invalid mobile number.", "phone_number") == "Invalid mobile number."
    assert _clean_pydantic_message("Field required", "full_name") == "Full name is required."


def test_unit_ensure_utc_normalizes_naive_datetimes():
    """Verify naive SQLite datetimes are always normalized to explicit UTC (+00:00)."""
    naive = datetime(2026, 12, 9, 7, 30, 0)
    aware = ensure_utc(naive)
    assert aware.tzinfo == timezone.utc
    assert aware.isoformat().endswith("+00:00")


# ==============================================================================
# 2. SQLITE INTEGRATION TESTS (API Validation, Duplicate Flow, 503 Handling)
# ==============================================================================

def test_sqlite_api_rejects_invalid_indian_numbers_with_clean_msg(client, sample_facility):
    """Registration API rejects 1234567890 and 0000000000 with HTTP 422 and clean non-jargon message."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    for bad_phone in ["1234567890", "0000000000"]:
        resp = client.post(
            "/api/patients/register",
            json={
                "full_name": "Invalid Phone Tester",
                "phone_number": bad_phone,
                "preferred_language": "en",
                "clinic_id": str(c.id),
                "department_id": str(d.id),
                "doctor_id": str(doc.id),
                "registration_source": "WEB",
            },
        )
        assert resp.status_code == 422
        errors = resp.json()["detail"]
        assert any(e["loc"][-1] == "phone_number" for e in errors)
        msg = errors[0]["msg"]
        assert "Value error" not in msg
        assert "6, 7, 8, or 9" in msg


def test_sqlite_duplicate_detection_blocks_before_issuing_token(client, sample_facility, db_session):
    """Duplicate active registration detects active token and returns 409 WITHOUT creating a second token."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    payload = {
        "full_name": "Savita Deshmukh",
        "phone_number": "+91 98230-11223",
        "preferred_language": "mr",
        "clinic_id": str(c.id),
        "department_id": str(d.id),
        "doctor_id": str(doc.id),
        "registration_source": "WEB",
    }

    first = client.post("/api/patients/register", json=payload)
    assert first.status_code == 201
    t1 = first.json()
    assert t1["token_number"] == "GM-001"

    # Attempt unconfirmed duplicate registration
    second = client.post("/api/patients/register", json=payload)
    assert second.status_code == 409
    detail = second.json()["detail"]
    assert detail["code"] == "DUPLICATE_ACTIVE_REGISTRATION"
    assert detail["existing_token"]["token_id"] == t1["token_id"]
    assert detail["existing_token"]["token_number"] == "GM-001"
    assert detail["existing_token"]["status"] == "WAITING"

    # Verify queue counter did NOT increment and no second token was created
    tokens = db_session.query(QueueToken).all()
    assert len(tokens) == 1
    counter = db_session.query(QueueCounter).first()
    assert counter.last_sequence_number == 1


def test_sqlite_duplicate_explicit_confirmation_issues_token_and_prevents_retry_double(staff_client, sample_facility, db_session):
    """Explicit confirmation issues 2nd token, while replaying same confirmation ID is blocked to prevent 3rd token."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    base = {
        "full_name": "Kiran Pawar",
        "phone_number": "9811122299",
        "preferred_language": "en",
        "clinic_id": str(c.id),
        "department_id": str(d.id),
        "doctor_id": str(doc.id),
        "registration_source": "STAFF",
    }

    r1 = staff_client.post("/api/patients/register", json=base)
    assert r1.status_code == 201
    t1_id = r1.json()["token_id"]

    # Confirm explicit repeat visit citing t1_id
    confirmed_payload = {
        **base,
        "confirm_duplicate": True,
        "confirmed_existing_token_id": t1_id,
    }
    r2 = staff_client.post("/api/patients/register", json=confirmed_payload)
    assert r2.status_code == 201
    r2_data = r2.json()
    assert r2_data["token_number"] == "GM-002"
    assert r2_data["patient_id"] == r1.json()["patient_id"]
    assert r2_data["duplicate_warning"] is True

    # Accidental double-submit / retry with stale confirmed_existing_token_id must NOT issue GM-003!
    r3_retry = staff_client.post("/api/patients/register", json=confirmed_payload)
    assert r3_retry.status_code == 409
    assert r3_retry.json()["detail"]["code"] == "DUPLICATE_CONFIRMATION_STALE"
    assert db_session.query(QueueToken).count() == 2


def test_sqlite_repeat_visit_after_completion_succeeds_without_block(staff_client, sample_facility):
    """Once an earlier token is COMPLETED, returning for a new consultation succeeds without duplicate block."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    payload = {
        "full_name": "Arun Verma",
        "phone_number": "9845098450",
        "preferred_language": "hi",
        "clinic_id": str(c.id),
        "department_id": str(d.id),
        "doctor_id": str(doc.id),
        "registration_source": "WEB",
    }

    r1 = staff_client.post("/api/patients/register", json=payload).json()
    t1_id = r1["token_id"]

    # Complete full journey
    staff_client.post(f"/api/queues/{d.id}/call-next")
    staff_client.post(f"/api/tokens/{t1_id}/present")
    staff_client.post(f"/api/tokens/{t1_id}/start-consultation")
    staff_client.post(f"/api/tokens/{t1_id}/complete-consultation")

    # Second visit on same day should proceed smoothly
    r2 = staff_client.post("/api/patients/register", json=payload)
    assert r2.status_code == 201
    assert r2.json()["token_number"] == "GM-002"
    assert r2.json()["duplicate_warning"] is False


def test_sqlite_database_unavailable_returns_503_sanitized():
    """Database connection failures or unconfigured DB return HTTP 503 with zero credential/SQL leakage."""
    def fail_unconfigured():
        raise DatabaseUnavailableError("DATABASE_URL missing or unreachable postgres://secret:pass@host")

    def fail_operational():
        raise OperationalError("SELECT 1", {}, Exception("FATAL: tenant/user secret not found"))

    try:
        # Case A: DatabaseUnavailableError in dependency
        app.dependency_overrides[get_db] = fail_unconfigured
        with TestClient(app, raise_server_exceptions=False) as tc:
            res = tc.get("/api/clinics")
            assert res.status_code == 503
            body = res.json()
            assert body["error_code"] == "DATABASE_UNAVAILABLE"
            assert "secret" not in res.text
            assert "postgres" not in res.text

        # Case B: SQLAlchemy OperationalError during query
        app.dependency_overrides[get_db] = fail_operational
        with TestClient(app, raise_server_exceptions=False) as tc:
            res = tc.post("/api/patients/register", json={
                "full_name": "Test User",
                "phone_number": "9876543210",
                "preferred_language": "en",
                "clinic_id": str(uuid.uuid4()),
                "department_id": str(uuid.uuid4()),
                "doctor_id": str(uuid.uuid4()),
                "registration_source": "WEB",
            })
            assert res.status_code == 503
            assert res.json()["error_code"] == "DATABASE_UNAVAILABLE"
            assert "FATAL" not in res.text
            assert "tenant/user" not in res.text
    finally:
        app.dependency_overrides.clear()


def test_sqlite_non_connectivity_errors_not_masked_as_503():
    """Ensure ProgrammingError / validation errors are NOT misclassified as HTTP 503 DB unavailable."""
    def fail_programming():
        raise ProgrammingError("SELECT bad_col", {}, Exception("column bad_col does not exist"))

    try:
        app.dependency_overrides[get_db] = fail_programming
        with TestClient(app, raise_server_exceptions=False) as tc:
            res = tc.get("/api/clinics")
            assert res.status_code == 500
    finally:
        app.dependency_overrides.clear()


def test_sqlite_health_and_readiness_when_db_down(monkeypatch):
    """Readiness probe /api/ready strictly returns 503 when DB connectivity check returns False."""
    from app.services import health_service

    monkeypatch.setattr(
        health_service,
        "check_database_connection",
        lambda: {"connected": False, "message": "Database unreachable"},
    )

    with TestClient(app) as tc:
        health_res = tc.get("/api/health")
        assert health_res.status_code == 200
        assert health_res.json()["api"] == "online"
        assert health_res.json()["database"]["status"] == "disconnected"

        ready_res = tc.get("/api/ready")
        assert ready_res.status_code == 503
        assert ready_res.json()["status"] == "not_ready"
        assert ready_res.json()["database"]["status"] == "disconnected"


def test_sqlite_api_timestamps_include_utc_offset(client, sample_facility):
    """API responses always include explicit timezone offset (+00:00 / Z) so UI never misparses UTC."""
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    doc = sample_facility["doctor"]

    reg = client.post(
        "/api/patients/register",
        json={
            "full_name": "Timezone Check",
            "phone_number": "9876501234",
            "preferred_language": "en",
            "clinic_id": str(c.id),
            "department_id": str(d.id),
            "doctor_id": str(doc.id),
            "registration_source": "WEB",
        },
    ).json()

    assert reg["registration_time"].endswith("Z") or reg["registration_time"].endswith("+00:00")
    assert reg["clinic_timezone"] == "Asia/Kolkata"

    events = client.get(f"/api/tokens/{reg['token_id']}/events").json()
    assert events[0]["created_at"].endswith("Z") or events[0]["created_at"].endswith("+00:00")
