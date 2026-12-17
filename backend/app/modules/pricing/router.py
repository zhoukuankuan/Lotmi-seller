import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.orders.profit_engine import recompute_orders_for_sku
from app.modules.stores.models import Store

from .models import PricingLogisticsTariff, PricingScenario
from .schemas import (
    PricingCalculateRequest,
    PricingCalculateResponse,
    PricingDefaultsResponse,
    PricingScenarioCreateRequest,
    PricingScenarioResponse,
    PricingSkuOption,
    SkuBenchmarkResponse,
    TariffCreateRequest,
    TariffResponse,
    TariffUpdateRequest,
)
from .seed import ensure_default_pricing_tariffs
from .service import (
    get_store_pricing_defaults,
    list_store_skus,
    load_sku_benchmark,
    run_pricing_calculation,
    save_scenario_record,
    serialize_scenario,
    serialize_tariff,
)

router = APIRouter(prefix="/api/pricing", tags=["pricing"])

READ_ROLES = (UserRole.admin, UserRole.operator, UserRole.finance)
WRITE_ROLES = (UserRole.admin, UserRole.operator)


@router.get("/defaults", response_model=PricingDefaultsResponse)
def get_pricing_defaults(
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> PricingDefaultsResponse:
    if store_id:
        require_store_access(actor, store_id)
    return get_store_pricing_defaults(db, store_id)


@router.get("/skus", response_model=list[PricingSkuOption])
def get_pricing_skus(
    store_id: str = Query(...),
    q: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> list[PricingSkuOption]:
    require_store_access(actor, store_id)
    return list_store_skus(db, store_id, q)


@router.get("/sku-context", response_model=SkuBenchmarkResponse)
def get_pricing_sku_context(
    store_id: str = Query(...),
    sku: str = Query(...),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> SkuBenchmarkResponse:
    require_store_access(actor, store_id)
    return load_sku_benchmark(db, store_id, sku.strip())


@router.post("/calculate", response_model=PricingCalculateResponse)
def calculate_pricing_endpoint(
    body: PricingCalculateRequest,
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> PricingCalculateResponse:
    if body.store_id:
        require_store_access(actor, body.store_id)
    return run_pricing_calculation(db, body)


@router.get("/tariffs", response_model=list[TariffResponse])
def list_tariffs(
    q: str | None = Query(default=None),
    tier_key: str | None = Query(default=None),
    active_only: bool = Query(default=False),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> list[TariffResponse]:
    ensure_default_pricing_tariffs(db)
    stmt = select(PricingLogisticsTariff)
    if active_only:
        stmt = stmt.where(PricingLogisticsTariff.is_active.is_(True))
    if tier_key and tier_key != "ALL":
        stmt = stmt.where(PricingLogisticsTariff.tier_key == tier_key)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                PricingLogisticsTariff.name.ilike(like),
                PricingLogisticsTariff.provider_name.ilike(like),
                PricingLogisticsTariff.tier_label.ilike(like),
                PricingLogisticsTariff.code.ilike(like),
            )
        )
    rows = db.scalars(
        stmt.order_by(
            PricingLogisticsTariff.is_default_provider.desc(),
            PricingLogisticsTariff.provider_name.asc(),
            PricingLogisticsTariff.min_goods_value_rub.asc(),
            PricingLogisticsTariff.min_weight_kg.asc(),
            PricingLogisticsTariff.base_fee_cny.asc(),
        )
    ).all()
    return [serialize_tariff(r) for r in rows]


@router.post("/tariffs", response_model=TariffResponse, status_code=201)
def create_tariff(
    body: TariffCreateRequest,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> TariffResponse:
    if body.min_weight_kg > body.max_weight_kg:
        raise AppError("最小重量不能大于最大重量", status_code=422, code="INVALID_WEIGHT_RANGE")
    if body.min_goods_value_rub > body.max_goods_value_rub:
        raise AppError("最低货值不能大于最高货值", status_code=422, code="INVALID_VALUE_RANGE")

    code = (body.code or "").strip() or f"custom-{uuid.uuid4().hex[:10]}"
    dup = db.scalar(select(PricingLogisticsTariff).where(PricingLogisticsTariff.code == code))
    if dup:
        raise AppError(f"渠道编码 {code} 已存在", status_code=409, code="TARIFF_CODE_EXISTS")

    row = PricingLogisticsTariff(
        code=code,
        provider_name=body.provider_name.strip(),
        transport_type=body.transport_type.strip(),
        tier_key=body.tier_key.strip(),
        tier_label=body.tier_label.strip(),
        name=body.name.strip(),
        delivery_days=body.delivery_days.strip(),
        base_fee_cny=body.base_fee_cny,
        per_gram_fee_cny=body.per_gram_fee_cny,
        min_weight_kg=body.min_weight_kg,
        max_weight_kg=body.max_weight_kg,
        min_goods_value_rub=body.min_goods_value_rub,
        max_goods_value_rub=body.max_goods_value_rub,
        min_goods_value_cny=body.min_goods_value_cny,
        max_goods_value_cny=body.max_goods_value_cny,
        max_side_sum_cm=body.max_side_sum_cm,
        max_longest_side_cm=body.max_longest_side_cm,
        max_volume_weight_kg=body.max_volume_weight_kg,
        volume_divisor=body.volume_divisor,
        volume_threshold_side_sum_cm=body.volume_threshold_side_sum_cm,
        weight_rounding_grams=body.weight_rounding_grams,
        is_default_provider=body.is_default_provider,
        is_active=body.is_active,
        note=body.note.strip() if body.note and body.note.strip() else None,
    )
    db.add(row)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="tariff.create",
        resource_type="pricing_tariff",
        resource_id=row.id,
        detail={"code": row.code, "name": row.name, "provider_name": row.provider_name},
    )
    db.commit()
    db.refresh(row)
    return serialize_tariff(row)


@router.put("/tariffs/{tariff_id}", response_model=TariffResponse)
def update_tariff(
    tariff_id: str,
    body: TariffUpdateRequest,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> TariffResponse:
    row = db.get(PricingLogisticsTariff, tariff_id)
    if not row:
        raise AppError("物流渠道不存在", status_code=404, code="TARIFF_NOT_FOUND")

    data = body.model_dump(exclude_unset=True)
    for field, val in data.items():
        if isinstance(val, str):
            val = val.strip()
            if field == "note" and val == "":
                val = None
        setattr(row, field, val)

    if row.min_weight_kg > row.max_weight_kg:
        raise AppError("最小重量不能大于最大重量", status_code=422, code="INVALID_WEIGHT_RANGE")
    if row.min_goods_value_rub > row.max_goods_value_rub:
        raise AppError("最低货值不能大于最高货值", status_code=422, code="INVALID_VALUE_RANGE")

    db.flush()
    record_audit(
        db,
        actor=actor,
        action="tariff.update",
        resource_type="pricing_tariff",
        resource_id=row.id,
        detail={"code": row.code, "name": row.name, "is_active": row.is_active},
    )
    db.commit()
    db.refresh(row)
    return serialize_tariff(row)


@router.delete("/tariffs/{tariff_id}")
def delete_tariff(
    tariff_id: str,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(PricingLogisticsTariff, tariff_id)
    if not row:
        raise AppError("物流渠道不存在", status_code=404, code="TARIFF_NOT_FOUND")
    code = row.code
    name = row.name
    db.delete(row)
    record_audit(
        db,
        actor=actor,
        action="tariff.delete",
        resource_type="pricing_tariff",
        resource_id=tariff_id,
        detail={"code": code, "name": name},
    )
    db.commit()
    return {"deleted": True, "id": tariff_id}


@router.post("/tariffs/reset-defaults")
def reset_default_tariffs(
    actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> dict:
    restored = ensure_default_pricing_tariffs(db, restore_missing=True)
    record_audit(
        db,
        actor=actor,
        action="tariff.reset_defaults",
        resource_type="pricing_tariff",
        resource_id=None,
        detail={"restored_count": restored},
    )
    db.commit()
    return {"restored_count": restored}


@router.get("/scenarios", response_model=PaginatedResponse[PricingScenarioResponse])
def list_scenarios(
    store_id: str | None = Query(default=None),
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: Actor = Depends(require_roles(*READ_ROLES)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[PricingScenarioResponse]:
    store_ids = resolve_store_scope(actor, store_id)
    stmt = select(PricingScenario)
    if store_ids is not None:
        if store_id:
            stmt = stmt.where(PricingScenario.store_id.in_(store_ids))
        else:
            stmt = stmt.where(or_(PricingScenario.store_id.in_(store_ids), PricingScenario.store_id.is_(None)))
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                PricingScenario.product_name.ilike(like),
                PricingScenario.sku.ilike(like),
                PricingScenario.note.ilike(like),
            )
        )

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(PricingScenario.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    tariff_names = dict(db.execute(select(PricingLogisticsTariff.id, PricingLogisticsTariff.name)).all())

    return PaginatedResponse(
        items=[
            serialize_scenario(
                r,
                store_name=store_names.get(r.store_id) if r.store_id else None,
                tariff_name=tariff_names.get(r.tariff_id) if r.tariff_id else None,
            )
            for r in rows
        ],
        total=int(total),
        page=page,
        page_size=page_size,
    )


@router.post("/scenarios", response_model=PricingScenarioResponse, status_code=201)
def create_scenario(
    body: PricingScenarioCreateRequest,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> PricingScenarioResponse:
    target_store_id = body.store_id or body.calculation.store_id
    if target_store_id:
        require_store_access(actor, target_store_id)

    calc_req = body.calculation.model_copy(
        update={
            "store_id": target_store_id,
            "sku": body.sku if body.sku is not None else body.calculation.sku,
        }
    )
    calc_res = run_pricing_calculation(db, calc_req)
    row = save_scenario_record(
        db,
        store_id=target_store_id,
        sku=calc_req.sku,
        product_name=body.product_name,
        note=body.note,
        calc_req=calc_req,
        calc_res=calc_res,
        actor_username=actor.username,
    )
    record_audit(
        db,
        actor=actor,
        action="pricing_scenario.create",
        resource_type="pricing_scenario",
        resource_id=row.id,
        detail={
            "store_id": row.store_id,
            "sku": row.sku,
            "product_name": row.product_name,
            "selling_price_rub": str(row.selling_price_rub),
        },
    )
    if row.store_id and row.sku:
        recompute_orders_for_sku(db, row.store_id, row.sku)
    db.commit()
    db.refresh(row)

    store_name = db.scalar(select(Store.name).where(Store.id == row.store_id)) if row.store_id else None
    return serialize_scenario(
        row,
        store_name=store_name,
        tariff_name=calc_res.selected_tariff.name,
    )


@router.delete("/scenarios/{scenario_id}")
def delete_scenario(
    scenario_id: str,
    actor: Actor = Depends(require_roles(*WRITE_ROLES)),
    db: Session = Depends(get_db),
) -> dict:
    row = db.get(PricingScenario, scenario_id)
    if not row:
        raise AppError("测算方案不存在", status_code=404, code="SCENARIO_NOT_FOUND")
    if row.store_id:
        require_store_access(actor, row.store_id)

    pname = row.product_name
    del_store_id = row.store_id
    del_sku = row.sku
    db.delete(row)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="pricing_scenario.delete",
        resource_type="pricing_scenario",
        resource_id=scenario_id,
        detail={"product_name": pname, "store_id": del_store_id, "sku": del_sku},
    )
    if del_store_id and del_sku:
        recompute_orders_for_sku(db, del_store_id, del_sku)
    db.commit()
    return {"deleted": True, "id": scenario_id}
