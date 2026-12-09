from __future__ import annotations
import re
from typing import Tuple

INDIAN_MOBILE_PATTERN = re.compile(r"^(?:\+91|91|0)?([6-9]\d{9})$")


def validate_and_normalize_indian_phone(raw_phone: str) -> Tuple[bool, str, str]:
    """
    Validates and normalizes an Indian mobile number.
    Accepts:
    - 10-digit mobile starting with 6, 7, 8, or 9 (e.g. 9876543210)
    - Leading 0 + 10-digit mobile starting with 6-9 (e.g. 09876543210)
    - 91 + 10-digit mobile starting with 6-9 (e.g. 919876543210)
    - +91 + 10-digit mobile starting with 6-9 (e.g. +919876543210)
    Strips spaces, dashes, parentheses, and dots.
    Returns: (is_valid, normalized_e164, error_message)
    """
    if not raw_phone or not isinstance(raw_phone, str):
        return False, "", "Mobile number is required."

    cleaned = re.sub(r"[\s\-\(\)\.]", "", raw_phone.strip())
    if not cleaned:
        return False, "", "Mobile number cannot be empty."

    match = INDIAN_MOBILE_PATTERN.fullmatch(cleaned)
    if not match:
        return (
            False,
            "",
            "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9 (optional +91 or 0 prefix).",
        )

    local_ten = match.group(1)
    return True, f"+91{local_ten}", ""


def normalize_phone_number(raw_phone: str) -> str:
    """
    Validates and normalizes Indian mobile numbers to +91XXXXXXXXXX E.164 format.
    Raises ValueError with a user-friendly message on invalid numbers.
    """
    is_valid, normalized, error_msg = validate_and_normalize_indian_phone(raw_phone)
    if not is_valid:
        raise ValueError(error_msg)
    return normalized


def mask_phone_number(phone: str) -> str:
    """
    Masks phone number for privacy in public API responses.
    Example: '+919876543210' -> '+91 ******3210'
    """
    if not phone or len(phone) < 6:
        return "****"
    prefix = phone[:3] if phone.startswith("+") else ""
    last_four = phone[-4:]
    return f"{prefix} ******{last_four}"
