from datetime import datetime

from pydantic import BaseModel, Field


class StoreCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    client_id: str = Field(min_length=1, max_length=64)
    api_key: str = Field(min_length=1, max_length=512)
    api_key_expires_at: datetime | None = None
    seller_api_base_url: str | None = Field(default=None, max_length=255)
    perf_client_id: str | None = Field(default=None, max_length=128)
    perf_secret: str | None = Field(default=None, max_length=512)
    perf_api_base_url: str | None = Field(default=None, max_length=255)
    contract_currency: str = Field(default="CNY", min_length=3, max_length=3)
    default_market_country: str = Field(default="RU", min_length=2, max_length=8)
    timezone: str = Field(default="Europe/Moscow", max_length=64)


class StoreUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    api_key: str | None = Field(default=None, min_length=1, max_length=512)
    api_key_expires_at: datetime | None = None
    seller_api_base_url: str | None = Field(default=None, max_length=255)
    perf_client_id: str | None = Field(default=None, max_length=128)
    perf_secret: str | None = Field(default=None, max_length=512)
    perf_api_base_url: str | None = Field(default=None, max_length=255)
    default_market_country: str | None = Field(default=None, min_length=2, max_length=8)
    timezone: str | None = Field(default=None, max_length=64)
    is_active: bool | None = None


class StoreResponse(BaseModel):
    id: str
    name: str
    client_id: str
    has_api_key: bool
    api_key_expires_at: datetime | None
    api_key_expiry_status: str  # ok | expiring_soon | expired | unknown
    days_until_expiry: int | None
    seller_api_base_url: str
    has_perf_credentials: bool
    perf_client_id: str | None
    perf_api_base_url: str
    contract_currency: str
    default_market_country: str
    timezone: str
    is_active: bool
    last_sync_at: datetime | None
    last_sync_status: str | None
    last_sync_error: str | None
    created_at: datetime


class StoreConnectionTestResponse(BaseModel):
    ok: bool
    message: str
    seller_info: dict | None = None
    api_key_expires_at: datetime | None = None
