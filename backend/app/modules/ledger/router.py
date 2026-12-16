import io
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from openpyxl import Workbook
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.decimal_utils import dec_str
from app.core.exceptions import AppError
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.stores.models import Store

from .models import CashLedgerEntry, LedgerDirection, LedgerEntryType
from .schemas import (
    LedgerCreateRequest,
    LedgerEntryResponse,
    LedgerListResponse,
    LedgerSummaryResponse,
    LedgerUpdateRequest,
)

router = APIRouter(prefix="/api/ledger", tags=["ledger"])

INCOME_CATEGORIES = ("备用金拨入", "报销到账", "退款返还", "其他收入")
PURCHASE_CATEGORY = "采购费用"
EXPENSE_CATEGORIES = (
    PURCHASE_CATEGORY,
    "物流运费",
    "广告充值",
    "包装耗材",
    "售后退款",
    "样品与选品",
    "运营服务费",
    "日常杂费",
    "其他支出",
)


def derive_entry_type(direction: LedgerDirection, category: str) -> LedgerEntryType:
    cat = category.strip()
    if direction == LedgerDirection.inflow:
        return LedgerEntryType.reserve_transfer if cat == "备用金拨入" else LedgerEntryType.other_income
    if cat in {PURCHASE_CATEGORY, "采购垫付"}:
        return LedgerEntryType.purchase_payment
    return LedgerEntryType.operating_expense


def _signed(e: CashLedgerEntry) -> Decimal:
    amt = Decimal(e.amount_cny)
    return amt if e.direction == LedgerDirection.inflow else -amt


def _serialize(e: CashLedgerEntry, store_names: dict[str, str]) -> LedgerEntryResponse:
    signed = _signed(e)
    return LedgerEntryResponse(
        id=e.id,
        store_id=e.store_id,
        store_name=store_names.get(e.store_id) if e.store_id else "—",
        business_date=e.business_date,
        direction=e.direction,
        entry_type=e.entry_type,
        category=e.category,
        amount_cny=dec_str(e.amount_cny) or "0.00",
        signed_amount_cny=dec_str(signed) or "0.00",
        order_ref=e.order_ref,
        purchase_ref=e.purchase_ref,
        vendor_platform=e.vendor_platform,
        note=e.note,
        is_reversed=e.is_reversed,
        reversed_entry_id=e.reversed_entry_id,
        created_by=e.created_by,
        created_at=e.created_at,
    )


def _apply_filters(
    stmt,
    *,
    store_ids: list[str] | None,
    direction: LedgerDirection | None,
    entry_type: LedgerEntryType | None,
    category: str | None,
    date_from: date | None,
    date_to: date | None,
    q: str | None,
):
    if store_ids is not None:
        stmt = stmt.where(CashLedgerEntry.store_id.in_(store_ids))
    if direction:
        stmt = stmt.where(CashLedgerEntry.direction == direction)
    if entry_type:
        stmt = stmt.where(CashLedgerEntry.entry_type == entry_type)
    if category and category.strip():
        stmt = stmt.where(CashLedgerEntry.category == category.strip())
    if date_from:
        stmt = stmt.where(CashLedgerEntry.business_date >= date_from)
    if date_to:
        stmt = stmt.where(CashLedgerEntry.business_date <= date_to)
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                CashLedgerEntry.category.ilike(kw),
                CashLedgerEntry.note.ilike(kw),
                CashLedgerEntry.order_ref.ilike(kw),
                CashLedgerEntry.purchase_ref.ilike(kw),
                CashLedgerEntry.vendor_platform.ilike(kw),
            )
        )
    return stmt


@router.get("", response_model=LedgerListResponse)
def list_ledger_entries(
    store_id: str | None = Query(default=None),
    direction: LedgerDirection | None = Query(default=None),
    entry_type: LedgerEntryType | None = Query(default=None),
    category: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=200),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
) -> LedgerListResponse:
    store_ids = resolve_store_scope(actor, store_id)
    filtered = _apply_filters(
        select(CashLedgerEntry),
        store_ids=store_ids,
        direction=direction,
        entry_type=entry_type,
        category=category,
        date_from=date_from,
        date_to=date_to,
        q=q,
    )
    # Push summary aggregation down to SQL and net reversals cleanly across all categories
    signed_outflow = case(
        (CashLedgerEntry.direction == LedgerDirection.outflow, CashLedgerEntry.amount_cny),
        else_=-CashLedgerEntry.amount_cny,
    )
    signed_inflow = case(
        (CashLedgerEntry.direction == LedgerDirection.inflow, CashLedgerEntry.amount_cny),
        else_=-CashLedgerEntry.amount_cny,
    )
    agg_stmt = _apply_filters(
        select(
            func.count(CashLedgerEntry.id),
            func.coalesce(
                func.sum(case((CashLedgerEntry.direction == LedgerDirection.inflow, CashLedgerEntry.amount_cny), else_=Decimal("0"))),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(case((CashLedgerEntry.direction == LedgerDirection.outflow, CashLedgerEntry.amount_cny), else_=Decimal("0"))),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(case((CashLedgerEntry.entry_type == LedgerEntryType.operating_expense, signed_outflow), else_=Decimal("0"))),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(case((CashLedgerEntry.entry_type == LedgerEntryType.purchase_payment, signed_outflow), else_=Decimal("0"))),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(case((CashLedgerEntry.entry_type == LedgerEntryType.reserve_transfer, signed_inflow), else_=Decimal("0"))),
                Decimal("0"),
            ),
        ),
        store_ids=store_ids,
        direction=direction,
        entry_type=entry_type,
        category=category,
        date_from=date_from,
        date_to=date_to,
        q=q,
    )
    total_cnt, inflow, outflow, op_exp, purchase_pay, reserve_in = db.execute(agg_stmt).one()
    total = int(total_cnt or 0)
    inflow = Decimal(inflow or 0)
    outflow = Decimal(outflow or 0)
    op_exp = Decimal(op_exp or 0)
    purchase_pay = Decimal(purchase_pay or 0)
    reserve_in = Decimal(reserve_in or 0)

    paged = db.scalars(
        filtered.order_by(CashLedgerEntry.business_date.desc(), CashLedgerEntry.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    return LedgerListResponse(
        items=[_serialize(e, store_names) for e in paged],
        summary=LedgerSummaryResponse(
            total_inflow_cny=dec_str(inflow) or "0.00",
            total_outflow_cny=dec_str(outflow) or "0.00",
            net_balance_cny=dec_str(inflow - outflow) or "0.00",
            operating_expense_cny=dec_str(op_exp) or "0.00",
            purchase_payment_cny=dec_str(purchase_pay) or "0.00",
            reserve_inflow_cny=dec_str(reserve_in) or "0.00",
        ),
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=LedgerEntryResponse, status_code=201)
def create_ledger_entry(
    body: LedgerCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> LedgerEntryResponse:
    if not actor.scope_all_stores:
        if not body.store_id:
            raise AppError("新增资金流水必须指定所属授权店铺", status_code=403, code="STORE_FORBIDDEN")
        require_store_access(actor, body.store_id)
    if body.store_id and not db.get(Store, body.store_id):
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    resolved_type = body.entry_type or derive_entry_type(body.direction, body.category)
    entry = CashLedgerEntry(
        store_id=body.store_id or None,
        business_date=body.business_date,
        direction=body.direction,
        entry_type=resolved_type,
        category=body.category.strip(),
        amount_cny=body.amount_cny,
        order_ref=(body.order_ref or "").strip() or None,
        purchase_ref=(body.purchase_ref or "").strip() or None,
        vendor_platform=(body.vendor_platform or "").strip() or None,
        note=(body.note or "").strip() or None,
        created_by=actor.username,
    )
    db.add(entry)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="ledger.create",
        resource_type="cash_ledger_entry",
        resource_id=entry.id,
        detail={"direction": entry.direction.value, "entry_type": entry.entry_type.value, "amount_cny": str(entry.amount_cny)},
    )
    db.commit()
    db.refresh(entry)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    return _serialize(entry, store_names)


@router.patch("/{entry_id}", response_model=LedgerEntryResponse)
def update_ledger_entry(
    entry_id: str,
    body: LedgerUpdateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> LedgerEntryResponse:
    entry = db.get(CashLedgerEntry, entry_id)
    if not entry:
        raise AppError("资金流水不存在", status_code=404, code="LEDGER_NOT_FOUND")
    if not actor.scope_all_stores:
        if not entry.store_id:
            raise AppError("公司公共资金流水仅系统管理员可修改", status_code=403, code="STORE_FORBIDDEN")
        require_store_access(actor, entry.store_id)
    if entry.is_reversed or entry.reversed_entry_id:
        raise AppError("已冲销或冲销产生的凭证不可直接修改", status_code=400, code="LEDGER_LOCKED")
    for field in ("business_date", "category", "amount_cny", "order_ref", "purchase_ref", "vendor_platform", "note"):
        val = getattr(body, field)
        if val is not None:
            setattr(entry, field, val.strip() if isinstance(val, str) else val)
    record_audit(
        db,
        actor=actor,
        action="ledger.update",
        resource_type="cash_ledger_entry",
        resource_id=entry.id,
        detail={"amount_cny": str(entry.amount_cny), "category": entry.category},
    )
    db.commit()
    db.refresh(entry)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    return _serialize(entry, store_names)


@router.post("/{entry_id}/reverse", response_model=LedgerEntryResponse, status_code=201)
def reverse_ledger_entry(
    entry_id: str,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> LedgerEntryResponse:
    orig = db.get(CashLedgerEntry, entry_id)
    if not orig:
        raise AppError("资金流水不存在", status_code=404, code="LEDGER_NOT_FOUND")
    if not actor.scope_all_stores:
        if not orig.store_id:
            raise AppError("公司公共资金流水仅系统管理员可冲销", status_code=403, code="STORE_FORBIDDEN")
        require_store_access(actor, orig.store_id)
    if orig.is_reversed:
        raise AppError("该笔流水已冲销，请勿重复操作", status_code=409, code="ALREADY_REVERSED")

    orig.is_reversed = True
    counter = CashLedgerEntry(
        store_id=orig.store_id,
        business_date=orig.business_date,
        direction=(
            LedgerDirection.outflow if orig.direction == LedgerDirection.inflow else LedgerDirection.inflow
        ),
        entry_type=orig.entry_type,
        category=f"{orig.category}（冲销）",
        amount_cny=orig.amount_cny,
        order_ref=orig.order_ref,
        purchase_ref=orig.purchase_ref,
        vendor_platform=orig.vendor_platform,
        note=f"审计冲销原流水 {orig.id[:8]}",
        is_reversed=False,
        reversed_entry_id=orig.id,
        created_by=actor.username,
    )
    db.add(counter)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="ledger.reverse",
        resource_type="cash_ledger_entry",
        resource_id=orig.id,
        detail={"counter_entry_id": counter.id, "amount_cny": str(orig.amount_cny)},
    )
    db.commit()
    db.refresh(counter)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    return _serialize(counter, store_names)


@router.get("/export.xlsx")
def export_ledger_excel(
    store_id: str | None = Query(default=None),
    direction: LedgerDirection | None = Query(default=None),
    entry_type: LedgerEntryType | None = Query(default=None),
    category: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    q: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
):
    store_ids = resolve_store_scope(actor, store_id)
    filtered = _apply_filters(
        select(CashLedgerEntry),
        store_ids=store_ids,
        direction=direction,
        entry_type=entry_type,
        category=category,
        date_from=date_from,
        date_to=date_to,
        q=q,
    )
    rows = db.scalars(filtered.order_by(CashLedgerEntry.business_date.desc())).all()
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "资金账本流水"
    ws.append(["业务日期", "店铺", "方向", "账务性质", "分类", "金额(CNY)", "订单号", "采购单号", "采购平台", "状态", "备注", "登记人"])
    for e in rows:
        ws.append([
            e.business_date.isoformat(),
            store_names.get(e.store_id, "—") if e.store_id else "—",
            "收入" if e.direction == LedgerDirection.inflow else "支出",
            e.entry_type.value,
            e.category,
            float(_signed(e)),
            e.order_ref or "",
            e.purchase_ref or "",
            e.vendor_platform or "",
            "已冲销" if e.is_reversed else ("冲销凭证" if e.reversed_entry_id else "有效"),
            e.note or "",
            e.created_by,
        ])

    buf = io.BytesIO()
    wb.save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=lotmi_cash_ledger.xlsx"},
    )
