from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from sqlalchemy import Numeric

MONEY_QUANT = Decimal("0.01")
MONEY_DB_QUANT = Decimal("0.0001")
RATE_DB_QUANT = Decimal("0.00000001")

MoneyNumeric = Numeric(18, 4)
RateNumeric = Numeric(18, 8)


def to_decimal(value: object) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None


def q_money(value: Decimal | None, places: Decimal = MONEY_QUANT) -> Decimal | None:
    if value is None:
        return None
    return value.quantize(places, rounding=ROUND_HALF_UP)


def q_rate(value: Decimal | None) -> Decimal | None:
    if value is None:
        return None
    return value.quantize(RATE_DB_QUANT, rounding=ROUND_HALF_UP)


def dec_str(value: Decimal | None, places: Decimal = MONEY_QUANT) -> str | None:
    if value is None:
        return None
    return str(q_money(value, places))
