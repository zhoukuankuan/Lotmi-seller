import io
from datetime import date

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.decimal_utils import dec_str
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.orders.models import Order, OrderItem
from app.modules.orders.profit_engine import recompute_orders_for_sku
from app.modules.stores.models import Store

from .models import SkuCostVersion
from .schemas import (
    SkuCatalogItemResponse,
    SkuCostCreateRequest,
    SkuCostSaveReceipt,
    SkuCostUpdateRequest,
    SkuCostVersionResponse,
)

router = APIRouter(prefix="/api/costs", tags=["costs"])


def _serialize_version(v: SkuCostVersion) -> SkuCostVersionResponse:
    return SkuCostVersionResponse(
        id=v.id,
        store_id=v.store_id,
        sku=v.sku,
        offer_id=v.offer_id,
        product_name=v.product_name,
        effective_from=v.effective_from,
        unit_cost_cny=dec_str(v.unit_cost_cny) or "0.00",
        note=v.note,
        is_active=v.is_active,
        updated_at=v.updated_at,
    )


@router.get("/catalog", response_model=PaginatedResponse[SkuCatalogItemResponse])
def list_sku_catalog(
    store_id: str | None = Query(default=None),
    q: str | None = Query(default=None),
    missing_only: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[SkuCatalogItemResponse]:
    """Unified SKU catalog combining SKUs seen in orders and SKUs with cost versions."""
    store_ids = resolve_store_scope(actor, store_id)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    # Aggregate SKUs from orders
    order_sku_stmt = (
        select(
            Order.store_id,
            OrderItem.sku,
            func.max(OrderItem.offer_id),
            func.max(OrderItem.product_name),
            func.count(func.distinct(Order.id)),
            func.min(func.coalesce(Order.shipped_date, Order.ordered_date)),
        )
        .join(OrderItem, OrderItem.order_id == Order.id)
        .group_by(Order.store_id, OrderItem.sku)
    )
    if store_ids is not None:
        order_sku_stmt = order_sku_stmt.where(Order.store_id.in_(store_ids))

    catalog: dict[tuple[str, str], dict] = {}
    for sid, sku, offer_id, pname, ocnt, earliest in db.execute(order_sku_stmt).all():
        catalog[(sid, sku)] = {
            "store_id": sid,
            "sku": sku,
            "offer_id": offer_id,
            "product_name": pname,
            "order_count": int(ocnt or 0),
            "earliest_ship_date": earliest,
            "versions": [],
        }

    ver_stmt = select(SkuCostVersion).where(SkuCostVersion.is_active.is_(True))
    if store_ids is not None:
        ver_stmt = ver_stmt.where(SkuCostVersion.store_id.in_(store_ids))
    for v in db.scalars(ver_stmt.order_by(SkuCostVersion.effective_from.desc())).all():
        key = (v.store_id, v.sku)
        entry = catalog.setdefault(
            key,
            {
                "store_id": v.store_id,
                "sku": v.sku,
                "offer_id": v.offer_id,
                "product_name": v.product_name,
                "order_count": 0,
                "earliest_ship_date": None,
                "versions": [],
            },
        )
        entry["versions"].append(v)
        if not entry["offer_id"] and v.offer_id:
            entry["offer_id"] = v.offer_id
        if not entry["product_name"] and v.product_name:
            entry["product_name"] = v.product_name

    items: list[SkuCatalogItemResponse] = []
    kw = q.strip().lower() if q and q.strip() else None
    for entry in catalog.values():
        vers: list[SkuCostVersion] = entry["versions"]
        latest = vers[0] if vers else None
        earliest_ver = vers[-1] if vers else None
        earliest_ship = entry["earliest_ship_date"]
        has_missing = (len(vers) == 0) or (
            earliest_ship is not None and earliest_ver is not None and earliest_ver.effective_from > earliest_ship
        )
        if missing_only and not has_missing:
            continue
        if kw:
            hay = f"{entry['sku']} {entry['offer_id'] or ''} {entry['product_name'] or ''}".lower()
            if kw not in hay:
                continue
        items.append(
            SkuCatalogItemResponse(
                store_id=entry["store_id"],
                store_name=store_names.get(entry["store_id"], "未知店铺"),
                sku=entry["sku"],
                offer_id=entry["offer_id"],
                product_name=entry["product_name"],
                latest_unit_cost_cny=dec_str(latest.unit_cost_cny) if latest else None,
                latest_effective_from=latest.effective_from if latest else None,
                version_count=len(vers),
                order_count=entry["order_count"],
                earliest_ship_date=earliest_ship,
                has_missing_cost=has_missing,
            )
        )

    items.sort(key=lambda x: (not x.has_missing_cost, -x.order_count, x.sku))
    total = len(items)
    paged = items[(page - 1) * page_size : page * page_size]
    return PaginatedResponse(items=paged, total=total, page=page, page_size=page_size)


@router.get("/versions", response_model=list[SkuCostVersionResponse])
def list_sku_versions(
    store_id: str = Query(...),
    sku: str = Query(...),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> list[SkuCostVersionResponse]:
    require_store_access(actor, store_id)
    rows = db.scalars(
        select(SkuCostVersion)
        .where(SkuCostVersion.store_id == store_id, SkuCostVersion.sku == sku)
        .order_by(SkuCostVersion.effective_from.desc(), SkuCostVersion.created_at.desc())
    ).all()
    return [_serialize_version(v) for v in rows]


@router.get("/export.xlsx")
def export_costs_excel(
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
):
    store_ids = resolve_store_scope(actor, store_id)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    stmt = select(SkuCostVersion).order_by(
        SkuCostVersion.store_id.asc(),
        SkuCostVersion.sku.asc(),
        SkuCostVersion.effective_from.desc(),
    )
    if store_ids is not None:
        stmt = stmt.where(SkuCostVersion.store_id.in_(store_ids))
    rows = db.scalars(stmt).all()

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "SKU采购成本版本"
    ws.append(["店铺", "SKU", "Offer ID", "商品名称", "生效日期", "单件采购成本(CNY)", "状态", "备注"])
    for v in rows:
        ws.append(
            [
                store_names.get(v.store_id, v.store_id),
                v.sku,
                v.offer_id or "",
                v.product_name or "",
                v.effective_from.isoformat(),
                float(v.unit_cost_cny),
                "生效中" if v.is_active else "已停用",
                v.note or "",
            ]
        )

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=lotmi_sku_costs.xlsx"},
    )


@router.post("/versions", response_model=SkuCostSaveReceipt, status_code=201)
def create_sku_cost_version(
    body: SkuCostCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SkuCostSaveReceipt:
    require_store_access(actor, body.store_id)
    if not db.get(Store, body.store_id):
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")

    eff_date = body.effective_from
    if eff_date is None:
        # First entry defaults to earliest ship/order date for this SKU
        earliest = db.scalar(
            select(func.min(func.coalesce(Order.shipped_date, Order.ordered_date)))
            .join(OrderItem, OrderItem.order_id == Order.id)
            .where(Order.store_id == body.store_id, OrderItem.sku == body.sku.strip())
        )
        eff_date = earliest or date.today()

    ver = SkuCostVersion(
        store_id=body.store_id,
        sku=body.sku.strip(),
        offer_id=body.offer_id.strip() if body.offer_id else None,
        product_name=body.product_name.strip() if body.product_name else None,
        effective_from=eff_date,
        unit_cost_cny=body.unit_cost_cny,
        note=body.note,
        is_active=True,
    )
    db.add(ver)
    db.flush()
    recalc_count = recompute_orders_for_sku(db, ver.store_id, ver.sku)
    record_audit(
        db,
        actor=actor,
        action="cost.create",
        resource_type="sku_cost_version",
        resource_id=ver.id,
        detail={"store_id": ver.store_id, "sku": ver.sku, "unit_cost_cny": str(ver.unit_cost_cny), "recalculated": recalc_count},
    )
    db.commit()
    from app.modules.settlement.service import sync_cogs_entries_for_unlocked_months

    sync_cogs_entries_for_unlocked_months(db, store_id=ver.store_id)
    db.refresh(ver)
    return SkuCostSaveReceipt(version=_serialize_version(ver), recalculated_orders=recalc_count)


@router.patch("/versions/{version_id}", response_model=SkuCostSaveReceipt)
def update_sku_cost_version(
    version_id: str,
    body: SkuCostUpdateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SkuCostSaveReceipt:
    ver = db.get(SkuCostVersion, version_id)
    if not ver:
        raise AppError("成本版本不存在", status_code=404, code="COST_VERSION_NOT_FOUND")
    require_store_access(actor, ver.store_id)
    if body.effective_from is not None:
        ver.effective_from = body.effective_from
    if body.unit_cost_cny is not None:
        ver.unit_cost_cny = body.unit_cost_cny
    if body.note is not None:
        ver.note = body.note
    if body.is_active is not None:
        ver.is_active = body.is_active
    db.flush()
    recalc_count = recompute_orders_for_sku(db, ver.store_id, ver.sku)
    record_audit(
        db,
        actor=actor,
        action="cost.update",
        resource_type="sku_cost_version",
        resource_id=ver.id,
        detail={"sku": ver.sku, "is_active": ver.is_active, "recalculated": recalc_count},
    )
    db.commit()
    from app.modules.settlement.service import sync_cogs_entries_for_unlocked_months

    sync_cogs_entries_for_unlocked_months(db, store_id=ver.store_id)
    db.refresh(ver)
    return SkuCostSaveReceipt(version=_serialize_version(ver), recalculated_orders=recalc_count)
