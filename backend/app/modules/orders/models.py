import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric, RateNumeric
from app.core.time_utils import utcnow


class FulfillmentType(str, enum.Enum):
    FBO = "FBO"
    FBS = "FBS"
    rFBS = "rFBS"
    FBP = "FBP"


class LifecycleStage(str, enum.Enum):
    pending_shipment = "pending_shipment"
    in_transit = "in_transit"
    fulfilled = "fulfilled"
    cancelled_or_returned = "cancelled_or_returned"


class CompletenessStatus(str, enum.Enum):
    complete_actual = "complete_actual"
    estimated = "estimated"
    incomplete = "incomplete"


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("store_id", "posting_number", name="uq_order_store_posting"),
        Index("ix_orders_store_ordered_date", "store_id", "ordered_date"),
        Index("ix_orders_store_shipped_date", "store_id", "shipped_date"),
        Index("ix_orders_store_delivered_date", "store_id", "delivered_date"),
        Index("ix_orders_store_order_number", "store_id", "order_number"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    posting_number: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    order_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    fulfillment_type: Mapped[FulfillmentType] = mapped_column(
        Enum(FulfillmentType), nullable=False, default=FulfillmentType.FBS
    )
    platform_status: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    market_country: Mapped[str] = mapped_column(String(8), nullable=False, default="RU", index=True)
    original_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    contract_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="CNY")

    ordered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    shipped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    delivery_evidence_source: Mapped[str | None] = mapped_column(String(64), nullable=True)

    ordered_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    shipped_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    delivered_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)

    gross_sales_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    raw_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan", lazy="selectin"
    )
    profit_snapshot: Mapped["OrderProfitSnapshot | None"] = relationship(
        back_populates="order", cascade="all, delete-orphan", uselist=False, lazy="selectin"
    )


class OrderItem(Base):
    __tablename__ = "order_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    order_id: Mapped[str] = mapped_column(String(36), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    sku: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    offer_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    product_name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    unit_price_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    line_total_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    commission_percent: Mapped[Decimal | None] = mapped_column(RateNumeric, nullable=True)
    commission_amount_original: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    order: Mapped[Order] = relationship(back_populates="items")


class FinanceTransaction(Base):
    __tablename__ = "finance_transactions"
    __table_args__ = (
        UniqueConstraint("store_id", "external_id", name="uq_ft_store_external"),
        Index("ix_ft_store_accrual_date", "store_id", "accrual_date"),
        Index("ix_ft_store_posting", "store_id", "posting_number"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    external_id: Mapped[str] = mapped_column(String(120), nullable=False)
    posting_number: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    accrual_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    operation_type: Mapped[str] = mapped_column(String(120), nullable=False)
    operation_name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    category: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    # Categories: sale, commission, acquiring, electronic_service, contract_conclusion, logistics, advertising, store_service, return_or_cancel, other
    is_store_level: Mapped[bool] = mapped_column(default=False, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")
    amount_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    item_sku: Mapped[str | None] = mapped_column(String(120), nullable=True)
    item_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    raw_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)


class OrderProfitSnapshot(Base):
    __tablename__ = "order_profit_snapshots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    order_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("orders.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    lifecycle_stage: Mapped[LifecycleStage] = mapped_column(Enum(LifecycleStage), nullable=False, index=True)
    is_returned_after_delivery: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0", index=True
    )
    completeness_status: Mapped[CompletenessStatus] = mapped_column(
        Enum(CompletenessStatus), nullable=False, index=True
    )

    gross_sales_original: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    gross_sales_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    platform_fees_original: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    platform_fees_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    purchase_cost_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    net_profit_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    profit_margin_pct: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    goods_rate_to_rub: Mapped[Decimal | None] = mapped_column(RateNumeric, nullable=True)
    services_rate_to_rub: Mapped[Decimal | None] = mapped_column(RateNumeric, nullable=True)
    missing_reasons_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    breakdown_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    order: Mapped[Order] = relationship(back_populates="profit_snapshot")
