from __future__ import annotations
import os
import sys
import uuid
from typing import Optional

# Ensure backend root is on path when run directly
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy.orm import Session
from app.config import settings
from app.database import SessionLocal
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.operations import OperationalSetting
from app.models.staff import StaffUser
from app.utils.security import hash_password, ROLE_RECEPTIONIST, ROLE_NURSE, ROLE_ADMIN
from app.utils.timezone import now_utc


DEV_DEFAULT_STAFF_PROFILES = [
    ("receptionist", "Priya Deshmukh (Reception)", ROLE_RECEPTIONIST, "Recep@123!"),
    ("nurse", "Kavita Kulkarni (Head Nurse)", ROLE_NURSE, "Nurse@123!"),
    ("admin", "Dr. Rajesh Verma (Hospital Admin)", ROLE_ADMIN, "Admin@123!"),
]


def seed_database(db: Optional[Session] = None, include_dev_staff: Optional[bool] = None) -> dict:
    close_after = False
    if db is None:
        db = SessionLocal()
        close_after = True

    if include_dev_staff is None:
        include_dev_staff = not settings.is_production

    try:
        now = now_utc()

        # 1. Seed or retrieve sample Clinic
        clinic_name = "City Public Health Clinic"
        clinic = db.query(Clinic).filter(Clinic.name == clinic_name).first()
        if not clinic:
            clinic = Clinic(
                id=uuid.uuid4(),
                name=clinic_name,
                address="Station Road, Ward 4, Mumbai, Maharashtra 400001",
                timezone="Asia/Kolkata",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            db.add(clinic)
            db.flush()
            print(f"[SEED] Created Clinic: '{clinic.name}' ({clinic.id})")
        else:
            print(f"[SEED] Clinic already exists: '{clinic.name}' ({clinic.id})")

        # 2. Seed or retrieve General Medicine Department for this clinic
        dept_code = "GM"
        dept_name = "General Medicine"
        department = (
            db.query(Department)
            .filter(Department.clinic_id == clinic.id, Department.code == dept_code)
            .first()
        )
        if not department:
            department = Department(
                id=uuid.uuid4(),
                clinic_id=clinic.id,
                name=dept_name,
                code=dept_code,
                is_active=True,
                grace_period_minutes=settings.DEFAULT_GRACE_PERIOD_MINUTES,
                created_at=now,
                updated_at=now,
            )
            db.add(department)
            db.flush()
            print(f"[SEED] Created Department: '{department.name}' ({department.code})")
        else:
            print(f"[SEED] Department already exists: '{department.name}' ({department.code})")

        # 3. Seed or retrieve sample Doctor for this department
        doctor_name = "Dr. Ananya Sharma"
        doctor = (
            db.query(Doctor)
            .filter(
                Doctor.clinic_id == clinic.id,
                Doctor.department_id == department.id,
                Doctor.name == doctor_name,
            )
            .first()
        )
        if not doctor:
            doctor = Doctor(
                id=uuid.uuid4(),
                clinic_id=clinic.id,
                department_id=department.id,
                name=doctor_name,
                is_available=True,
                availability_status="AVAILABLE",
                created_at=now,
                updated_at=now,
            )
            db.add(doctor)
            db.flush()
            print(f"[SEED] Created Doctor: '{doctor.name}' ({doctor.id})")
        else:
            print(f"[SEED] Doctor already exists: '{doctor.name}' ({doctor.id})")

        # 4. Seed or retrieve OperationalSetting for clinic + department
        op_setting = (
            db.query(OperationalSetting)
            .filter(
                OperationalSetting.clinic_id == clinic.id,
                OperationalSetting.department_id == department.id,
            )
            .first()
        )
        if not op_setting:
            op_setting = OperationalSetting(
                id=uuid.uuid4(),
                clinic_id=clinic.id,
                department_id=department.id,
                grace_period_minutes=settings.DEFAULT_GRACE_PERIOD_MINUTES,
                approaching_threshold=settings.APPROACHING_THRESHOLD_POSITIONS,
                default_consultation_minutes=settings.DEFAULT_CONSULTATION_MINUTES,
                simulate_whatsapp_failure=False,
                created_at=now,
                updated_at=now,
            )
            db.add(op_setting)
            db.flush()

        # 5. Seed development-only staff accounts (strictly excluded in production unless explicit)
        seeded_staff = []
        if include_dev_staff:
            for username, full_name, role, raw_password in DEV_DEFAULT_STAFF_PROFILES:
                existing_user = (
                    db.query(StaffUser).filter(StaffUser.username == username).first()
                )
                if not existing_user:
                    user = StaffUser(
                        id=uuid.uuid4(),
                        username=username,
                        full_name=full_name,
                        role=role,
                        password_hash=hash_password(raw_password),
                        clinic_id=clinic.id,
                        department_id=department.id,
                        is_active=True,
                        created_at=now,
                        updated_at=now,
                    )
                    db.add(user)
                    seeded_staff.append(username)

        db.commit()
        return {
            "clinic_id": str(clinic.id),
            "clinic_name": clinic.name,
            "department_id": str(department.id),
            "department_code": department.code,
            "department_name": department.name,
            "doctor_id": str(doctor.id),
            "doctor_name": doctor.name,
            "dev_staff_created": seeded_staff,
        }
    except Exception as e:
        db.rollback()
        print(f"[SEED ERROR] Seeding failed: {e}")
        raise
    finally:
        if close_after:
            db.close()


if __name__ == "__main__":
    result = seed_database()
    print("[SUCCESS] Seeding complete:")
    print(result)
