"""Time helpers. The whole app stores naive UTC datetimes; Oslo time is used for schedule rules."""

from __future__ import annotations

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from storagemon.config import get_settings


def app_tz() -> ZoneInfo:
    return ZoneInfo(get_settings().app_tz)


def now_utc() -> datetime:
    """Current time as naive UTC (the storage convention)."""
    return datetime.now(UTC).replace(tzinfo=None)


def ensure_utc_naive(dt: datetime) -> datetime:
    """Aware datetimes are converted to UTC and stripped; naive ones are assumed to be UTC already."""
    if dt.tzinfo is None:
        return dt
    return dt.astimezone(UTC).replace(tzinfo=None)


def to_oslo(dt: datetime) -> datetime:
    """Naive-UTC (or aware) datetime -> aware datetime in APP_TZ (Europe/Oslo)."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(app_tz())


def in_peak_window(now: datetime | None = None) -> bool:
    """Month-boundary peak: Oslo day-of-month >= 28 or <= 3."""
    local = to_oslo(now if now is not None else now_utc())
    return local.day >= 28 or local.day <= 3


def in_quiet_hours(start_hour: int | None, end_hour: int | None, now: datetime | None = None) -> bool:
    """True if the Oslo hour is in [start_hour, end_hour); wraps midnight when start > end (23-06).

    ``None`` for either bound, or start == end, means no quiet hours.
    """
    if start_hour is None or end_hour is None or start_hour == end_hour:
        return False
    hour = to_oslo(now if now is not None else now_utc()).hour
    if start_hour < end_hour:
        return start_hour <= hour < end_hour
    return hour >= start_hour or hour < end_hour


def quiet_hours_length(start_hour: int | None, end_hour: int | None) -> int:
    """Number of quiet hours per day (0 when disabled)."""
    if start_hour is None or end_hour is None or start_hour == end_hour:
        return 0
    return (end_hour - start_hour) % 24
