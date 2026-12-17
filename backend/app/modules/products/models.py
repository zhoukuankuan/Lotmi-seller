import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.decimal_utils import MoneyNumeric, RateNumeric
from app.core.time_utils import utcnow


class StoreProduct(Base):
    """Master catalog of active/listed products synced from Ozon Seller API per store."""

    __tablename__ = "store_products"
    __table_args__ = (UniqueConstraint("store_id", "product_id", name="uq_store_product_pid"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    sku: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    offer_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    primary_image: Mapped[str | None] = mapped_column(Text, nullable=True)

    currency_code: Mapped[str] = mapped_column(String(8), nullable=False, default="CNY")
    price: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    old_price: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    min_price: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    marketing_seller_price: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    price_index_color: Mapped[str] = mapped_column(String(32), nullable=False, default="WITHOUT_INDEX")
    price_index_value: Mapped[Decimal | None] = mapped_column(RateNumeric, nullable=True)
    auto_action_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    commission_pct: Mapped[Decimal | None] = mapped_column(RateNumeric, nullable=True)
    acquiring_amt: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    volume_weight_kg: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)
    import_vat_pct_override: Mapped[Decimal | None] = mapped_column(MoneyNumeric, nullable=True)

    stock_present: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    stock_reserved: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="selling", index=True)
    visible: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    in_actions_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    actions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    raw_payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
