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
