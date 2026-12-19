from __future__ import annotations
import uuid

from app.models.staff import AuditLog, StaffUser
from app.utils.security import create_access_token


def _reg_public(client, facility, name: str, phone: str) -> dict:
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
        },
    )
    assert res.status_code == 201
    return res.json()


def test_cp5_1_login_me_and_logout_token_revocation(client, staff_users):
    login_res = client.post(
        "/api/auth/login",
        json={"username": "nurse", "password": "Nurse@123!"},
    )
    assert login_res.status_code == 200, login_res.text
    body = login_res.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["role"] == "NURSE"
    assert "password_hash" not in body["user"]
    token = body["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["username"] == "nurse"

    out = client.post("/api/auth/logout", headers=headers)
    assert out.status_code == 200

    # Logged-out token must immediately fail verification
    reused = client.get("/api/auth/me", headers=headers)
    assert reused.status_code == 401


def test_cp5_2_invalid_login_and_rate_limiting(client, staff_users):
    for _ in range(10):
        res = client.post(
            "/api/auth/login",
            json={"username": "nurse", "password": "WrongPassword!"},
        )
        assert res.status_code == 401

    rate_limited = client.post(
        "/api/auth/login",
        json={"username": "nurse", "password": "WrongPassword!"},
    )
    assert rate_limited.status_code == 429


def test_cp5_3_tampered_and_expired_jwt_rejected(client, staff_users):
    nurse = staff_users["nurse"]
    expired = create_access_token(
        user_id=nurse.id,
        username=nurse.username,
        role=nurse.role,
        expires_minutes=-5,
    )
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401

    valid = create_access_token(user_id=nurse.id, username=nurse.username, role=nurse.role)
    tampered = valid[:-4] + ("AAAA" if not valid.endswith("AAAA") else "BBBB")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401


def test_cp5_4_deactivated_staff_account_rejected(client, staff_users, db_session):
    nurse = staff_users["nurse"]
    valid = create_access_token(user_id=nurse.id, username=nurse.username, role=nurse.role)

    nurse.is_active = False
    db_session.commit()

    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {valid}"}).status_code == 401
    login_res = client.post(
        "/api/auth/login",
        json={"username": "nurse", "password": "Nurse@123!"},
    )
    assert login_res.status_code == 403


def test_cp5_5_unauthenticated_blocked_across_all_protected_routes(client, sample_facility):
    dept_id = str(sample_facility["department"].id)
    doc_id = str(sample_facility["doctor"].id)
    tok = _reg_public(client, sample_facility, "Public WalkIn", "9810000900")
    tid = tok["token_id"]

    protected_calls = [
        ("GET", f"/api/queues/{dept_id}", None),
        ("POST", f"/api/queues/{dept_id}/call-next", None),
        ("POST", f"/api/queues/{dept_id}/pause", {"reason": "Break"}),
        ("POST", f"/api/queues/{dept_id}/resume", None),
        ("GET", "/api/registrations", None),
        ("POST", f"/api/tokens/{tid}/present", None),
        ("POST", f"/api/tokens/{tid}/start-consultation", None),
        ("POST", f"/api/tokens/{tid}/complete-consultation", None),
        ("POST", f"/api/tokens/{tid}/miss", {}),
        ("POST", f"/api/tokens/{tid}/reenter", {}),
        ("POST", f"/api/tokens/{tid}/cancel", {"reason": "Test"}),
        ("POST", f"/api/tokens/{tid}/emergency", {"reason": "Urgent"}),
        ("DELETE", f"/api/tokens/{tid}/emergency", None),
        ("PATCH", f"/api/doctors/{doc_id}/availability", {"availability_status": "DELAYED", "estimated_delay_minutes": 10}),
        ("GET", f"/api/doctors/{doc_id}/availability-history", None),
        ("GET", "/api/settings/operational", None),
        ("PATCH", "/api/settings/operational", {"grace_period_minutes": 7}),
        ("GET", "/api/staff/notifications/failed", None),
        ("GET", "/api/admin/audit-logs", None),
        ("GET", "/api/admin/staff-users", None),
        ("GET", "/api/auth/me", None),
    ]

    for method, path, body in protected_calls:
        res = client.request(method, path, json=body)
        assert res.status_code == 401, f"Expected 401 for unauthenticated {method} {path}, got {res.status_code}"

    # Staff-assisted registration source also requires authenticated staff token
    staff_reg = client.post(
        "/api/patients/register",
        json={
            "full_name": "Spoofed Desk Reg",
            "phone_number": "9810000901",
            "preferred_language": "en",
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": dept_id,
            "doctor_id": doc_id,
            "registration_source": "STAFF",
        },
    )
    assert staff_reg.status_code == 401


def test_cp5_6_receptionist_rbac_permissions_and_403_restrictions(
    receptionist_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    doc_id = str(sample_facility["doctor"].id)
    tok = _reg_public(receptionist_client, sample_facility, "Reception Patient", "9810000902")
    tid = tok["token_id"]

    # Allowed for Receptionist: queue viewing, registrations, call-next, present, cancel, settings GET
    assert receptionist_client.get(f"/api/queues/{dept_id}").status_code == 200
    assert receptionist_client.get("/api/registrations").status_code == 200
    assert receptionist_client.get("/api/settings/operational").status_code == 200
    assert receptionist_client.post(f"/api/queues/{dept_id}/call-next").status_code == 200
    assert receptionist_client.post(f"/api/tokens/{tid}/present").status_code == 200

    # Forbidden (403) for Receptionist: emergency priority, clinical consultation start/complete, doctor availability, queue pause, admin endpoints
    assert receptionist_client.post(f"/api/tokens/{tid}/emergency", json={"reason": "Chest pain"}).status_code == 403
    assert receptionist_client.post(f"/api/tokens/{tid}/start-consultation").status_code == 403
    assert receptionist_client.patch(f"/api/doctors/{doc_id}/availability", json={"availability_status": "ON_BREAK"}).status_code == 403
    assert receptionist_client.post(f"/api/queues/{dept_id}/pause", json={"reason": "Test"}).status_code == 403
    assert receptionist_client.patch("/api/settings/operational", json={"grace_period_minutes": 10}).status_code == 403
    assert receptionist_client.get("/api/admin/audit-logs").status_code == 403
    assert receptionist_client.get("/api/admin/staff-users").status_code == 403


def test_cp5_7_nurse_rbac_clinical_allowed_and_admin_forbidden_403(
    staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    tok = _reg_public(staff_client, sample_facility, "Nurse Triage", "9810000903")
    tid = tok["token_id"]

    # Nurse CAN assign/remove emergency & pause/resume queue & start/complete consultations
    assert staff_client.post(f"/api/tokens/{tid}/emergency", json={"reason": "Fever & fainting"}).status_code == 200
    assert staff_client.post(f"/api/queues/{dept_id}/pause", json={"reason": "Emergency room transfer"}).status_code == 200
    assert staff_client.post(f"/api/queues/{dept_id}/resume").status_code == 200

    # Nurse CANNOT mutate admin settings or access staff/audit management -> 403 Forbidden
    assert staff_client.patch("/api/settings/operational", json={"grace_period_minutes": 9}).status_code == 403
    assert staff_client.get("/api/admin/audit-logs").status_code == 403
    assert staff_client.get("/api/admin/staff-users").status_code == 403


def test_cp5_8_admin_staff_management_and_audit_trail(
    admin_client, client, sample_facility, db_session
):
    # Admin creates a new receptionist account
    created = admin_client.post(
        "/api/admin/staff-users",
        json={
            "username": "new_desk_staff",
            "full_name": "Meera Desk",
            "role": "RECEPTIONIST",
            "password": "StrongPassword#2026",
            "clinic_id": str(sample_facility["clinic"].id),
            "department_id": str(sample_facility["department"].id),
        },
    )
    assert created.status_code == 201
    created_data = created.json()
    assert "password" not in created_data
    assert "password_hash" not in created_data

    # Verify stored hashed password is NOT plaintext in DB
    db_user = db_session.query(StaffUser).filter(StaffUser.username == "new_desk_staff").first()
    assert db_user is not None
    assert db_user.password_hash != "StrongPassword#2026"
    assert db_user.password_hash.startswith("pbkdf2_sha256$")

    # New staff user can log in immediately
    login_new = client.post(
        "/api/auth/login",
        json={"username": "new_desk_staff", "password": "StrongPassword#2026"},
    )
    assert login_new.status_code == 200

    # Admin cannot self-deactivate
    me_id = admin_client.get("/api/auth/me").json()["id"]
    self_deact = admin_client.patch(f"/api/admin/staff-users/{me_id}", json={"is_active": False})
    assert self_deact.status_code == 400

    # Admin inspects audit logs
    audit_res = admin_client.get("/api/admin/audit-logs")
    assert audit_res.status_code == 200
    actions = [item["action"] for item in audit_res.json()["items"]]
    assert "STAFF_USER_CREATED" in actions
