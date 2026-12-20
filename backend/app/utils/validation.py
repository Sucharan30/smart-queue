from __future__ import annotations
import unicodedata
from typing import Tuple


ALLOWED_NAME_PUNCTUATION = {" ", ".", "-", "'", ","}
REPEATED_PUNCTUATION = ("..", "--", "''", ",,")


def validate_and_normalize_patient_name(raw_name: str) -> Tuple[bool, str, str]:
    """
    Validates patient full name consistently across backend and registration APIs (N4).
    Rules:
    - Trims edges and collapses consecutive internal whitespace.
    - Must be between 2 and 150 characters.
    - Must start with an alphabetic character (supports English Latin, Hindi/Marathi Devanagari, and Unicode letters).
    - Must contain at least 2 Unicode alphabetic letters (blocks digit-only or symbol-only strings like '123456' or '@@@@').
    - Allows only Unicode letters, combining marks (Indic matras), spaces, dots, hyphens, apostrophes, commas, and trailing non-leading digits when preceded by letters.
    """
    if not isinstance(raw_name, str):
        return False, "", "Patient full name is required."

    cleaned = " ".join(raw_name.strip().split())
    if not cleaned:
        return False, "", "Patient full name is required."
    if len(cleaned) < 2:
        return False, cleaned, "Full name must be at least 2 characters long."
    if len(cleaned) > 150:
        return False, cleaned, "Full name must be under 150 characters."

    first_cat = unicodedata.category(cleaned[0])
    if not first_cat.startswith("L"):
        return (
            False,
            cleaned,
            "Full name must start with a letter and cannot consist of numbers or symbols.",
        )

    for bad_seq in REPEATED_PUNCTUATION:
        if bad_seq in cleaned:
            return (
                False,
                cleaned,
                "Please enter a valid patient name without repeated punctuation.",
            )

    letter_count = 0
    for ch in cleaned:
        cat = unicodedata.category(ch)
        if cat.startswith("L"):
            letter_count += 1
        elif cat.startswith("M") or ch in ALLOWED_NAME_PUNCTUATION or ch.isdigit():
            continue
        else:
            return (
                False,
                cleaned,
                "Full name contains unsupported symbols. Please use letters, spaces, and standard initials.",
            )

    if letter_count < 2:
        return (
            False,
            cleaned,
            "Please enter a valid patient full name with at least 2 letters.",
        )

    return True, cleaned, ""
