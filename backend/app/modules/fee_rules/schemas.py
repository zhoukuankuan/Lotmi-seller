from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .models import FeeCalcMode, FeeType


class FeeRuleCreateRequest(BaseModel):
    store_id: str | None = None
    name: str = Field(min_length=1, max_length=120)
    fee_type: FeeType
    calc_mode: FeeCalcMode
    rate_value: Decimal = Field(ge=0)
    min_per_unit: Decimal | None = Field(default=None, ge=0)
    max_per_unit: Decimal | None = Field(default=None, ge=0)
    currency: str = Field(default="RUB", min_length=3, max_length=3)
    effective_from: date = Field(default=date(2024, 1, 1))
    effective_to: date | None = None
    note: str | None = None


class FeeRuleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    calc_mode: FeeCalcMode | None = None
    rate_value: Decimal | None = Field(default=None, ge=0)
    min_per_unit: Decimal | None = Field(default=None, ge=0)
    max_per_unit: Decimal | None = Field(default=None, ge=0)
    effective_from: date | None = None
    effective_to: date | None = None
    is_active: bool | None = None
    note: str | None = None


class FeeRuleResponse(BaseModel):
    id: str
    store_id: str | None
    name: str
    fee_type: FeeType
    calc_mode: FeeCalcMode
    rate_value: str
    min_per_unit: str | None
    max_per_unit: str | None
    currency: str
    effective_from: date
    effective_to: date | None
    is_active: bool
    note: str | None
    updated_at: datetime
