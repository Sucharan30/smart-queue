"""
Database Models Package
Checkpoints 2, 4 & 5 Relational Schema:
- clinics
- departments
- doctors
- doctor_availability_history
- patients
- queue_counters
- queue_tokens
- queue_events
- notification_logs
- notification_attempts
- operational_settings
- staff_users
- audit_logs
"""

from app.database import Base
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.patient import Patient
from app.models.queue import QueueCounter, QueueToken, QueueEvent, NotificationLog
from app.models.staff import StaffUser, AuditLog
from app.models.operations import DoctorAvailabilityHistory, OperationalSetting, NotificationAttempt

__all__ = [
    "Base",
    "Clinic",
    "Department",
    "Doctor",
    "DoctorAvailabilityHistory",
    "Patient",
    "QueueCounter",
    "QueueToken",
    "QueueEvent",
    "NotificationLog",
    "NotificationAttempt",
    "OperationalSetting",
    "StaffUser",
    "AuditLog",
]
