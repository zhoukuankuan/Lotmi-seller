import csv
import io
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from decimal import Decimal

import httpx
from openpyxl import load_workbook
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.decimal_utils import q_rate, to_decimal
from app.core.exceptions import AppError

from .models import ExchangeRate, RatePurpose

CBR_DYNAMIC_URL = "https://www.cbr.ru/scripts/XML_dynamic.asp"
CBR_CURRENCY_CODES: dict[str, str] = {
    "CNY": "R01375",
    "USD": "R01235",
    "EUR": "R01239",
    "KZT": "R01335",
}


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


def parse_cbr_dynamic_xml(xml_bytes: bytes) -> list[tuple[date, Decimal]]:
    """Parse CBR XML_dynamic.asp payload into sorted (date, rate_to_rub_per_1_unit) pairs."""
    root = ET.fromstring(xml_bytes)
    by_date: dict[date, Decimal] = {}
    for rec in root.findall("Record"):
        raw_date = (rec.attrib.get("Date") or "").strip()
        if not raw_date:
            continue
        try:
            dt = datetime.strptime(raw_date, "%d.%m.%Y").date()
        except ValueError:
            continue

        nominal_text = (rec.findtext("Nominal") or "1").strip().replace(",", ".")
        value_text = (rec.findtext("Value") or "").strip().replace(",", ".")
        nominal = to_decimal(nominal_text)
        value = to_decimal(value_text)
        if nominal is None or nominal <= 0 or value is None or value <= 0:
            continue
        unit_rate = q_rate(value / nominal)
        if unit_rate is not None and unit_rate > 0:
            by_date[dt] = unit_rate
    return sorted(by_date.items(), key=lambda x: x[0])


async def fetch_cbr_dynamic_rates(currency: str, date_from: date, date_to: date) -> list[tuple[date, Decimal]]:
    """Fetch official daily exchange rates from the Central Bank of Russia (CBR)."""
    curr = currency.upper()
    val_code = CBR_CURRENCY_CODES.get(curr)
    if not val_code:
        supported = ", ".join(sorted(CBR_CURRENCY_CODES))
        raise AppError(
            f"暂不支持自动同步 {curr}，当前支持：{supported}",
            status_code=422,
            code="UNSUPPORTED_CBR_CURRENCY",
        )
    params = {
        "date_req1": date_from.strftime("%d/%m/%Y"),
        "date_req2": date_to.strftime("%d/%m/%Y"),
        "VAL_NM_RQ": val_code,
    }
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(CBR_DYNAMIC_URL, params=params)
            resp.raise_for_status()
        return parse_cbr_dynamic_xml(resp.content)
    except (httpx.HTTPError, ET.ParseError) as exc:
        raise AppError(
            "无法从俄罗斯央行（CBR）获取汇率，请检查网络或稍后重试",
            status_code=502,
            code="CBR_FETCH_FAILED",
        ) from exc


def resolve_default_cbr_range(db: Session, date_from: date | None, date_to: date | None) -> tuple[date, date]:
    """Resolve sync range, defaulting start to 7 days before the earliest order/accrual."""
    end = date_to or date.today()
    if date_from is not None:
        start = date_from
    else:
        from app.modules.orders.models import FinanceTransaction, Order

        min_order = db.scalar(select(func.min(Order.ordered_date)))
        min_tx = db.scalar(select(func.min(FinanceTransaction.accrual_date)))
        candidates = [d for d in (min_order, min_tx) if d is not None]
        if candidates:
            earliest = min(candidates) - timedelta(days=7)
            start = max(earliest, end - timedelta(days=730))
            if start > end:
                start = end
        else:
            start = end - timedelta(days=90)

    if start > end:
        raise AppError("开始日期不能晚于结束日期", status_code=422, code="INVALID_DATE_RANGE")
    if (end - start).days > 730:
        raise AppError("单次同步 CBR 汇率跨度不能超过 730 天", status_code=422, code="DATE_RANGE_TOO_LARGE")
    return start, end
