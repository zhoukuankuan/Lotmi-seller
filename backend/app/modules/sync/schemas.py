from datetime import date, datetime

from pydantic import BaseModel

from .models import SyncDayStatus, SyncStatus


class SyncTriggerRequest(BaseModel):
    mode: str = "quick"  # quick | range
    date_from: date | None = None
    date_to: date | None = None


class SyncRunResponse(BaseModel):
    id: str
    store_id: str
    mode: str
    status: SyncStatus
    triggered_by: str
    date_from: date | None
    date_to: date | None
    orders_upserted: int
    transactions_upserted: int
    orders_recomputed: int
    progress_stage: str | None = None
    progress_message: str | None = None
    progress_percent: int = 0
    error_message: str | None
    started_at: datetime
    finished_at: datetime | None


class SyncDayStateResponse(BaseModel):
    domain: str
    business_date: date
    status: SyncDayStatus
    error_message: str | None
    updated_at: datetime

