from calendar import monthrange
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .config import get_settings


def utcnow() -> datetime:
    return datetime.now(UTC)


def as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def get_business_tz(tz_name: str | None = None) -> ZoneInfo:
    return ZoneInfo(tz_name or get_settings().default_timezone)


def business_today(tz_name: str | None = None) -> date:
    return utcnow().astimezone(get_business_tz(tz_name)).date()


def business_date(dt: datetime | None, tz_name: str | None = None) -> date | None:
    if dt is None:
        return None
    return as_utc(dt).astimezone(get_business_tz(tz_name)).date()


def date_range_to_utc_bounds(
    date_from: date,
    date_to: date,
    tz_name: str | None = None,
) -> tuple[datetime, datetime]:
    """Convert inclusive business date range [date_from, date_to] to UTC half-open [start, end)."""
    tz = get_business_tz(tz_name)
    start_local = datetime.combine(date_from, time.min, tzinfo=tz)
    end_local = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=tz)
    return start_local.astimezone(UTC), end_local.astimezone(UTC)


def month_to_date_range(month_str: str) -> tuple[date, date]:
    year_s, month_s = month_str.split("-", 1)
    year, month = int(year_s), int(month_s)
    last_day = monthrange(year, month)[1]
    return date(year, month, 1), date(year, month, last_day)
