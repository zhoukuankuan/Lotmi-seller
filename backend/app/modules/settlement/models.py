import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric
from app.core.time_utils import utcnow


class CogsEntryKind(str, enum.Enum):
    sale_recognition = "sale_recognition"
    return_reversal = "return_reversal"
    cost_adjustment = "cost_adjustment"


class CogsStatus(str, enum.Enum):
    locked = "locked"
    pending_cost = "pending_cost"


class SettlementStatement(Base):
    """Half-month/monthly cash-flow statement for identity check: begin + accrued - payout = end."""

    __tablename__ = "settlement_statements"
    __table_args__ = (
        UniqueConstraint("store_id", "period_begin", "period_end", "currency", name="uq_statement_store_period_curr"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    period_begin: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    period_end: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    begin_balance: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    accrued_amount: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    payout_amount: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    end_balance: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    reconciliation_diff: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    source: Mapped[str] = mapped_column(String(64), nullable=False, default="manual")
    raw_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class RealizationReportLine(Base):
    """Independent formal monthly realization report lines (never mixed into finance_transactions)."""

    __tablename__ = "realization_report_lines"
    __table_args__ = (
        UniqueConstraint("store_id", "period_month", "report_number", "posting_number", name="uq_realization_line"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    period_month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)  # YYYY-MM
    report_number: Mapped[str] = mapped_column(String(80), nullable=False)
    posting_number: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="CNY")
    sold_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    returned_qty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    seller_price: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    net_accrual: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)


class PayoutRecord(Base):
    """Actual platform payout records; decoupled from 1:1 statement binding."""

    __tablename__ = "payout_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    payout_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    settlement_month: Mapped[str | None] = mapped_column(String(7), nullable=True, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    amount_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    confirmed_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    statement_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("settlement_statements.id"), nullable=True, index=True
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(120), unique=True, nullable=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class CogsEntry(Base):
    """Independent COGS voucher per (posting_number, sku, entry_kind) to prevent cross-period drift."""

    __tablename__ = "cogs_entries"
    __table_args__ = (
        UniqueConstraint("store_id", "posting_number", "sku", "recognition_month", "entry_kind", name="uq_cogs_voucher"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    posting_number: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    sku: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    recognition_month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)
    entry_kind: Mapped[CogsEntryKind] = mapped_column(Enum(CogsEntryKind), nullable=False)
    quantity_signed: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_cost_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    total_cost_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    status: Mapped[CogsStatus] = mapped_column(Enum(CogsStatus), nullable=False, default=CogsStatus.pending_cost)
    cost_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AccountingPeriodLock(Base):
    """Monthly period lock preventing retroactive modification of closed COGS/settlement snapshots."""

    __tablename__ = "accounting_period_locks"
    __table_args__ = (UniqueConstraint("store_id", "period_month", name="uq_period_lock_store_month"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    period_month: Mapped[str] = mapped_column(String(7), nullable=False, index=True)
    is_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    locked_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    unlocked_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    unlocked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
