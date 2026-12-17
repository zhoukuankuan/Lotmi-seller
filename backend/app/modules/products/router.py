from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.time_utils import business_today
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.pricing.calculator import default_include_import_vat
from app.modules.stores.models import Store

from .models import StoreProduct
from .schemas import (
    ProductSyncRequest,
    ProductSyncResponse,
    ProductVatUpdateRequest,
    StoreProductsListResponse,
)
from .service import build_enriched_products, sync_store_products

router = APIRouter(prefix="/api/products", tags=["products"])

READ_ROLES = (UserRole.admin, UserRole.operator, UserRole.finance)
WRITE_ROLES = (UserRole.admin, UserRole.operator)


@router.get("", response_model=StoreProductsListResponse)
def list_store_products(
    store_id: str | None = Query(default=None),
    q: str | None = Query(default=None),
    status: str | None = Query(default=None),
    price_index: str | None = Query(default=None),
    profit_filter: str = Query(default="all"),
    include_import_vat: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> StoreProductsListResponse:
    store_ids = resolve_store_scope(actor, store_id)
    stmt = select(StoreProduct)
    if store_ids is not None:
        stmt = stmt.where(StoreProduct.store_id.in_(store_ids))
    if status and status != "ALL":
        stmt = stmt.where(StoreProduct.status == status)
    if price_index and price_index != "ALL":
        stmt = stmt.where(StoreProduct.price_index_color == price_index)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                StoreProduct.sku.ilike(like),
                StoreProduct.offer_id.ilike(like),
                StoreProduct.name.ilike(like),
            )
        )

    rows = db.scalars(
        stmt.order_by(StoreProduct.in_actions_count.desc(), StoreProduct.stock_present.desc(), StoreProduct.offer_id.asc())
    ).all()
    vat_default = default_include_import_vat(business_today())
    effective_vat = include_import_vat if include_import_vat is not None else vat_default
    enriched = build_enriched_products(db, rows, include_import_vat=include_import_vat)

    loss_count = sum(1 for item in enriched if item.is_loss)
    missing_cost_count = sum(1 for item in enriched if item.missing_cost)
    promo_risk_count = sum(1 for item in enriched if item.is_promo_risk)

    if profit_filter == "loss":
        filtered = [item for item in enriched if item.is_loss]
    elif profit_filter == "missing_cost":
        filtered = [item for item in enriched if item.missing_cost]
    elif profit_filter == "promo_risk":
        filtered = [item for item in enriched if item.is_promo_risk]
    else:
        filtered = enriched

    total = len(filtered)
    paged = filtered[(page - 1) * page_size : page * page_size]
    return StoreProductsListResponse(
        items=paged,
        total=total,
        page=page,
        page_size=page_size,
        loss_count=loss_count,
        missing_cost_count=missing_cost_count,
        promo_risk_count=promo_risk_count,
        include_import_vat_default=vat_default,
        effective_include_import_vat=effective_vat,
    )


@router.post("/sync", response_model=ProductSyncResponse)
async def sync_products_endpoint(
    body: ProductSyncRequest,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> ProductSyncResponse:
    require_store_access(actor, body.store_id)
    store = db.get(Store, body.store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    res = await sync_store_products(db, store, actor=actor)
    return ProductSyncResponse(**res)


@router.patch("/{store_product_id}/vat")
def update_product_vat_override_endpoint(
    store_product_id: str,
    body: ProductVatUpdateRequest,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(StoreProduct, store_product_id)
    if not row:
        raise AppError("商品记录不存在", status_code=404, code="PRODUCT_NOT_FOUND")
    require_store_access(actor, row.store_id)
    row.import_vat_pct_override = body.import_vat_pct_override
    record_audit(
        db,
        actor=actor,
        action="products.vat_override",
        resource_type="store_product",
        resource_id=row.id,
        detail={
            "store_id": row.store_id,
            "offer_id": row.offer_id,
            "import_vat_pct_override": (
                str(body.import_vat_pct_override) if body.import_vat_pct_override is not None else None
            ),
        },
    )
    db.commit()
    return {
        "id": row.id,
        "import_vat_pct_override": (
            f"{row.import_vat_pct_override:.2f}".rstrip("0").rstrip(".")
            if row.import_vat_pct_override is not None
            else None
        ),
    }
