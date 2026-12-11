import csv
import io
from datetime import date, datetime
from decimal import Decimal

from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.decimal_utils import q_rate, to_decimal

from .models import ExchangeRate, RatePurpose


def find_effective_rate(
    db: Session,
    currency: str,
    purpose: RatePurpose,
    target_date: date | None,
) -> tuple[Decimal | None, date | None, str | None]:
    """Return latest rate_to_rub on or before target_date. Never returns 0 when missing."""
    if target_date is None:
        return None, None, None
    curr = currency.upper()
    if curr == "RUB":
        return Decimal("1"), target_date, "identity"

    row = db.scalar(
        select(ExchangeRate)
        .where(
            ExchangeRate.currency == curr,
            ExchangeRate.purpose == purpose,
            ExchangeRate.rate_date <= target_date,
        )
        .order_by(ExchangeRate.rate_date.desc())
        .limit(1)
    )
    if not row:
        return None, None, None
    return Decimal(row.rate_to_rub), row.rate_date, row.source


def upsert_rate(
    db: Session,
    rate_date: date,
    currency: str,
    purpose: RatePurpose,
    rate_to_rub: Decimal,
    source: str = "manual",
) -> tuple[ExchangeRate, bool]:
    curr = currency.upper()
    quantized = q_rate(rate_to_rub)
    assert quantized is not None
    existing = db.scalar(
        select(ExchangeRate).where(
            ExchangeRate.rate_date == rate_date,
            ExchangeRate.currency == curr,
            ExchangeRate.purpose == purpose,
        )
    )
    if existing:
        existing.rate_to_rub = quantized
        existing.source = source
        return existing, False
    row = ExchangeRate(
        rate_date=rate_date,
        currency=curr,
        purpose=purpose,
        rate_to_rub=quantized,
        source=source,
    )
    db.add(row)
    return row, True


def _parse_date(val: object) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d.%m.%Y", "%Y.%m.%d"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None


def parse_rate_file(filename: str, content: bytes) -> list[tuple[date, Decimal]]:
    """Parse CSV/XLSX/XLSM files with columns like (date, rate) into (date, Decimal) pairs."""
    lower = filename.lower()
    raw_rows: list[list[object]] = []
    if lower.endswith((".xlsx", ".xlsm")):
        wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        ws = wb.active
        if ws is not None:
            for row in ws.iter_rows(values_only=True):
                raw_rows.append(list(row))
    else:
        text = content.decode("utf-8-sig", errors="replace")
        delim = ";" if text.count(";") > text.count(",") else ","
        for row in csv.reader(io.StringIO(text), delimiter=delim):
            raw_rows.append(list(row))

    parsed: list[tuple[date, Decimal]] = []
    for cols in raw_rows:
        if len(cols) < 2:
            continue
        dt = _parse_date(cols[0])
        if dt is None:
            continue
        rate_val = None
        for c in cols[1:]:
            if c is None or str(c).strip() == "":
                continue
            cand = to_decimal(str(c).replace(",", "."))
            if cand is not None and cand > 0:
                rate_val = cand
                break
        if rate_val is not None:
            parsed.append((dt, rate_val))
    return parsed
