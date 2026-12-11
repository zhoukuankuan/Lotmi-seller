import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric, RateNumeric
from app.core.time_utils import utcnow


class FeeType(str, enum.Enum):
    commission = "commission"
    acquiring = "acquiring"
    electronic_service = "electronic_service"
    contract_conclusion = "contract_conclusion"
    logistics = "logistics"
    other = "other"


class FeeCalcMode(str, enum.Enum):
    percent = "percent"  # rate_value is percentage, e.g. 1.5 means 1.5%
    fixed_per_unit = "fixed_per_unit"  # rate_value is fixed amount per unit
    percent_with_clamp = "percent_with_clamp"  # percent clamped by [min_per_unit, max_per_unit] per unit


class FeeRule(Base):
    __tablename__ = "fee_rules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("stores.id"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    fee_type: Mapped[FeeType] = mapped_column(Enum(FeeType), nullable=False, index=True)
    calc_mode: Mapped[FeeCalcMode] = mapped_column(Enum(FeeCalcMode), nullable=False)
    rate_value: Mapped[Decimal] = mapped_column(RateNumeric, nullable=False)
    min_per_unit: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    max_per_unit: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    effective_from: Mapped[date] = mapped_column(Date, nullable=False, default=date(2024, 1, 1))
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
