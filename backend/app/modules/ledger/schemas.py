from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .models import LedgerDirection, LedgerEntryType


class LedgerCreateRequest(BaseModel):
    store_id: str | None = None
    business_date: date
    direction: LedgerDirection
    entry_type: LedgerEntryType | None = None
    category: str = Field(min_length=1, max_length=80)
    amount_cny: Decimal = Field(gt=0)
    order_ref: str | None = Field(default=None, max_length=120)
    purchase_ref: str | None = Field(default=None, max_length=120)
    vendor_platform: str | None = Field(default=None, max_length=80)
    note: str | None = None


class LedgerUpdateRequest(BaseModel):
    business_date: date | None = None
    category: str | None = Field(default=None, min_length=1, max_length=80)
    amount_cny: Decimal | None = Field(default=None, gt=0)
    order_ref: str | None = Field(default=None, max_length=120)
    purchase_ref: str | None = Field(default=None, max_length=120)
    vendor_platform: str | None = Field(default=None, max_length=80)
    note: str | None = None


class LedgerEntryResponse(BaseModel):
    id: str
    store_id: str | None
    store_name: str | None
    business_date: date
    direction: LedgerDirection
    entry_type: LedgerEntryType
    category: str
    amount_cny: str
    signed_amount_cny: str
    order_ref: str | None
    purchase_ref: str | None
    vendor_platform: str | None
    note: str | None
    is_reversed: bool
    reversed_entry_id: str | None
    created_by: str
    created_at: datetime


class LedgerSummaryResponse(BaseModel):
    total_inflow_cny: str
    total_outflow_cny: str
    net_balance_cny: str
    operating_expense_cny: str
    purchase_payment_cny: str
    reserve_inflow_cny: str


class LedgerListResponse(BaseModel):
    items: list[LedgerEntryResponse]
    summary: LedgerSummaryResponse
    total: int
    page: int
    page_size: int
