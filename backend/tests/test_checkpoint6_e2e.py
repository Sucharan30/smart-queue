from __future__ import annotations
import os
import subprocess
import sys
import uuid
from datetime import timedelta

from app.models.queue import QueueToken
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


def test_cp6_1_e2e_normal_flow_notifications_and_completion(
    client, staff_client, sample_facility
):
    dept_id = str(sample_facility["department"].id)
    p1 = _reg(client, sample_facility, "Meera Nair", "9810000801", lang="en")
    p2 = _reg(client, sample_facility, "सीता शर्मा", "9810000802", lang="hi")
    p3 = _reg(client, sample_facility, "अशोक कुलकर्णी", "9810000803", lang="mr")

    # Initial simulated registration notifications generated cleanly in EN, HI, MR
    for tok, expected_lang in [(p1, "en"), (p2, "hi"), (p3, "mr")]:
        feed = client.get(f"/api/tokens/{tok['token_id']}/notifications").json()
        assert feed["is_simulation"] is True
        assert feed["notifications"][0]["language"] == expected_lang
        assert feed["notifications"][0]["delivery_status"] == "SIMULATED"

    # Call p1 -> marks CALLED + triggers TOKEN_CALLED + TURN_APPROACHING for approaching p2/p3
    call1 = staff_client.post(f"/api/queues/{dept_id}/call-next")
    assert call1.status_code == 200
    assert call1.json()["called_token"]["token_id"] == p1["token_id"]

    # Live public tracking endpoint sees CALLED immediately
    track1 = client.get(f"/api/tokens/{p1['token_id']}/track").json()
    assert track1["position"]["status"] == "CALLED"

    # Present -> Start -> Complete
    staff_client.post(f"/api/tokens/{p1['token_id']}/present")
    staff_client.post(f"/api/tokens/{p1['token_id']}/start-consultation")
    comp = staff_client.post(f"/api/tokens/{p1['token_id']}/complete-consultation")
    assert comp.status_code == 200

    feed1 = client.get(f"/api/tokens/{p1['token_id']}/notifications").json()["notifications"]
    msg_types = [m["message_type"] for m in feed1]
    assert msg_types == ["PATIENT_REGISTERED", "TOKEN_CALLED", "CONSULTATION_COMPLETED"]


def test_cp6_2_e2e_missed_turn_and_late_reentry_journey(
    client, staff_client, sample_facility, db_session
):
    dept_id = str(sample_facility["department"].id)
    p1 = _reg(client, sample_facility, "Missed Walker", "9810000804", lang="en")
    p2 = _reg(client, sample_facility, "Timely Patient", "9810000805", lang="en")

    staff_client.post(f"/api/queues/{dept_id}/call-next")
    tok1 = db_session.query(QueueToken).filter(QueueToken.id == uuid.UUID(p1["token_id"])).first()
    tok1.called_at = now_utc() - timedelta(minutes=6)
    db_session.commit()

    staff_client.post(f"/api/tokens/{p1['token_id']}/miss", json={})

    track_missed = client.get(f"/api/tokens/{p1['token_id']}/track").json()
    assert track_missed["position"]["status"] == "MISSED"

    reenter = staff_client.post(f"/api/tokens/{p1['token_id']}/reenter", json={})
    assert reenter.status_code == 200
    assert reenter.json()["token_number"] == p1["token_number"]

    # Timely p2 must be Position 1 ahead of re-entered p1 Position 2
    track2 = client.get(f"/api/tokens/{p2['token_id']}/track").json()
    track1_re = client.get(f"/api/tokens/{p1['token_id']}/track").json()
    assert track2["position"]["queue_position"] == 1
    assert track1_re["position"]["queue_position"] == 2


def test_cp6_3_e2e_alembic_migration_chain_isolated(tmp_path):
    """Verifies complete Alembic migration upgrade & downgrade cleanly on an isolated temporary SQLite database."""
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    temp_db = tmp_path / "alembic_e2e_test.db"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{temp_db}"

    alembic_exe = os.path.join(os.path.dirname(sys.executable), "alembic")
    res_up = subprocess.run(
        [alembic_exe, "upgrade", "head"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_up.returncode == 0, res_up.stderr or res_up.stdout

    res_cur = subprocess.run(
        [alembic_exe, "current"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_cur.returncode == 0
    assert "a94f2b8c1d05" in res_cur.stdout

    res_down = subprocess.run(
        [alembic_exe, "downgrade", "-1"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_down.returncode == 0, res_down.stderr or res_down.stdout
