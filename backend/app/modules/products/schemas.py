from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class ProductActionItem(BaseModel):
    action_id: int
    title: str
    action_price: str | None = None
    discount_pct: str | None = None
    is_below_floor: bool = False


class StoreProductItem(BaseModel):
    id: str
    store_id: str
    store_name: str
    product_id: int
    sku: str | None
    offer_id: str
    name: str
    primary_image: str | None
    currency_code: str
    price: str | None
    old_price: str | None
    min_price: str | None
    marketing_seller_price: str | None
    price_index_color: str
    price_index_value: str | None
    price_index_ref_price: str | None = None
    price_index_ref_currency: str | None = None
    price_index_ref_rub: str | None = None
    price_index_diff_pct: str | None = None
    auto_action_enabled: bool
    commission_pct: str | None
    volume_weight_kg: str | None
    stock_present: int
    stock_reserved: int
    status: str
    visible: bool
    is_archived: bool
    in_actions_count: int
    actions: list[ProductActionItem]
    synced_at: datetime

    # Enriched live unit economics (null when cost or exchange rate is missing)
    unit_cost_cny: str | None
    effective_price: str | None
    break_even_price: str | None
    estimated_net_profit_cny: str | None
    estimated_margin_pct: str | None
    weight_is_estimated: bool
    include_import_vat: bool
    effective_import_vat_pct: str
    import_vat_pct_override: str | None
    missing_cost: bool
    missing_rate: bool
    is_loss: bool
    is_promo_risk: bool


class StoreProductsListResponse(BaseModel):
    items: list[StoreProductItem]
    total: int
    page: int
    page_size: int
    loss_count: int
    missing_cost_count: int
    promo_risk_count: int
    include_import_vat_default: bool
    effective_include_import_vat: bool


class ProductSyncRequest(BaseModel):
    store_id: str


class ProductSyncResponse(BaseModel):
    store_id: str
    synced_count: int
    actions_checked: int
    synced_at: datetime


class ProductVatUpdateRequest(BaseModel):
    import_vat_pct_override: Decimal | None = Field(default=None, ge=0, le=Decimal("50"))
