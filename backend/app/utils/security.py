from __future__ import annotations
import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
import uuid
from typing import Any, Dict, Optional

from app.config import settings


ROLE_RECEPTIONIST = "RECEPTIONIST"
ROLE_NURSE = "NURSE"
ROLE_ADMIN = "ADMIN"

ALL_STAFF_ROLES = (ROLE_RECEPTIONIST, ROLE_NURSE, ROLE_ADMIN)
CLINICAL_ROLES = (ROLE_NURSE, ROLE_ADMIN)
PRIORITY_MANAGEMENT_ROLES = (ROLE_NURSE, ROLE_ADMIN)
ADMIN_ONLY_ROLES = (ROLE_ADMIN,)

_PBKDF2_ITERATIONS = 200_000
_revoked_jti_lock = threading.Lock()
_revoked_jtis: Dict[str, int] = {}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def hash_password(password: str) -> str:
    """Hash a password using salted PBKDF2-HMAC-SHA256."""
    if not password or len(password) < 6:
        raise ValueError("Password must be at least 6 characters long.")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against salted PBKDF2-HMAC-SHA256 hash using constant-time compare."""
    try:
        scheme, iter_str, salt_hex, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(expected_hex)
    except Exception:
        return False

    candidate = hashlib.pbkdf2_hmac(
        "sha256", (password or "").encode("utf-8"), salt, iterations
    )
    return hmac.compare_digest(candidate, expected)


def create_access_token(
    *,
    user_id: uuid.UUID,
    username: str,
    role: str,
    clinic_id: Optional[uuid.UUID] = None,
    department_id: Optional[uuid.UUID] = None,
    expires_minutes: Optional[int] = None,
) -> str:
    """Issue signed RFC 7519 HS256 JWT access token."""
    now_ts = int(time.time())
    ttl_mins = expires_minutes if expires_minutes is not None else settings.JWT_EXPIRE_MINUTES
    exp_ts = now_ts + (ttl_mins * 60)

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": str(user_id),
        "username": username,
        "role": role,
        "clinic_id": str(clinic_id) if clinic_id else None,
        "department_id": str(department_id) if department_id else None,
        "iat": now_ts,
        "exp": exp_ts,
        "jti": str(uuid.uuid4()),
    }

    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    signature = hmac.new(
        settings.get_jwt_secret().encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    sig_b64 = _b64url_encode(signature)
    return f"{header_b64}.{payload_b64}.{sig_b64}"


class TokenValidationError(Exception):
    """Raised when JWT authentication token is missing, malformed, revoked, or expired."""


def revoke_token_jti(jti: Optional[str], exp_ts: Optional[int] = None) -> None:
    if not jti:
        return
    with _revoked_jti_lock:
        now_ts = int(time.time())
        expired_keys = [k for k, exp in _revoked_jtis.items() if exp < now_ts]
        for k in expired_keys:
            del _revoked_jtis[k]
        _revoked_jtis[jti] = exp_ts or (now_ts + 86400)


def is_token_revoked(jti: Optional[str]) -> bool:
    if not jti:
        return False
    with _revoked_jti_lock:
        return jti in _revoked_jtis


def decode_access_token(token: str) -> Dict[str, Any]:
    """Verify signature, algorithm, revocation, and expiration of HS256 JWT."""
    if not token or not isinstance(token, str):
        raise TokenValidationError("Authentication token is required.")
    parts = token.strip().split(".")
    if len(parts) != 3:
        raise TokenValidationError("Malformed authentication token.")

    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        provided_sig = _b64url_decode(sig_b64)
    except Exception as exc:
        raise TokenValidationError("Invalid token encoding.") from exc

    if header.get("alg") != "HS256":
        raise TokenValidationError("Unsupported token algorithm.")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        settings.get_jwt_secret().encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        raise TokenValidationError("Invalid token signature.")

    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or int(time.time()) >= int(exp):
        raise TokenValidationError("Authentication session has expired. Please sign in again.")

    if is_token_revoked(payload.get("jti")):
        raise TokenValidationError("Session has been logged out. Please sign in again.")

    return payload
