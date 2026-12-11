from datetime import date, datetime

from pydantic import BaseModel

from .models import CompletenessStatus, FulfillmentType, LifecycleStage


class OrderItemResponse(BaseModel):
    sku: str
    offer_id: str | None
    product_name: str
    quantity: int
    unit_price_original: str
    line_total_original: str


class ProfitBreakdownLine(BaseModel):
    category: str
    label: str
    amount_original: str | None
    currency: str
    source: str  # actual | rule_estimate | missing
    formula: str


class OrderProfitRowResponse(BaseModel):
    id: str
    store_id: str
    store_name: str
    posting_number: str
    fulfillment_type: FulfillmentType
    platform_status: str
    market_country: str
    original_currency: str
    ordered_date: date | None
    shipped_date: date | None
    delivered_date: date | None
    delivery_evidence_source: str | None
    lifecycle_stage: LifecycleStage
    completeness_status: CompletenessStatus
    gross_sales_original: str
    gross_sales_cny: str | None
    platform_fees_original: str | None
    platform_fees_cny: str | None
    purchase_cost_cny: str | None
    net_profit_cny: str | None
    profit_margin_pct: str | None
    missing_reasons: list[str]
    items: list[OrderItemResponse]


class OrderProfitDetailResponse(OrderProfitRowResponse):
    goods_rate_to_rub: str | None
    services_rate_to_rub: str | None
    breakdown: list[ProfitBreakdownLine]
    computed_at: datetime | None


class OrderProfitSummary(BaseModel):
    order_count: int
    complete_count: int
    estimated_count: int
    incomplete_count: int
    gross_sales_cny: str
    platform_fees_cny: str
    purchase_cost_cny: str
    net_profit_cny: str


class OrderProfitListResponse(BaseModel):
    items: list[OrderProfitRowResponse]
    summary: OrderProfitSummary
    total: int
    page: int
    page_size: int
