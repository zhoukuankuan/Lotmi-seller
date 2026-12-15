from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .models import CogsEntryKind, CogsStatus


class StatementCreateRequest(BaseModel):
    store_id: str
    period_begin: date
    period_end: date
    currency: str = Field(default="RUB", min_length=3, max_length=3)
    begin_balance: Decimal = Decimal("0")
    accrued_amount: Decimal = Decimal("0")
    payout_amount: Decimal = Decimal("0")
    end_balance: Decimal = Decimal("0")


class StatementResponse(BaseModel):
    id: str
    store_id: str
    store_name: str
    period_begin: date
    period_end: date
    currency: str
    begin_balance: str
    accrued_amount: str
    payout_amount: str
    end_balance: str
    reconciliation_diff: str
    is_balanced: bool
    source: str


class PayoutCreateRequest(BaseModel):
    store_id: str
    payout_date: date
    settlement_month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    currency: str = Field(default="RUB", min_length=3, max_length=3)
    amount_original: Decimal = Field(gt=0)
    confirmed_cny: Decimal | None = Field(default=None, gt=0)
    statement_id: str | None = None
    idempotency_key: str | None = Field(default=None, max_length=120)


class PayoutConfirmRequest(BaseModel):
    confirmed_cny: Decimal | None = Field(default=None, gt=0)
    settlement_month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    statement_id: str | None = None


class PayoutResponse(BaseModel):
    id: str
    store_id: str
    store_name: str
    payout_date: date
    settlement_month: str | None
    currency: str
    amount_original: str
    confirmed_cny: str | None
    comparison_rate: str | None  # 1 CNY = ? original currency
    statement_id: str | None
    source: str
    updated_at: datetime


class CogsEntryResponse(BaseModel):
    id: str
    store_id: str
    posting_number: str
    sku: str
    recognition_month: str
    entry_kind: CogsEntryKind
    quantity_signed: int
    unit_cost_cny: str | None
    total_cost_cny: str | None
    status: CogsStatus
    note: str | None


class PeriodLockRequest(BaseModel):
    store_id: str
    period_month: str = Field(pattern=r"^\d{4}-\d{2}$")


class PeriodLockResponse(BaseModel):
    store_id: str
    period_month: str
    is_locked: bool
    locked_by: str | None
    locked_at: datetime | None
    unlocked_by: str | None
    unlocked_at: datetime | None


class RealizationDiffPosting(BaseModel):
    posting_number: str
    realization_net: str
    accrual_net: str
    diff_amount: str


class RealizationDiffSummary(BaseModel):
    report_line_count: int
    realization_net_total: str
    accrual_order_net_total: str
    diff_amount: str
    currency: str
    top_diffs: list[RealizationDiffPosting] = Field(default_factory=list)


class AccrualDrilldownItem(BaseModel):
    group_key: str
    operation_type: str
    operation_type_name: str
    scope: str  # order | store
    tx_count: int
    amount_original: str
    fee_rate_pct: str | None = None


class AccrualTransactionItem(BaseModel):
    id: str
    store_id: str
    store_name: str
    accrual_date: date
    posting_number: str | None
    item_sku: str | None
    order_skus: list[str] = Field(default_factory=list)
    item_quantity: int | None
    group_key: str
    group_label: str
    operation_type: str
    operation_type_name: str
    scope: str  # order | store
    currency: str
    amount_original: str


class AccrualTransactionPageResponse(BaseModel):
    items: list[AccrualTransactionItem]
    total: int
    page: int
    page_size: int
    total_amount_original: str
    currency: str = "RUB"


class SettlementChecklistItem(BaseModel):
    key: str
    label: str
    status: str  # ok | warn | pending
    detail: str


class SettlementSyncRequest(BaseModel):
    store_id: str
    period_month: str = Field(pattern=r"^\d{4}-\d{2}$")


class SettlementSyncResponse(BaseModel):
    store_id: str
    period_month: str
    statements_synced: int
    payouts_synced: int
    realization_lines_synced: int
    warnings: list[str] = Field(default_factory=list)


class PayoutImportResponse(BaseModel):
    store_id: str
    total_paid_rows: int
    matched_count: int
    updated_count: int
    unmatched_items: list[str] = Field(default_factory=list)


class CogsEntryPageResponse(BaseModel):
    items: list[CogsEntryResponse]
    total: int
    page: int
    page_size: int


class PlatformAccrualGroupItem(BaseModel):
    key: str
    label: str
    amount_original: str
    fee_rate_pct: str | None = None


class PlatformAccrualSummary(BaseModel):
    currency: str = "RUB"
    sales_and_returns: str
    positive_sales: str
    return_deductions: str
    total_fees: str
    total_fee_rate_pct: str | None = None
    net_total: str
    fee_groups: list[PlatformAccrualGroupItem]


class MonthlySettlementResponse(BaseModel):
    period_month: str
    store_id: str | None
    is_locked: bool
    fx_rate_used: str | None
    fx_rate_source: str  # weighted_payout | reference_estimate | missing
    is_estimated_rate: bool
    order_sales_original: str
    order_fees_original: str
    store_fees_original: str
    net_accrual_original: str
    net_accrual_cny: str | None
    accounted_cogs_cny: str
    settlement_net_profit_cny: str | None
    confirmed_payout_cny: str
    fx_payout_diff_cny: str | None
    total_cogs_entries: int
    locked_cogs_entries: int
    pending_cost_entries: int
    order_coverage_pct: str
    sales_coverage_pct: str
    pending_cost_sales_cny: str
    platform_accrual: PlatformAccrualSummary
    accrual_drilldown: list[AccrualDrilldownItem] = Field(default_factory=list)
    statements: list[StatementResponse]
    realization_diff: RealizationDiffSummary | None
    checklist: list[SettlementChecklistItem] = Field(default_factory=list)
    cogs_entries: list[CogsEntryResponse]
