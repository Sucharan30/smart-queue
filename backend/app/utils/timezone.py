from __future__ import annotations
from datetime import datetime, date, timezone
from typing import Optional, Annotated
from pydantic import AfterValidator
import zoneinfo

DEFAULT_TIMEZONE = "Asia/Kolkata"


def get_clinic_date(tz_name: Optional[str] = None) -> date:
    """
    Derives the local calendar operating date for a clinic based on its timezone.
    Always uses UTC timestamps under the hood and derives local date cleanly.
    """
    tz_str = tz_name or DEFAULT_TIMEZONE
    try:
        tz = zoneinfo.ZoneInfo(tz_str)
    except Exception:
        tz = zoneinfo.ZoneInfo("UTC")
    return datetime.now(tz).date()


def now_utc() -> datetime:
    """Returns current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    """Ensures datetime is timezone-aware UTC (normalizes naive SQLite datetimes)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


UTCDatetime = Annotated[datetime, AfterValidator(ensure_utc)]
OptionalUTCDatetime = Annotated[Optional[datetime], AfterValidator(ensure_utc)]
