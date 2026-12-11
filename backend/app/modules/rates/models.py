import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, Enum, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import RateNumeric
from app.core.time_utils import utcnow


class RatePurpose(str, enum.Enum):
    GOODS = "GOODS"
    SERVICES = "SERVICES"
    PAYOUT = "PAYOUT"


class ExchangeRate(Base):
    """Exchange rate stored as: 1 unit of `currency` = `rate_to_rub` RUB."""

    __tablename__ = "exchange_rates"
    __table_args__ = (UniqueConstraint("rate_date", "currency", "purpose", name="uq_rate_date_curr_purpose"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    rate_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="CNY", index=True)
    purpose: Mapped[RatePurpose] = mapped_column(Enum(RatePurpose), nullable=False, default=RatePurpose.GOODS)
    rate_to_rub: Mapped[Decimal] = mapped_column(RateNumeric, nullable=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
