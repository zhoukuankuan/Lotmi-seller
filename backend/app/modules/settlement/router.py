from decimal import Decimal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.decimal_utils import dec_str, q_money, q_rate
from app.core.excel_utils import build_download_headers
from app.core.exceptions import AppError
from app.core.time_utils import month_to_date_range, utcnow
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.stores.models import Store

from .models import AccountingPeriodLock, PayoutRecord, SettlementStatement
from .schemas import (
    AccrualTransactionPageResponse,
    CogsEntryPageResponse,
    MonthlySettlementResponse,
    PayoutConfirmRequest,
    PayoutCreateRequest,
    PayoutImportResponse,
    PayoutResponse,
    PeriodLockRequest,
    PeriodLockResponse,
    SettlementSyncRequest,
    SettlementSyncResponse,
    StatementCreateRequest,
    StatementResponse,
)
from .service import (
    build_monthly_settlement,
    export_settlement_workbook,
    import_ozon_payments_xlsx,
    list_accrual_transactions_paged,
    list_cogs_entries_paged,
    sync_cogs_entries_for_month,
    sync_settlement_from_platform,
)

router = APIRouter(prefix="/api/settlement", tags=["settlement"])


def _serialize_payout(p: PayoutRecord, store_name: str) -> PayoutResponse:
    comp_rate = None
    if p.confirmed_cny and Decimal(p.confirmed_cny) > 0 and p.currency.upper() != "CNY":
        r = q_rate(Decimal(p.amount_original) / Decimal(p.confirmed_cny))
        comp_rate = f"{r:.6f}".rstrip("0").rstrip(".") if r else None
    return PayoutResponse(
        id=p.id,
        store_id=p.store_id,
        store_name=store_name,
        payout_date=p.payout_date,
        settlement_month=p.settlement_month or p.payout_date.strftime("%Y-%m"),
        currency=p.currency,
        amount_original=dec_str(p.amount_original) or "0.00",
        confirmed_cny=dec_str(p.confirmed_cny) if p.confirmed_cny is not None else None,
        comparison_rate=comp_rate,
        statement_id=p.statement_id,
        source=p.source,
        updated_at=p.updated_at,
    )


@router.get("/monthly", response_model=MonthlySettlementResponse)
def get_monthly_settlement(
    period_month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> MonthlySettlementResponse:
    store_ids = resolve_store_scope(actor, store_id)
    data = build_monthly_settlement(db, period_month, store_id, store_ids=store_ids)
    return MonthlySettlementResponse(**data)


@router.get("/accrual-transactions", response_model=AccrualTransactionPageResponse)
def list_accrual_transactions(
    period_month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    group_key: str | None = Query(default=None),
    operation_type: str | None = Query(default=None),
    scope: str | None = Query(default=None),
    search: str | None = Query(default=None),
    fees_only: bool = Query(default=True),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> AccrualTransactionPageResponse:
    store_ids = resolve_store_scope(actor, store_id)
    data = list_accrual_transactions_paged(
        db,
        period_month=period_month,
        store_id=store_id,
        store_ids=store_ids,
        group_key=group_key,
        operation_type=operation_type,
        scope=scope,
        search=search,
        fees_only=fees_only,
        page=page,
        page_size=page_size,
    )
    return AccrualTransactionPageResponse(**data)


@router.post("/sync", response_model=SettlementSyncResponse)
async def sync_platform_settlement(
    body: SettlementSyncRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SettlementSyncResponse:
    require_store_access(actor, body.store_id)
    store = db.get(Store, body.store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    res = await sync_settlement_from_platform(db, store, body.period_month)
    record_audit(
        db,
        actor=actor,
        action="settlement.platform_sync",
        resource_type="settlement",
        resource_id=f"{body.store_id}:{body.period_month}",
        detail=res,
    )
    db.commit()
    return SettlementSyncResponse(**res)


@router.get("/cogs", response_model=CogsEntryPageResponse)
def list_cogs_vouchers(
    period_month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    search: str | None = Query(default=None),
    status: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> CogsEntryPageResponse:
    store_ids = resolve_store_scope(actor, store_id)
    data = list_cogs_entries_paged(
        db,
        period_month=period_month,
        store_id=store_id,
        store_ids=store_ids,
        search=search,
        status=status,
        page=page,
        page_size=page_size,
    )
    return CogsEntryPageResponse(**data)


@router.post("/cogs/sync", response_model=dict)
def trigger_cogs_sync(
    body: PeriodLockRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> dict:
    require_store_access(actor, body.store_id)
    res = sync_cogs_entries_for_month(db, body.store_id, body.period_month)
    record_audit(
        db,
        actor=actor,
        action="settlement.cogs_sync",
        resource_type="settlement",
        resource_id=f"{body.store_id}:{body.period_month}",
        detail=res,
    )
    db.commit()
    return res


@router.get("/payouts", response_model=list[PayoutResponse])
def list_payouts(
    period_month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> list[PayoutResponse]:
    store_ids = resolve_store_scope(actor, store_id)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    stmt = select(PayoutRecord)
    if store_ids is not None:
        stmt = stmt.where(PayoutRecord.store_id.in_(store_ids))
    if period_month:
        start_d, end_d = month_to_date_range(period_month)
        stmt = stmt.where(
            or_(
                PayoutRecord.settlement_month == period_month,
                and_(
                    PayoutRecord.settlement_month.is_(None),
                    PayoutRecord.payout_date >= start_d,
                    PayoutRecord.payout_date <= end_d,
                ),
            )
        )
    rows = db.scalars(stmt.order_by(PayoutRecord.payout_date.desc(), PayoutRecord.created_at.desc())).all()
    return [_serialize_payout(p, store_names.get(p.store_id, p.store_id)) for p in rows]


@router.post("/payouts", response_model=PayoutResponse, status_code=201)
def create_payout(
    body: PayoutCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> PayoutResponse:
    require_store_access(actor, body.store_id)
    store = db.get(Store, body.store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    if body.idempotency_key:
        dup = db.scalar(select(PayoutRecord).where(PayoutRecord.idempotency_key == body.idempotency_key))
        if dup:
            return _serialize_payout(dup, store.name)

    rec = PayoutRecord(
        store_id=body.store_id,
        payout_date=body.payout_date,
        settlement_month=body.settlement_month or body.payout_date.strftime("%Y-%m"),
        currency=body.currency.upper(),
        amount_original=body.amount_original,
        confirmed_cny=body.confirmed_cny,
        statement_id=body.statement_id,
        idempotency_key=body.idempotency_key,
        source="manual",
    )
    db.add(rec)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="payout.create",
        resource_type="payout",
        resource_id=rec.id,
        detail={"store_id": rec.store_id, "amount_original": str(rec.amount_original), "confirmed_cny": str(rec.confirmed_cny)},
    )
    db.commit()
    db.refresh(rec)
    return _serialize_payout(rec, store.name)


@router.patch("/payouts/{payout_id}", response_model=PayoutResponse)
def confirm_payout(
    payout_id: str,
    body: PayoutConfirmRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> PayoutResponse:
    rec = db.get(PayoutRecord, payout_id)
    if not rec:
        raise AppError("回款记录不存在", status_code=404, code="PAYOUT_NOT_FOUND")
    require_store_access(actor, rec.store_id)
    if body.confirmed_cny is not None:
        rec.confirmed_cny = body.confirmed_cny
    if body.settlement_month is not None:
        rec.settlement_month = body.settlement_month
    if body.statement_id is not None:
        rec.statement_id = body.statement_id or None
    record_audit(
        db,
        actor=actor,
        action="payout.confirm",
        resource_type="payout",
        resource_id=rec.id,
        detail={
            "confirmed_cny": str(rec.confirmed_cny),
            "settlement_month": rec.settlement_month,
            "statement_id": rec.statement_id,
        },
    )
    db.commit()
    db.refresh(rec)
    store = db.get(Store, rec.store_id)
    return _serialize_payout(rec, store.name if store else rec.store_id)


@router.post("/payouts/import-xlsx", response_model=PayoutImportResponse)
async def import_payouts_xlsx(
    store_id: str = Form(...),
    file: UploadFile = File(...),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> PayoutImportResponse:
    require_store_access(actor, store_id)
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    content = await file.read()
    res = await import_ozon_payments_xlsx(db, store, content, file.filename or "payments.xlsx")
    record_audit(
        db,
        actor=actor,
        action="payout.import_xlsx",
        resource_type="settlement",
        resource_id=store_id,
        detail=res,
    )
    db.commit()
    return PayoutImportResponse(**res)


@router.post("/statements", response_model=StatementResponse, status_code=201)
def upsert_statement(
    body: StatementCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> StatementResponse:
    require_store_access(actor, body.store_id)
    store = db.get(Store, body.store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    diff = q_money((body.begin_balance + body.accrued_amount - body.payout_amount) - body.end_balance) or Decimal("0")

    existing = db.scalar(
        select(SettlementStatement).where(
            SettlementStatement.store_id == body.store_id,
            SettlementStatement.period_begin == body.period_begin,
            SettlementStatement.period_end == body.period_end,
            SettlementStatement.currency == body.currency.upper(),
        )
    )
    if existing:
        existing.begin_balance = body.begin_balance
        existing.accrued_amount = body.accrued_amount
        existing.payout_amount = body.payout_amount
        existing.end_balance = body.end_balance
        existing.reconciliation_diff = diff
        st = existing
    else:
        st = SettlementStatement(
            store_id=body.store_id,
            period_begin=body.period_begin,
            period_end=body.period_end,
            currency=body.currency.upper(),
            begin_balance=body.begin_balance,
            accrued_amount=body.accrued_amount,
            payout_amount=body.payout_amount,
            end_balance=body.end_balance,
            reconciliation_diff=diff,
            source="manual",
        )
        db.add(st)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="statement.upsert",
        resource_type="settlement_statement",
        resource_id=st.id,
        detail={"period": f"{st.period_begin}..{st.period_end}", "diff": str(diff)},
    )
    db.commit()
    db.refresh(st)
    return StatementResponse(
        id=st.id,
        store_id=st.store_id,
        store_name=store.name,
        period_begin=st.period_begin,
        period_end=st.period_end,
        currency=st.currency,
        begin_balance=dec_str(st.begin_balance) or "0.00",
        accrued_amount=dec_str(st.accrued_amount) or "0.00",
        payout_amount=dec_str(st.payout_amount) or "0.00",
        end_balance=dec_str(st.end_balance) or "0.00",
        reconciliation_diff=dec_str(st.reconciliation_diff) or "0.00",
        is_balanced=abs(Decimal(st.reconciliation_diff)) <= Decimal("0.05"),
        source=st.source,
    )


@router.post("/lock", response_model=PeriodLockResponse)
def lock_period(
    body: PeriodLockRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> PeriodLockResponse:
    require_store_access(actor, body.store_id)
    lock = db.scalar(
        select(AccountingPeriodLock).where(
            AccountingPeriodLock.store_id == body.store_id,
            AccountingPeriodLock.period_month == body.period_month,
        )
    )
    now = utcnow()
    if lock:
        lock.is_locked = True
        lock.locked_by = actor.username
        lock.locked_at = now
    else:
        lock = AccountingPeriodLock(
            store_id=body.store_id,
            period_month=body.period_month,
            is_locked=True,
            locked_by=actor.username,
            locked_at=now,
        )
        db.add(lock)
    record_audit(
        db,
        actor=actor,
        action="settlement.period_lock",
        resource_type="accounting_period_lock",
        resource_id=f"{body.store_id}:{body.period_month}",
    )
    db.commit()
    db.refresh(lock)
    return PeriodLockResponse(
        store_id=lock.store_id,
        period_month=lock.period_month,
        is_locked=lock.is_locked,
        locked_by=lock.locked_by,
        locked_at=lock.locked_at,
        unlocked_by=lock.unlocked_by,
        unlocked_at=lock.unlocked_at,
    )


@router.post("/unlock", response_model=PeriodLockResponse)
def unlock_period(
    body: PeriodLockRequest,
    actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> PeriodLockResponse:
    lock = db.scalar(
        select(AccountingPeriodLock).where(
            AccountingPeriodLock.store_id == body.store_id,
            AccountingPeriodLock.period_month == body.period_month,
        )
    )
    if not lock:
        raise AppError("该月份尚未关账", status_code=404, code="PERIOD_NOT_LOCKED")
    lock.is_locked = False
    lock.unlocked_by = actor.username
    lock.unlocked_at = utcnow()
    record_audit(
        db,
        actor=actor,
        action="settlement.period_unlock",
        resource_type="accounting_period_lock",
        resource_id=f"{body.store_id}:{body.period_month}",
    )
    db.commit()
    db.refresh(lock)
    return PeriodLockResponse(
        store_id=lock.store_id,
        period_month=lock.period_month,
        is_locked=lock.is_locked,
        locked_by=lock.locked_by,
        locked_at=lock.locked_at,
        unlocked_by=lock.unlocked_by,
        unlocked_at=lock.unlocked_at,
    )


@router.get("/export.xlsx")
def export_settlement_excel(
    period_month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
):
    store_ids = resolve_store_scope(actor, store_id)
    content = export_settlement_workbook(db, period_month, store_id, store_ids=store_ids)
    store_label = "全部授权店铺" if store_ids is not None else "全部店铺"
    if store_id:
        store_name = db.scalar(select(Store.name).where(Store.id == store_id))
        if store_name:
            store_label = store_name
    filename_zh = f"Lotmi_月度结算_{store_label}_{period_month}.xlsx"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=build_download_headers(filename_zh, f"lotmi_settlement_{period_month}.xlsx"),
    )
