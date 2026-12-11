from datetime import date

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.modules.auth.deps import Actor, get_current_actor, require_roles
from app.modules.auth.models import UserRole
from app.modules.orders.models import Order
from app.modules.orders.profit_engine import compute_order_profit

from .models import ExchangeRate, RatePurpose
from .schemas import RateImportResponse, RateResponse, RateUpsertRequest
from .service import parse_rate_file, upsert_rate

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
    _actor: Actor = Depends(get_current_actor),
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
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.finance)),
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
    for o in db.scalars(select(Order)).all():
        compute_order_profit(db, o)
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
    return _serialize(row)


@router.post("/import", response_model=RateImportResponse)
async def import_rates(
    file: UploadFile = File(...),
    currency: str = Form(default="CNY"),
    purpose_mode: str = Form(default="BOTH"),  # GOODS | SERVICES | PAYOUT | BOTH
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.finance)),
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
    for o in db.scalars(select(Order)).all():
        compute_order_profit(db, o)
    record_audit(
        db,
        actor=actor,
        action="rate.import",
        resource_type="exchange_rate",
        detail={"currency": currency.upper(), "inserted": inserted, "updated": updated},
    )
    db.commit()
    return RateImportResponse(
        inserted=inserted,
        updated=updated,
        skipped=0,
        purposes=[p.value for p in targets],
    )
