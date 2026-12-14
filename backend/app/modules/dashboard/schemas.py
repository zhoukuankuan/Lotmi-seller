from pydantic import BaseModel


class ExceptionTodoItem(BaseModel):
    key: str
    title: str
    count: int
    severity: str  # amber | rose | neutral
    action_label: str
    target_path: str


class MonthlyTrendPoint(BaseModel):
    month: str
    order_sales_cny: str
    order_profit_cny: str
    operating_expense_cny: str


class DashboardOverviewResponse(BaseModel):
    period_month: str
    store_id: str | None
    order_sales_cny: str
    order_profit_cny: str
    order_count: int
    order_coverage_pct: str
    settlement_profit_cny: str | None
    settlement_coverage_pct: str
    operating_expense_cny: str
    comprehensive_net_profit_cny: str | None
    exceptions: list[ExceptionTodoItem]
    trend: list[MonthlyTrendPoint]


class SkuEconomicsRow(BaseModel):
    store_id: str
    store_name: str
    sku: str
    product_name: str
    order_count: int
    units_sold: int
    fulfilled_count: int
    returned_count: int
    return_rate_pct: str
    sales_cny: str
    fees_cny: str
    cost_cny: str
    net_profit_cny: str | None
    avg_profit_per_unit_cny: str | None
    margin_pct: str | None
    missing_order_count: int
    is_loss: bool
    is_high_return: bool


class SkuEconomicsResponse(BaseModel):
    items: list[SkuEconomicsRow]
    total_skus: int
    loss_sku_count: int
    high_return_sku_count: int
