from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .models import RatePurpose


class RateUpsertRequest(BaseModel):
    rate_date: date
    currency: str = Field(default="CNY", min_length=3, max_length=3)
    purpose: RatePurpose = RatePurpose.GOODS
    rate_to_rub: Decimal = Field(gt=0)


class RateResponse(BaseModel):
    id: str
    rate_date: date
    currency: str
    purpose: RatePurpose
    rate_to_rub: str
    source: str
    updated_at: datetime


class RateImportResponse(BaseModel):
    inserted: int
    updated: int
    skipped: int
    purposes: list[str]


class CbrSyncRequest(BaseModel):
    currency: str = Field(default="CNY", min_length=3, max_length=3)
    purpose_mode: str = Field(default="BOTH")
    date_from: date | None = None
    date_to: date | None = None
    overwrite_manual: bool = False
    recompute_orders: bool = True


class CbrSyncResponse(BaseModel):
    currency: str
    date_from: date
    date_to: date
    fetched_days: int
    inserted: int
    updated: int
    skipped: int
    purposes: list[str]
    orders_recomputed: int
