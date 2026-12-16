from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.core.security import encrypt_secret
from app.core.time_utils import as_utc, utcnow
from app.modules.auth.deps import Actor, get_current_actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole, UserStoreScope
from app.platform.client import PlatformApiError
from app.platform.seller_api import LotmiSellerApi

from .models import Store
from .schemas import StoreConnectionTestResponse, StoreCreateRequest, StoreResponse, StoreUpdateRequest

router = APIRouter(prefix="/api/stores", tags=["stores"])


def _expiry_meta(store: Store) -> tuple[str, int | None]:
    if not store.api_key_expires_at:
        return "unknown", None
    delta = (as_utc(store.api_key_expires_at) - utcnow()).days
    if delta < 0:
        return "expired", delta
    if delta <= get_settings().api_key_expiry_warn_days:
        return "expiring_soon", delta
    return "ok", delta


def serialize_store(store: Store) -> StoreResponse:
    settings = get_settings()
    expiry_status, days_left = _expiry_meta(store)
    return StoreResponse(
        id=store.id,
        name=store.name,
        client_id=store.client_id,
        has_api_key=bool(store.encrypted_api_key),
        api_key_expires_at=store.api_key_expires_at,
        api_key_expiry_status=expiry_status,
        days_until_expiry=days_left,
        seller_api_base_url=store.seller_api_base_url or settings.seller_api_base_url,
        has_perf_credentials=bool(store.perf_client_id and store.encrypted_perf_secret),
        perf_client_id=store.perf_client_id,
        perf_api_base_url=store.perf_api_base_url or settings.perf_api_base_url,
        contract_currency=store.contract_currency,
        default_market_country=store.default_market_country,
        timezone=store.timezone,
        is_active=store.is_active,
        last_sync_at=store.last_sync_at,
        last_sync_status=store.last_sync_status,
        last_sync_error=store.last_sync_error,
        created_at=store.created_at,
    )


@router.get("", response_model=PaginatedResponse[StoreResponse])
def list_stores(
    q: str | None = Query(default=None),
    active_only: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> PaginatedResponse[StoreResponse]:
    allowed_ids = resolve_store_scope(actor, None)
    stmt = select(Store)
    if allowed_ids is not None:
        stmt = stmt.where(Store.id.in_(allowed_ids))
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(or_(Store.name.ilike(kw), Store.client_id.ilike(kw)))
    if active_only:
        stmt = stmt.where(Store.is_active.is_(True))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Store.created_at.asc()).offset((page - 1) * page_size).limit(page_size)).all()
    return PaginatedResponse(
        items=[serialize_store(s) for s in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=StoreResponse, status_code=201)
def create_store(
    body: StoreCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> StoreResponse:
    cid = body.client_id.strip()
    if db.scalar(select(Store).where(Store.client_id == cid)):
        raise AppError(f"Client-Id '{cid}' 已被其他店铺使用", status_code=409, code="CLIENT_ID_EXISTS")

    store = Store(
        name=body.name.strip(),
        client_id=cid,
        encrypted_api_key=encrypt_secret(body.api_key.strip()),
        api_key_expires_at=as_utc(body.api_key_expires_at),
        seller_api_base_url=(body.seller_api_base_url or "").strip() or None,
        perf_client_id=(body.perf_client_id or "").strip() or None,
        encrypted_perf_secret=encrypt_secret(body.perf_secret.strip()) if body.perf_secret else None,
        perf_api_base_url=(body.perf_api_base_url or "").strip() or None,
        contract_currency=body.contract_currency.upper(),
        default_market_country=body.default_market_country.upper(),
        timezone=body.timezone.strip(),
        is_active=True,
    )
    db.add(store)
    db.flush()
    if not actor.scope_all_stores and not actor.is_anonymous:
        db.add(UserStoreScope(user_id=actor.id, store_id=store.id))
    record_audit(
        db,
        actor=actor,
        action="store.create",
        resource_type="store",
        resource_id=store.id,
        detail={"name": store.name, "client_id": store.client_id, "currency": store.contract_currency},
    )
    db.commit()
    db.refresh(store)
    return serialize_store(store)


@router.patch("/{store_id}", response_model=StoreResponse)
def update_store(
    store_id: str,
    body: StoreUpdateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> StoreResponse:
    require_store_access(actor, store_id)
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    rotated_key = False
    if body.name is not None:
        store.name = body.name.strip()
    if body.api_key is not None:
        store.encrypted_api_key = encrypt_secret(body.api_key.strip())
        rotated_key = True
    if body.api_key_expires_at is not None:
        store.api_key_expires_at = as_utc(body.api_key_expires_at)
    if body.seller_api_base_url is not None:
        store.seller_api_base_url = body.seller_api_base_url.strip() or None
    if body.perf_client_id is not None:
        store.perf_client_id = body.perf_client_id.strip() or None
    if body.perf_secret is not None:
        store.encrypted_perf_secret = encrypt_secret(body.perf_secret.strip()) if body.perf_secret.strip() else None
    if body.perf_api_base_url is not None:
        store.perf_api_base_url = body.perf_api_base_url.strip() or None
    if body.default_market_country is not None:
        store.default_market_country = body.default_market_country.upper()
    if body.timezone is not None:
        store.timezone = body.timezone.strip()
    if body.is_active is not None:
        store.is_active = body.is_active

    record_audit(
        db,
        actor=actor,
        action="store.update",
        resource_type="store",
        resource_id=store.id,
        detail={"name": store.name, "rotated_api_key": rotated_key, "is_active": store.is_active},
    )
    db.commit()
    db.refresh(store)
    return serialize_store(store)


@router.post("/{store_id}/test-connection", response_model=StoreConnectionTestResponse)
async def test_store_connection(
    store_id: str,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> StoreConnectionTestResponse:
    require_store_access(actor, store_id)
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    api = LotmiSellerApi(store)
    try:
        info = await api.get_seller_info()
        expires_at = await api.inspect_key_expiry()
        if expires_at is not None:
            store.api_key_expires_at = expires_at
            db.commit()
        return StoreConnectionTestResponse(
            ok=True,
            message="连接成功，凭据有效",
            seller_info=info,
            api_key_expires_at=store.api_key_expires_at,
        )
    except PlatformApiError as exc:
        return StoreConnectionTestResponse(ok=False, message=exc.message)
