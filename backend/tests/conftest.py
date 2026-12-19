import os
import sys
import uuid
import pytest

# Ensure backend root is on pythonpath
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from fastapi.testclient import TestClient

from app.database import Base, get_db
from app.main import app
from app.models.clinic import Clinic
from app.models.department import Department
from app.models.doctor import Doctor
from app.models.operations import OperationalSetting
from app.models.staff import StaffUser
from app.routes.auth import clear_all_login_rate_limits
from app.utils.security import (
    ROLE_ADMIN,
    ROLE_NURSE,
    ROLE_RECEPTIONIST,
    hash_password,
)
from app.utils.timezone import now_utc

TEST_DB_FILE = os.path.join(os.path.dirname(__file__), "test_isolated.db")
TEST_DATABASE_URL = f"sqlite:///{TEST_DB_FILE}"

test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
)


# Enable foreign keys for SQLite
@event.listens_for(test_engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="session", autouse=True)
def setup_test_schema():
    if os.path.exists(TEST_DB_FILE):
        try:
            os.remove(TEST_DB_FILE)
        except Exception:
            pass
    Base.metadata.create_all(bind=test_engine)
    yield
    Base.metadata.drop_all(bind=test_engine)
    if os.path.exists(TEST_DB_FILE):
        try:
            os.remove(TEST_DB_FILE)
        except Exception:
            pass


@pytest.fixture
def db_session():
    """Provides a transactional database session per test with automatic rollback."""
    clear_all_login_rate_limits()
    connection = test_engine.connect()
    transaction = connection.begin()
    session = TestingSessionLocal(bind=connection)

    yield session

    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture
def client(db_session):
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def sample_facility(db_session):
    """Creates a sample clinic, department, doctor, and default operational settings."""
    now = now_utc()
    clinic = Clinic(
        id=uuid.uuid4(),
        name="Test Metro Health Clinic",
        address="123 Hospital Road",
        timezone="Asia/Kolkata",
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    db_session.add(clinic)
    db_session.flush()

    department = Department(
        id=uuid.uuid4(),
        clinic_id=clinic.id,
        name="General Medicine",
        code="GM",
        is_active=True,
        grace_period_minutes=5,
        created_at=now,
        updated_at=now,
    )
    db_session.add(department)
    db_session.flush()

    doctor = Doctor(
        id=uuid.uuid4(),
        clinic_id=clinic.id,
        department_id=department.id,
        name="Dr. Rajesh Varma",
        is_available=True,
        availability_status="AVAILABLE",
        created_at=now,
        updated_at=now,
    )
    db_session.add(doctor)

    ops = OperationalSetting(
        id=uuid.uuid4(),
        clinic_id=clinic.id,
        department_id=department.id,
        grace_period_minutes=5,
        approaching_threshold=2,
        default_consultation_minutes=10,
        simulate_whatsapp_failure=False,
        created_at=now,
        updated_at=now,
    )
    db_session.add(ops)
    db_session.commit()

    return {
        "clinic": clinic,
        "department": department,
        "doctor": doctor,
    }


@pytest.fixture
def staff_users(db_session, sample_facility):
    """Creates test staff users across RECEPTIONIST, NURSE, and ADMIN roles with real hashed passwords."""
    now = now_utc()
    c = sample_facility["clinic"]
    d = sample_facility["department"]
    users = {}
    specs = [
        ("receptionist", "Priya Desk", ROLE_RECEPTIONIST, "Recep@123!"),
        ("nurse", "Kavita Nurse", ROLE_NURSE, "Nurse@123!"),
        ("admin", "Dr. Admin", ROLE_ADMIN, "Admin@123!"),
    ]
    for username, full_name, role, raw_pw in specs:
        u = StaffUser(
            id=uuid.uuid4(),
            username=username,
            full_name=full_name,
            role=role,
            password_hash=hash_password(raw_pw),
            clinic_id=c.id,
            department_id=d.id,
            is_active=True,
            created_at=now,
            updated_at=now,
        )
        db_session.add(u)
        users[username] = u
    db_session.commit()
    return users


def login_and_get_headers(client, username: str, password: str) -> dict:
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.fixture
def receptionist_headers(client, staff_users):
    return login_and_get_headers(client, "receptionist", "Recep@123!")


@pytest.fixture
def nurse_headers(client, staff_users):
    return login_and_get_headers(client, "nurse", "Nurse@123!")


@pytest.fixture
def admin_headers(client, staff_users):
    return login_and_get_headers(client, "admin", "Admin@123!")


class _AuthenticatedClientProxy:
    """Thin wrapper injecting real JWT Bearer headers for staff-authenticated test flows."""

    def __init__(self, base_client, headers: dict):
        self._client = base_client
        self._headers = headers

    def _merge(self, kwargs: dict) -> dict:
        merged = dict(self._headers)
        if kwargs.get("headers"):
            merged.update(kwargs["headers"])
        kwargs["headers"] = merged
        return kwargs

    def get(self, url, **kwargs):
        return self._client.get(url, **self._merge(kwargs))

    def post(self, url, **kwargs):
        return self._client.post(url, **self._merge(kwargs))

    def patch(self, url, **kwargs):
        return self._client.patch(url, **self._merge(kwargs))

    def put(self, url, **kwargs):
        return self._client.put(url, **self._merge(kwargs))

    def delete(self, url, **kwargs):
        return self._client.delete(url, **self._merge(kwargs))


@pytest.fixture
def staff_client(client, nurse_headers):
    return _AuthenticatedClientProxy(client, nurse_headers)


@pytest.fixture
def admin_client(client, admin_headers):
    return _AuthenticatedClientProxy(client, admin_headers)


@pytest.fixture
def receptionist_client(client, receptionist_headers):
    return _AuthenticatedClientProxy(client, receptionist_headers)
