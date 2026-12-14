import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric
from app.core.time_utils import utcnow


class LedgerDirection(str, enum.Enum):
    inflow = "inflow"
    outflow = "outflow"


class LedgerEntryType(str, enum.Enum):
    operating_expense = "operating_expense"  # Included in comprehensive net profit
    purchase_payment = "purchase_payment"  # Excluded from comprehensive net profit (avoid double-counting SKU COGS)
    reserve_transfer = "reserve_transfer"  # Reserve capital transfer (excluded from P&L)
    other_income = "other_income"


class CashLedgerEntry(Base):
    __tablename__ = "cash_ledger_entries"
    __table_args__ = (Index("ix_ledger_store_date_type", "store_id", "business_date", "entry_type"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("stores.id"), nullable=True, index=True)
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    direction: Mapped[LedgerDirection] = mapped_column(Enum(LedgerDirection), nullable=False)
    entry_type: Mapped[LedgerEntryType] = mapped_column(Enum(LedgerEntryType), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    amount_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)  # Always positive magnitude
    order_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    purchase_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    vendor_platform: Mapped[str | None] = mapped_column(String(80), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)

    is_reversed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reversed_entry_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("cash_ledger_entries.id"), nullable=True
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
