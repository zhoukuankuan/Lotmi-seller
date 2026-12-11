from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class SkuCostCreateRequest(BaseModel):
    store_id: str
    sku: str = Field(min_length=1, max_length=120)
    offer_id: str | None = Field(default=None, max_length=120)
    product_name: str | None = Field(default=None, max_length=255)
    effective_from: date | None = None  # If omitted on first entry, defaults to earliest ship/order date
    unit_cost_cny: Decimal = Field(gt=0)
    note: str | None = None


class SkuCostUpdateRequest(BaseModel):
    effective_from: date | None = None
    unit_cost_cny: Decimal | None = Field(default=None, gt=0)
    note: str | None = None
    is_active: bool | None = None


class SkuCostVersionResponse(BaseModel):
    id: str
    store_id: str
    sku: str
    offer_id: str | None
    product_name: str | None
    effective_from: date
    unit_cost_cny: str
    note: str | None
    is_active: bool
    updated_at: datetime


class SkuCostSaveReceipt(BaseModel):
    version: SkuCostVersionResponse
    recalculated_orders: int


class SkuCatalogItemResponse(BaseModel):
    store_id: str
    store_name: str
    sku: str
    offer_id: str | None
    product_name: str | None
    latest_unit_cost_cny: str | None
    latest_effective_from: date | None
    version_count: int
    order_count: int
    earliest_ship_date: date | None
    has_missing_cost: bool
