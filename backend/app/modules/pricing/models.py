import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric, RateNumeric
from app.core.time_utils import utcnow


class PricingLogisticsTariff(Base):
    """Cross-border logistics rate card supporting weight/value tiers and volumetric rules."""

    __tablename__ = "pricing_logistics_tariffs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    code: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    provider_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    transport_type: Mapped[str] = mapped_column(String(32), nullable=False)
    tier_key: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    tier_label: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    delivery_days: Mapped[str] = mapped_column(String(40), nullable=False, default="")

    base_fee_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    per_gram_fee_cny: Mapped[Decimal] = mapped_column(RateNumeric, nullable=False)

    min_weight_kg: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    max_weight_kg: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    min_goods_value_rub: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    max_goods_value_rub: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    min_goods_value_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    max_goods_value_cny: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    max_side_sum_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    max_longest_side_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    max_volume_weight_kg: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    volume_divisor: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("12000"))
    volume_threshold_side_sum_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    weight_rounding_grams: Mapped[int | None] = mapped_column(Integer, nullable=True)

    is_default_provider: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class PricingScenario(Base):
    """Saved unit-economics & pricing simulation scenario linked optionally to a store/SKU."""

    __tablename__ = "pricing_scenarios"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("stores.id"), nullable=True, index=True)
    sku: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    product_name: Mapped[str] = mapped_column(String(255), nullable=False)
    tariff_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("pricing_logistics_tariffs.id", ondelete="SET NULL"),
        nullable=True,
    )
    input_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="forward")
    price_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="RUB")

    selling_price_rub: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    selling_price_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    purchase_cost_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    sticker_fee_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    exchange_rate: Mapped[Decimal] = mapped_column(RateNumeric, nullable=False)

    actual_weight_kg: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    length_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    width_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    height_cm: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    commission_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    return_rate_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    acquiring_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    electronic_service_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    electronic_service_min_rub: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    electronic_service_max_rub: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    contract_conclusion_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    withdrawal_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    ad_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    promo_discount_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("0"))
    include_import_vat: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="1")
    import_vat_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False, default=Decimal("22"))
    target_net_margin_pct: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    computed_logistics_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    computed_net_profit_cny: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    computed_net_margin_pct: Mapped[Decimal] = mapped_column(MoneyNumeric, nullable=False)
    break_even_price_rub: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    risk_level: Mapped[str] = mapped_column(String(16), nullable=False, default="healthy")

    result_snapshot_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
