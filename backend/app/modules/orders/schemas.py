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
    is_returned_after_delivery: bool = False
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
    gross_sales_rub: str = "0.00"
    platform_fees_cny: str
    platform_fees_rub: str = "0.00"
    purchase_cost_cny: str
    net_profit_cny: str
    store_level_fees_cny: str = "0.00"
    store_level_fees_rub: str = "0.00"
    advertising_fees_cny: str = "0.00"
    store_service_fees_cny: str = "0.00"
    net_profit_after_store_fees_cny: str = "0.00"


class OrderProfitListResponse(BaseModel):
    items: list[OrderProfitRowResponse]
    summary: OrderProfitSummary
    total: int
    page: int
    page_size: int


class StoreFeeBreakdownItem(BaseModel):
    category: str
    operation_type: str
    operation_name: str
    label_zh: str
    transaction_count: int
    amount_rub: str
    amount_cny: str
    share_pct: str


class StoreFeeDailyItem(BaseModel):
    accrual_date: date
    transaction_count: int
    advertising_cny: str
    store_service_cny: str
    total_cny: str
    total_rub: str


class StoreFeeBreakdownResponse(BaseModel):
    total_count: int
    total_cny: str
    total_rub: str
    advertising_fees_cny: str
    store_service_fees_cny: str
    other_store_fees_cny: str
    items: list[StoreFeeBreakdownItem]
    daily: list[StoreFeeDailyItem]


class FinanceTreeNode(BaseModel):
    key: str
    label: str
    subtitle: str | None = None
    transaction_count: int = 0
    amount_rub: str = "0.00"
    amount_cny: str = "0.00"
    share_pct: str | None = None
    is_store_level: bool = False
    children: list["FinanceTreeNode"] = []


class FinanceAccrualTreeResponse(BaseModel):
    total_count: int
    net_sales_rub: str
    net_sales_cny: str
    net_accrual_rub: str
    net_accrual_cny: str
    nodes: list[FinanceTreeNode]
    daily: list[StoreFeeDailyItem]


class RecomputeStatusResponse(BaseModel):
    job_id: str
    status: str
    phase: str
    total: int
    processed: int
    progress_pct: int
    error: str | None = None
