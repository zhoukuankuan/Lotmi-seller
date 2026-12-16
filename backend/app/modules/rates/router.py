from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.decimal_utils import q_rate
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.modules.auth.deps import Actor, require_roles
from app.modules.auth.models import UserRole
from app.modules.orders.models import Order
from app.modules.orders.profit_engine import compute_order_profit, run_incremental_recompute_task

from .models import ExchangeRate, RatePurpose
from .schemas import CbrSyncRequest, CbrSyncResponse, RateImportResponse, RateResponse, RateUpsertRequest
from .service import fetch_cbr_dynamic_rates, parse_rate_file, resolve_default_cbr_range, upsert_rate

router = APIRouter(prefix="/api/exchange-rates", tags=["exchange-rates"])


def _serialize(row: ExchangeRate) -> RateResponse:
    return RateResponse(
        id=row.id,
        rate_date=row.rate_date,
        currency=row.currency,
        purpose=row.purpose,
        rate_to_rub=f"{row.rate_to_rub:.6f}".rstrip("0").rstrip("."),
        source=row.source,
        updated_at=row.updated_at,
    )


@router.get("", response_model=PaginatedResponse[RateResponse])
def list_rates(
    currency: str | None = Query(default=None),
    purpose: RatePurpose | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    _actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[RateResponse]:
    stmt = select(ExchangeRate)
    if currency:
        stmt = stmt.where(ExchangeRate.currency == currency.upper())
    if purpose:
        stmt = stmt.where(ExchangeRate.purpose == purpose)
    if date_from:
        stmt = stmt.where(ExchangeRate.rate_date >= date_from)
    if date_to:
        stmt = stmt.where(ExchangeRate.rate_date <= date_to)

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(ExchangeRate.rate_date.desc(), ExchangeRate.purpose.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return PaginatedResponse(items=[_serialize(r) for r in rows], total=total, page=page, page_size=page_size)


@router.post("", response_model=RateResponse, status_code=201)
def create_or_update_rate(
    body: RateUpsertRequest,
    background_tasks: BackgroundTasks,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> RateResponse:
    row, _ = upsert_rate(
        db,
        rate_date=body.rate_date,
        currency=body.currency.upper(),
        purpose=body.purpose,
        rate_to_rub=body.rate_to_rub,
        source="manual",
    )
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="rate.upsert",
        resource_type="exchange_rate",
        resource_id=row.id,
        detail={"rate_date": str(row.rate_date), "currency": row.currency, "purpose": row.purpose.value},
    )
    db.commit()
    db.refresh(row)
    background_tasks.add_task(
        run_incremental_recompute_task,
        db.get_bind(),
        date_from=body.rate_date,
    )
    return _serialize(row)


@router.post("/import", response_model=RateImportResponse)
async def import_rates(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    currency: str = Form(default="CNY"),
    purpose_mode: str = Form(default="BOTH"),  # GOODS | SERVICES | PAYOUT | BOTH
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> RateImportResponse:
    content = await file.read()
    pairs = parse_rate_file(file.filename or "rates.csv", content)
    if not pairs:
        raise AppError("未在文件中识别到有效的日期与正数汇率记录", status_code=422, code="EMPTY_IMPORT")

    mode = purpose_mode.upper()
    if mode == "BOTH":
        targets = [RatePurpose.GOODS, RatePurpose.SERVICES]
    else:
        try:
            targets = [RatePurpose(mode)]
        except ValueError as exc:
            raise AppError(f"不支持的汇率用途：{purpose_mode}", status_code=422, code="INVALID_PURPOSE") from exc

    inserted = 0
    updated = 0
    for dt, val in pairs:
        for p in targets:
            _, is_new = upsert_rate(db, dt, currency.upper(), p, val, source="import")
            if is_new:
                inserted += 1
            else:
                updated += 1
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="rate.import",
        resource_type="exchange_rate",
        detail={"currency": currency.upper(), "inserted": inserted, "updated": updated},
    )
    db.commit()
    background_tasks.add_task(
        run_incremental_recompute_task,
        db.get_bind(),
        date_from=min(dt for dt, _ in pairs),
    )
    return RateImportResponse(
        inserted=inserted,
        updated=updated,
        skipped=0,
        purposes=[p.value for p in targets],
    )


@router.post("/sync-cbr", response_model=CbrSyncResponse)
async def sync_cbr_rates(
    body: CbrSyncRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> CbrSyncResponse:
    curr = body.currency.upper()
    mode = body.purpose_mode.upper()
    if mode == "BOTH":
        targets = [RatePurpose.GOODS, RatePurpose.SERVICES]
    elif mode in {RatePurpose.GOODS.value, RatePurpose.SERVICES.value}:
        targets = [RatePurpose(mode)]
    else:
        raise AppError(
            f"CBR 同步仅支持 GOODS / SERVICES / BOTH，不支持：{body.purpose_mode}",
            status_code=422,
            code="INVALID_PURPOSE",
        )

    start, end = resolve_default_cbr_range(db, body.date_from, body.date_to)
    pairs = await fetch_cbr_dynamic_rates(curr, start, end)
    if not pairs:
        raise AppError(
            "所选日期区间内未获取到 CBR 汇率记录（可能均为非交易日）",
            status_code=422,
            code="EMPTY_CBR_RATES",
        )

    existing_map = {
        (row.rate_date, row.purpose): row
        for row in db.scalars(
            select(ExchangeRate).where(
                ExchangeRate.currency == curr,
                ExchangeRate.purpose.in_(targets),
                ExchangeRate.rate_date >= pairs[0][0],
                ExchangeRate.rate_date <= pairs[-1][0],
            )
        ).all()
    }

    inserted = 0
    updated = 0
    skipped = 0
    for dt, val in pairs:
        quantized = q_rate(val)
        if quantized is None:
            continue
        for p in targets:
            existing = existing_map.get((dt, p))
            if existing:
                if existing.source != "cbr_auto" and not body.overwrite_manual:
                    skipped += 1
                    continue
                existing.rate_to_rub = quantized
                existing.source = "cbr_auto"
                updated += 1
            else:
                row = ExchangeRate(
                    rate_date=dt,
                    currency=curr,
                    purpose=p,
                    rate_to_rub=quantized,
                    source="cbr_auto",
                )
                db.add(row)
                existing_map[(dt, p)] = row
                inserted += 1

    record_audit(
        db,
        actor=actor,
        action="rate.sync_cbr",
        resource_type="exchange_rate",
        detail={
            "currency": curr,
            "date_from": str(start),
            "date_to": str(end),
            "fetched_days": len(pairs),
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
        },
    )
    db.commit()

    orders_recomputed = 0
    if body.recompute_orders and (inserted + updated) > 0:
        ref_col = func.coalesce(Order.delivered_date, Order.shipped_date, Order.ordered_date)
        affected_ids = list(db.scalars(select(Order.id).where(ref_col >= start)).all())
        for i in range(0, len(affected_ids), 500):
            chunk_ids = affected_ids[i : i + 500]
            orders = db.scalars(select(Order).where(Order.id.in_(chunk_ids))).all()
            for order in orders:
                compute_order_profit(db, order)
            db.commit()
        orders_recomputed = len(affected_ids)

    return CbrSyncResponse(
        currency=curr,
        date_from=start,
        date_to=end,
        fetched_days=len(pairs),
        inserted=inserted,
        updated=updated,
        skipped=skipped,
        purposes=[p.value for p in targets],
        orders_recomputed=orders_recomputed,
    )
