import hashlib
import io
import json
import re
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy import String, and_, cast, func, not_, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.decimal_utils import dec_str, q_money, q_rate
from app.core.excel_utils import style_financial_sheet
from app.core.exceptions import AppError
from app.core.time_utils import month_to_date_range
from app.modules.costs.service import find_effective_cost
from app.modules.orders.finance_taxonomy import classify_accrual_operation
from app.modules.orders.models import FinanceTransaction, Order, OrderItem
from app.modules.rates.models import RatePurpose
from app.modules.rates.service import find_effective_rate
from app.modules.stores.models import Store
from app.modules.sync.models import RawPlatformDocument
from app.platform.client import PlatformApiError
from app.platform.seller_api import (
    LotmiSellerApi,
    extract_balance_payment_currency,
    extract_balance_payment_total,
)

from .models import (
    AccountingPeriodLock,
    CogsEntry,
    CogsEntryKind,
    CogsStatus,
    PayoutRecord,
    RealizationReportLine,
    SettlementStatement,
)


def is_period_locked(db: Session, store_id: str, period_month: str) -> bool:
    lock = db.scalar(
        select(AccountingPeriodLock).where(
            AccountingPeriodLock.store_id == store_id,
            AccountingPeriodLock.period_month == period_month,
        )
    )
    return bool(lock and lock.is_locked)


def _target_store_ids(store_id: str | None, store_ids: list[str] | None) -> list[str] | None:
    if store_ids is not None:
        return store_ids
    if store_id:
        return [store_id]
    return None


def compute_weighted_payout_rate(
    db: Session,
    store_id: str | None,
    period_month: str,
    currency: str = "RUB",
    *,
    store_ids: list[str] | None = None,
) -> tuple[Decimal | None, str, bool]:
    """Return (rate_to_rub, source, is_estimated). 1 CNY = rate_to_rub RUB."""
    start_d, end_d = month_to_date_range(period_month)
    curr = currency.upper()
    if curr == "CNY":
        return Decimal("1"), "identity", False

    stmt = select(PayoutRecord).where(
        or_(
            PayoutRecord.settlement_month == period_month,
            and_(
                PayoutRecord.settlement_month.is_(None),
                PayoutRecord.payout_date >= start_d,
                PayoutRecord.payout_date <= end_d,
            ),
        ),
        PayoutRecord.currency == curr,
        PayoutRecord.confirmed_cny.is_not(None),
    )
    target_ids = _target_store_ids(store_id, store_ids)
    if target_ids is not None:
        stmt = stmt.where(PayoutRecord.store_id.in_(target_ids))
    payouts = db.scalars(stmt).all()

    sum_orig = sum((Decimal(p.amount_original) for p in payouts), Decimal("0"))
    sum_cny = sum((Decimal(p.confirmed_cny) for p in payouts if p.confirmed_cny), Decimal("0"))
    if sum_orig > 0 and sum_cny > 0:
        return q_rate(sum_orig / sum_cny), "weighted_payout", False

    # Fallback to GOODS reference rate at month end (explicitly flagged as estimate!)
    ref_rate, _, _ = find_effective_rate(db, "CNY", RatePurpose.GOODS, end_d)
    if ref_rate is not None and ref_rate > 0:
        return ref_rate, "reference_estimate", True
    return None, "missing", True


def sync_cogs_entries_for_month(db: Session, store_id: str, period_month: str) -> dict[str, int]:
    """Generate/update independent COGS vouchers for an unlocked month.

    - Positive sale accrual -> sale_recognition (+qty) locked at ship-date SKU cost.
    - Genuine return/cancel accrual -> return_reversal (-qty) locked at original sale's unit_cost_cny.
    - Closed months (Period Lock) are strictly protected from retroactive modification.
    """
    if is_period_locked(db, store_id, period_month):
        return {"created": 0, "updated": 0, "skipped_locked": 1}

    start_d, end_d = month_to_date_range(period_month)
    txs = db.scalars(
        select(FinanceTransaction).where(
            FinanceTransaction.store_id == store_id,
            FinanceTransaction.accrual_date >= start_d,
            FinanceTransaction.accrual_date <= end_d,
            FinanceTransaction.posting_number.is_not(None),
            FinanceTransaction.category.in_(["sale", "return_or_cancel"]),
        )
    ).all()

    sale_postings: set[str] = set()
    return_postings: set[str] = set()
    for tx in txs:
        if not tx.posting_number:
            continue
        if tx.category == "sale" and Decimal(tx.amount_original) > 0:
            sale_postings.add(tx.posting_number)
        elif tx.category == "return_or_cancel" and Decimal(tx.amount_original) < 0:
            return_postings.add(tx.posting_number)

    created = 0
    updated = 0
    all_pnums = sale_postings | return_postings
    if not all_pnums:
        return {"created": 0, "updated": 0, "skipped_locked": 0}

    orders = db.scalars(
        select(Order).where(Order.store_id == store_id, Order.posting_number.in_(all_pnums))
    ).all()
    order_map = {o.posting_number: o for o in orders}

    # 1. Sale recognition vouchers (only if posting has not already been recognized in an earlier month)
    for pnum in sorted(sale_postings):
        order = order_map.get(pnum)
        if not order:
            continue
        earlier = db.scalar(
            select(CogsEntry.id).where(
                CogsEntry.store_id == store_id,
                CogsEntry.posting_number == pnum,
                CogsEntry.entry_kind == CogsEntryKind.sale_recognition,
                CogsEntry.recognition_month < period_month,
            )
        )
        if earlier:
            continue

        cost_date = order.shipped_date or order.ordered_date
        for item in order.items:
            unit_cost, cost_ver = find_effective_cost(db, store_id, item.sku, cost_date)
            qty = max(1, item.quantity)
            total_cost = q_money(unit_cost * Decimal(qty)) if unit_cost is not None else None
            status = CogsStatus.locked if unit_cost is not None else CogsStatus.pending_cost

            existing = db.scalar(
                select(CogsEntry).where(
                    CogsEntry.store_id == store_id,
                    CogsEntry.posting_number == pnum,
                    CogsEntry.sku == item.sku,
                    CogsEntry.recognition_month == period_month,
                    CogsEntry.entry_kind == CogsEntryKind.sale_recognition,
                )
            )
            if existing:
                existing.quantity_signed = qty
                existing.unit_cost_cny = unit_cost
                existing.total_cost_cny = total_cost
                existing.status = status
                existing.cost_version_id = cost_ver.id if cost_ver else None
                updated += 1
            else:
                db.add(
                    CogsEntry(
                        store_id=store_id,
                        posting_number=pnum,
                        sku=item.sku,
                        recognition_month=period_month,
                        entry_kind=CogsEntryKind.sale_recognition,
                        quantity_signed=qty,
                        unit_cost_cny=unit_cost,
                        total_cost_cny=total_cost,
                        status=status,
                        cost_version_id=cost_ver.id if cost_ver else None,
                        note=f"发货/下单日 {cost_date} 结转",
                    )
                )
                created += 1

    # 2. Genuine return/cancel reversals (lock original sale unit_cost_cny)
    for pnum in sorted(return_postings):
        order = order_map.get(pnum)
        if not order:
            continue
        for item in order.items:
            orig_voucher = db.scalar(
                select(CogsEntry)
                .where(
                    CogsEntry.store_id == store_id,
                    CogsEntry.posting_number == pnum,
                    CogsEntry.sku == item.sku,
                    CogsEntry.entry_kind == CogsEntryKind.sale_recognition,
                )
                .order_by(CogsEntry.recognition_month.asc())
                .limit(1)
            )
            unit_cost = Decimal(orig_voucher.unit_cost_cny) if (orig_voucher and orig_voucher.unit_cost_cny is not None) else None
            if unit_cost is None:
                unit_cost, _ = find_effective_cost(db, store_id, item.sku, order.shipped_date or order.ordered_date)

            qty = -max(1, item.quantity)
            total_cost = q_money(unit_cost * Decimal(qty)) if unit_cost is not None else None
            status = CogsStatus.locked if unit_cost is not None else CogsStatus.pending_cost

            existing = db.scalar(
                select(CogsEntry).where(
                    CogsEntry.store_id == store_id,
                    CogsEntry.posting_number == pnum,
                    CogsEntry.sku == item.sku,
                    CogsEntry.recognition_month == period_month,
                    CogsEntry.entry_kind == CogsEntryKind.return_reversal,
                )
            )
            if existing:
                existing.quantity_signed = qty
                existing.unit_cost_cny = unit_cost
                existing.total_cost_cny = total_cost
                existing.status = status
                updated += 1
            else:
                db.add(
                    CogsEntry(
                        store_id=store_id,
                        posting_number=pnum,
                        sku=item.sku,
                        recognition_month=period_month,
                        entry_kind=CogsEntryKind.return_reversal,
                        quantity_signed=qty,
                        unit_cost_cny=unit_cost,
                        total_cost_cny=total_cost,
                        status=status,
                        note="退货/取消当月负向冲回",
                    )
                )
                created += 1

    db.commit()
    return {"created": created, "updated": updated, "skipped_locked": 0}


def sync_cogs_entries_for_unlocked_months(
    db: Session,
    *,
    store_id: str | None = None,
    months: list[str] | None = None,
) -> dict[str, int]:
    """Refresh COGS vouchers for all unlocked months that have sale/return accruals."""
    month_expr = func.substr(cast(FinanceTransaction.accrual_date, String), 1, 7)
    stmt = (
        select(FinanceTransaction.store_id, month_expr.label("m"))
        .where(
            FinanceTransaction.posting_number.is_not(None),
            FinanceTransaction.category.in_(["sale", "return_or_cancel"]),
        )
        .group_by(FinanceTransaction.store_id, month_expr)
        .order_by(month_expr.asc())
    )
    if store_id:
        stmt = stmt.where(FinanceTransaction.store_id == store_id)
    if months:
        stmt = stmt.where(month_expr.in_(months))

    pairs = [(str(sid), str(m)) for sid, m in db.execute(stmt).all() if sid and m]
    total_created = 0
    total_updated = 0
    months_synced = 0
    for sid, period_month in pairs:
        if is_period_locked(db, sid, period_month):
            continue
        res = sync_cogs_entries_for_month(db, sid, period_month)
        total_created += res["created"]
        total_updated += res["updated"]
        months_synced += 1
    return {
        "created": total_created,
        "updated": total_updated,
        "months_synced": months_synced,
    }


OZON_FEE_GROUPS: list[tuple[str, str]] = [
    ("commission", "平台佣金"),
    ("partner_services", "合作伙伴服务"),
    ("promotion_and_ads", "推广和广告"),
    ("delivery_services", "配送服务"),
    ("other_accruals", "其他应计项目"),
]

_PARTNER_SERVICE_OPS = {
    "RfbsGlobalDelivery",
    "Acquiring",
    "StarsMembership",
    "LastMileCourier",
    "PickUpPointReturnAcceptance",
}
_PROMOTION_AD_OPS = {
    "Promotion",
    "PayPerClick",
    "PushCampaign",
    "PremiumMembership",
    "PremiumSubscription",
    "CustomerReviews",
    "AcceleratedReviewCollection",
    "FirstCustomerReview",
    "AnalyticsPlus",
    "AnalyticsPro",
}
_DELIVERY_SERVICE_OPS = {
    "RfbsGlobalAgentFee",
    "RfbsGlobalPlatformConnectionService",
    "RfbsGlobalIntermediaryService",
    "OzonGlobalLogisticsDelivery",
    "ReturnFlowLogistic",
    "Logistic",
}


def _map_ozon_fee_group(tx: FinanceTransaction) -> str:
    op = (tx.operation_type or "").strip()
    if op == "type:commission" or tx.category == "commission":
        return "commission"
    if op in _PARTNER_SERVICE_OPS:
        return "partner_services"
    if op in _PROMOTION_AD_OPS or tx.category in ("advertising", "store_service"):
        return "promotion_and_ads"
    if op in _DELIVERY_SERVICE_OPS or tx.category == "logistics":
        return "delivery_services"
    return "other_accruals"


def _resolve_accrual_op_meta(tx: FinanceTransaction) -> tuple[str, str, str, str]:
    """Return (group_key, op_code, op_name_zh, scope) for a fee transaction."""
    gkey = _map_ozon_fee_group(tx)
    op_code = (tx.operation_type or tx.category or "other").strip()
    if op_code == "type:commission" or tx.category == "commission":
        op_name = "平台销售佣金"
    else:
        op_name = classify_accrual_operation(op_code, tx.operation_name, tx.category).label_zh
    scope = "store" if tx.is_store_level else "order"
    return gkey, op_code, op_name, scope


def _calc_fee_rate_pct(signed_fee_amount: Decimal, sales_and_returns: Decimal) -> str | None:
    """Compute fee share (%) over sales_and_returns using Decimal; returns None when revenue <= 0."""
    if sales_and_returns <= 0:
        return None
    pct = q_money((-signed_fee_amount * Decimal("100")) / sales_and_returns, Decimal("0.01"))
    return dec_str(pct, Decimal("0.01"))


def _fee_group_sql_condition(group_key: str):
    """Build SQLAlchemy predicate matching _map_ozon_fee_group identically."""
    cond_commission = or_(
        FinanceTransaction.operation_type == "type:commission",
        FinanceTransaction.category == "commission",
    )
    cond_partner = and_(
        not_(cond_commission),
        FinanceTransaction.operation_type.in_(_PARTNER_SERVICE_OPS),
    )
    cond_promo = and_(
        not_(cond_commission),
        not_(cond_partner),
        or_(
            FinanceTransaction.operation_type.in_(_PROMOTION_AD_OPS),
            FinanceTransaction.category.in_(["advertising", "store_service"]),
        ),
    )
    cond_delivery = and_(
        not_(cond_commission),
        not_(cond_partner),
        not_(cond_promo),
        or_(
            FinanceTransaction.operation_type.in_(_DELIVERY_SERVICE_OPS),
            FinanceTransaction.category == "logistics",
        ),
    )
    mapping = {
        "commission": cond_commission,
        "partner_services": cond_partner,
        "promotion_and_ads": cond_promo,
        "delivery_services": cond_delivery,
        "other_accruals": and_(
            not_(cond_commission),
            not_(cond_partner),
            not_(cond_promo),
            not_(cond_delivery),
        ),
    }
    if group_key not in mapping:
        raise AppError("无效的费用大类", status_code=400, code="INVALID_FEE_GROUP")
    return mapping[group_key]


def list_accrual_transactions_paged(
    db: Session,
    *,
    period_month: str,
    store_id: str | None = None,
    store_ids: list[str] | None = None,
    group_key: str | None = None,
    operation_type: str | None = None,
    scope: str | None = None,
    search: str | None = None,
    fees_only: bool = True,
    page: int = 1,
    page_size: int = 30,
) -> dict:
    """Return paginated accrual fee transactions with exact group/item/search filtering."""
    start_d, end_d = month_to_date_range(period_month)
    conds = [
        FinanceTransaction.accrual_date >= start_d,
        FinanceTransaction.accrual_date <= end_d,
    ]
    op_val = operation_type.strip() if operation_type else ""
    if fees_only and op_val != "sale":
        conds.append(
            not_(
                and_(
                    FinanceTransaction.category == "sale",
                    FinanceTransaction.is_store_level.is_(False),
                )
            )
        )
    target_ids = _target_store_ids(store_id, store_ids)
    if target_ids is not None:
        conds.append(FinanceTransaction.store_id.in_(target_ids))
    if group_key:
        conds.append(_fee_group_sql_condition(group_key))
    if op_val:
        conds.append(
            or_(
                FinanceTransaction.operation_type == op_val,
                and_(
                    or_(FinanceTransaction.operation_type.is_(None), FinanceTransaction.operation_type == ""),
                    FinanceTransaction.category == op_val,
                ),
            )
        )
    if scope:
        if scope == "store":
            conds.append(FinanceTransaction.is_store_level.is_(True))
        elif scope == "order":
            conds.append(FinanceTransaction.is_store_level.is_(False))
        else:
            raise AppError("无效的费用层级", status_code=400, code="INVALID_SCOPE")
    if search and search.strip():
        like_q = f"%{search.strip()}%"
        sku_exists = (
            select(Order.id)
            .join(OrderItem, OrderItem.order_id == Order.id)
            .where(
                Order.store_id == FinanceTransaction.store_id,
                Order.posting_number == FinanceTransaction.posting_number,
                OrderItem.sku.ilike(like_q),
            )
            .exists()
        )
        conds.append(
            or_(
                FinanceTransaction.posting_number.ilike(like_q),
                FinanceTransaction.item_sku.ilike(like_q),
                sku_exists,
            )
        )

    agg_row = db.execute(
        select(
            func.count(FinanceTransaction.id),
            func.coalesce(func.sum(FinanceTransaction.amount_original), 0),
            func.max(FinanceTransaction.currency),
        ).where(*conds)
    ).one()
    total = int(agg_row[0] or 0)
    total_amount = q_money(Decimal(str(agg_row[1] or 0))) or Decimal("0")
    currency = str(agg_row[2] or "RUB").upper()

    rows = db.scalars(
        select(FinanceTransaction)
        .where(*conds)
        .order_by(
            FinanceTransaction.accrual_date.desc(),
            func.abs(FinanceTransaction.amount_original).desc(),
            FinanceTransaction.id.asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    pnos = sorted({r.posting_number for r in rows if r.posting_number})
    order_sku_map: dict[tuple[str, str], list[str]] = {}
    if pnos:
        sku_rows = db.execute(
            select(Order.store_id, Order.posting_number, OrderItem.sku)
            .join(OrderItem, OrderItem.order_id == Order.id)
            .where(Order.posting_number.in_(pnos))
        ).all()
        for sid, pno, sku in sku_rows:
            lst = order_sku_map.setdefault((sid, pno), [])
            if sku and sku not in lst:
                lst.append(sku)

    group_labels = dict(OZON_FEE_GROUPS)
    items = []
    for r in rows:
        gkey, op_code, op_name, r_scope = _resolve_accrual_op_meta(r)
        order_skus = order_sku_map.get((r.store_id, r.posting_number), []) if r.posting_number else []
        items.append(
            {
                "id": r.id,
                "store_id": r.store_id,
                "store_name": store_names.get(r.store_id, r.store_id),
                "accrual_date": r.accrual_date,
                "posting_number": r.posting_number,
                "item_sku": r.item_sku,
                "order_skus": order_skus,
                "item_quantity": r.item_quantity,
                "group_key": gkey,
                "group_label": group_labels.get(gkey, gkey),
                "operation_type": op_code,
                "operation_type_name": op_name,
                "scope": r_scope,
                "currency": (r.currency or "RUB").upper(),
                "amount_original": dec_str(r.amount_original) or "0.00",
            }
        )

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_amount_original": dec_str(total_amount) or "0.00",
        "currency": currency,
    }


def build_monthly_settlement(
    db: Session,
    period_month: str,
    store_id: str | None = None,
    *,
    store_ids: list[str] | None = None,
) -> dict:
    start_d, end_d = month_to_date_range(period_month)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    target_ids = _target_store_ids(store_id, store_ids)

    tx_stmt = select(FinanceTransaction).where(
        FinanceTransaction.accrual_date >= start_d,
        FinanceTransaction.accrual_date <= end_d,
    )
    if target_ids is not None:
        tx_stmt = tx_stmt.where(FinanceTransaction.store_id.in_(target_ids))
    txs = db.scalars(tx_stmt).all()

    order_sales = Decimal("0")
    order_commission = Decimal("0")
    positive_sales = Decimal("0")
    return_deductions = Decimal("0")
    order_fees = Decimal("0")
    store_fees = Decimal("0")
    posting_sales: dict[str, Decimal] = {}
    posting_sale_plus_comm: dict[str, Decimal] = {}
    positive_sale_postings: set[str] = set()
    fee_group_totals: dict[str, Decimal] = {k: Decimal("0") for k, _ in OZON_FEE_GROUPS}
    drilldown_acc: dict[tuple[str, str, str, str], dict] = {}
    accrual_currency = "RUB"

    for tx in txs:
        amt = Decimal(tx.amount_original)
        if tx.currency:
            accrual_currency = tx.currency.upper()
        if tx.category == "sale" and not tx.is_store_level:
            order_sales += amt
            if amt >= 0:
                positive_sales += amt
                if amt > 0 and tx.posting_number:
                    positive_sale_postings.add(tx.posting_number)
            else:
                return_deductions += amt
            if tx.posting_number:
                posting_sales[tx.posting_number] = posting_sales.get(tx.posting_number, Decimal("0")) + amt
                posting_sale_plus_comm[tx.posting_number] = (
                    posting_sale_plus_comm.get(tx.posting_number, Decimal("0")) + amt
                )
        else:
            if tx.is_store_level:
                store_fees += -amt
            else:
                order_fees += -amt
                if (tx.operation_type or "").strip() == "type:commission" or tx.category == "commission":
                    order_commission += amt
                    if tx.posting_number:
                        posting_sale_plus_comm[tx.posting_number] = (
                            posting_sale_plus_comm.get(tx.posting_number, Decimal("0")) + amt
                        )
            gkey, op_code, op_name, scope = _resolve_accrual_op_meta(tx)
            fee_group_totals[gkey] = fee_group_totals.get(gkey, Decimal("0")) + amt
            dkey = (gkey, op_code, op_name, scope)
            entry = drilldown_acc.get(dkey)
            if entry is None:
                entry = {
                    "group_key": gkey,
                    "operation_type": op_code,
                    "operation_type_name": op_name,
                    "scope": scope,
                    "tx_count": 0,
                    "amount_original": Decimal("0"),
                }
                drilldown_acc[dkey] = entry
            entry["tx_count"] += 1
            entry["amount_original"] += amt

    total_fees_signed = q_money(-(order_fees + store_fees)) or Decimal("0")
    net_accrual_orig = q_money(order_sales + total_fees_signed) or Decimal("0")
    platform_accrual = {
        "currency": accrual_currency,
        "sales_and_returns": dec_str(order_sales) or "0.00",
        "positive_sales": dec_str(positive_sales) or "0.00",
        "return_deductions": dec_str(return_deductions) or "0.00",
        "total_fees": dec_str(total_fees_signed) or "0.00",
        "total_fee_rate_pct": _calc_fee_rate_pct(total_fees_signed, order_sales),
        "net_total": dec_str(net_accrual_orig) or "0.00",
        "fee_groups": [
            {
                "key": gkey,
                "label": glabel,
                "amount_original": dec_str(fee_group_totals.get(gkey, Decimal("0"))) or "0.00",
                "fee_rate_pct": _calc_fee_rate_pct(fee_group_totals.get(gkey, Decimal("0")), order_sales),
            }
            for gkey, glabel in OZON_FEE_GROUPS
        ],
    }
    fx_rate, fx_source, is_est_rate = compute_weighted_payout_rate(
        db, store_id, period_month, "RUB", store_ids=target_ids
    )
    net_accrual_cny = q_money(net_accrual_orig / fx_rate) if (fx_rate and fx_rate > 0) else None

    # COGS vouchers
    cogs_stmt = select(CogsEntry).where(CogsEntry.recognition_month == period_month)
    if target_ids is not None:
        cogs_stmt = cogs_stmt.where(CogsEntry.store_id.in_(target_ids))
    cogs_rows = db.scalars(cogs_stmt.order_by(CogsEntry.status.desc(), CogsEntry.posting_number.asc())).all()

    accounted_cogs = Decimal("0")
    locked_cnt = 0
    pending_cnt = 0
    pending_postings: set[str] = set()
    sale_cogs_locked_by_posting: dict[str, bool] = {}
    for c in cogs_rows:
        is_locked_row = c.status == CogsStatus.locked and c.total_cost_cny is not None
        if is_locked_row:
            accounted_cogs += Decimal(c.total_cost_cny)
            locked_cnt += 1
        else:
            pending_cnt += 1
            pending_postings.add(c.posting_number)
        if c.entry_kind == CogsEntryKind.sale_recognition:
            prev = sale_cogs_locked_by_posting.get(c.posting_number, True)
            sale_cogs_locked_by_posting[c.posting_number] = prev and is_locked_row

    uncovered_sale_postings = {
        p for p in positive_sale_postings if not sale_cogs_locked_by_posting.get(p, False)
    }
    if uncovered_sale_postings:
        earlier_stmt = select(CogsEntry.posting_number).where(
            CogsEntry.posting_number.in_(uncovered_sale_postings),
            CogsEntry.entry_kind == CogsEntryKind.sale_recognition,
            CogsEntry.recognition_month < period_month,
            CogsEntry.status == CogsStatus.locked,
        )
        if target_ids is not None:
            earlier_stmt = earlier_stmt.where(CogsEntry.store_id.in_(target_ids))
        earlier_locked = set(db.scalars(earlier_stmt).all())
        uncovered_sale_postings -= earlier_locked

    total_cogs_cnt = len(cogs_rows)
    if positive_sale_postings:
        covered_sale_cnt = len(positive_sale_postings) - len(uncovered_sale_postings)
        order_cov = f"{(covered_sale_cnt / len(positive_sale_postings) * 100):.1f}"
    else:
        order_cov = (
            f"{(locked_cnt / total_cogs_cnt * 100):.1f}" if total_cogs_cnt > 0 else "100.0"
        )
    uncovered_all = uncovered_sale_postings | pending_postings
    pending_sales_orig = sum((posting_sales.get(p, Decimal("0")) for p in uncovered_all), Decimal("0"))
    pending_sales_cny = q_money(pending_sales_orig / fx_rate) if (fx_rate and fx_rate > 0) else Decimal("0")
    sales_cov = (
        f"{(max(Decimal('0'), order_sales - pending_sales_orig) / order_sales * 100):.1f}"
        if order_sales > 0
        else "100.0"
    )

    settlement_net_profit = (
        q_money(net_accrual_cny - accounted_cogs) if net_accrual_cny is not None else None
    )

    # Confirmed payouts in month (respecting settlement_month) + FX/Payout diff
    p_stmt = select(PayoutRecord).where(
        or_(
            PayoutRecord.settlement_month == period_month,
            and_(
                PayoutRecord.settlement_month.is_(None),
                PayoutRecord.payout_date >= start_d,
                PayoutRecord.payout_date <= end_d,
            ),
        ),
    )
    if target_ids is not None:
        p_stmt = p_stmt.where(PayoutRecord.store_id.in_(target_ids))
    month_payouts = db.scalars(p_stmt).all()
    confirmed_payout_cny = sum((Decimal(p.confirmed_cny) for p in month_payouts if p.confirmed_cny), Decimal("0"))
    pending_payout_cny_cnt = sum(1 for p in month_payouts if p.confirmed_cny is None)
    fx_payout_diff = (
        q_money(confirmed_payout_cny - net_accrual_cny)
        if (net_accrual_cny is not None and confirmed_payout_cny > 0)
        else None
    )

    # Cash-flow statements in month
    st_stmt = select(SettlementStatement).where(
        SettlementStatement.period_end >= start_d,
        SettlementStatement.period_begin <= end_d,
    )
    if target_ids is not None:
        st_stmt = st_stmt.where(SettlementStatement.store_id.in_(target_ids))
    statements = db.scalars(st_stmt.order_by(SettlementStatement.period_begin.desc())).all()

    # Realization formal report diff
    rl_stmt = select(RealizationReportLine).where(RealizationReportLine.period_month == period_month)
    if target_ids is not None:
        rl_stmt = rl_stmt.where(RealizationReportLine.store_id.in_(target_ids))
    rl_rows = db.scalars(rl_stmt).all()
    realization_diff = None
    if rl_rows:
        rl_curr = (rl_rows[0].currency or "RUB").upper()
        rl_total = sum((Decimal(r.net_accrual) for r in rl_rows), Decimal("0"))
        # Ozon formal realization report covers sales + sales commission only (excludes logistics/acquiring/services)
        order_net_orig = order_sales + order_commission
        convert_to_cny = rl_curr == "CNY" and accrual_currency == "RUB" and fx_rate is not None and fx_rate > 0
        if convert_to_cny:
            order_net_cmp = q_money(order_net_orig / fx_rate) or Decimal("0")
        elif rl_curr == accrual_currency:
            order_net_cmp = order_net_orig
        else:
            order_net_cmp = Decimal("0")

        rl_by_posting: dict[str, Decimal] = {}
        for r in rl_rows:
            rl_by_posting[r.posting_number] = rl_by_posting.get(r.posting_number, Decimal("0")) + Decimal(r.net_accrual)
        top_diffs_raw: list[tuple[Decimal, str, Decimal, Decimal, Decimal]] = []
        if rl_curr == accrual_currency or convert_to_cny:
            for pno in set(rl_by_posting.keys()) | set(posting_sale_plus_comm.keys()):
                r_net = rl_by_posting.get(pno, Decimal("0"))
                a_net_raw = posting_sale_plus_comm.get(pno, Decimal("0"))
                a_net = (q_money(a_net_raw / fx_rate) or Decimal("0")) if convert_to_cny else a_net_raw
                diff_val = r_net - a_net
                if abs(diff_val) > Decimal("0.05"):
                    top_diffs_raw.append((abs(diff_val), pno, r_net, a_net, diff_val))
            top_diffs_raw.sort(key=lambda x: x[0], reverse=True)
        realization_diff = {
            "report_line_count": len(rl_rows),
            "realization_net_total": dec_str(rl_total) or "0.00",
            "accrual_order_net_total": dec_str(order_net_cmp) or "0.00",
            "diff_amount": dec_str(rl_total - order_net_cmp) or "0.00",
            "currency": rl_curr,
            "top_diffs": [
                {
                    "posting_number": pno,
                    "realization_net": dec_str(r_net) or "0.00",
                    "accrual_net": dec_str(a_net) or "0.00",
                    "diff_amount": dec_str(d_val) or "0.00",
                }
                for _, pno, r_net, a_net, d_val in top_diffs_raw[:15]
            ],
        }

    locked = is_period_locked(db, store_id, period_month) if store_id else False

    accrual_drilldown = [
        {
            "group_key": item["group_key"],
            "operation_type": item["operation_type"],
            "operation_type_name": item["operation_type_name"],
            "scope": item["scope"],
            "tx_count": item["tx_count"],
            "amount_original": dec_str(item["amount_original"]) or "0.00",
            "fee_rate_pct": _calc_fee_rate_pct(item["amount_original"], order_sales),
        }
        for item in sorted(drilldown_acc.values(), key=lambda x: abs(x["amount_original"]), reverse=True)
    ]

    unbalanced_st = sum(1 for s in statements if abs(Decimal(s.reconciliation_diff)) > Decimal("0.05"))
    checklist = [
        {
            "key": "cash_flow",
            "label": "现金流恒等式",
            "status": "pending" if not statements else "ok",
            "detail": (
                "未同步现金流账单"
                if not statements
                else (
                    f"已同步 {len(statements)} 期（含平台调节项）"
                    if unbalanced_st
                    else f"{len(statements)} 期恒等平账"
                )
            ),
        },
        {
            "key": "cogs",
            "label": "COGS 成本凭证",
            "status": "warn" if pending_cnt > 0 else ("pending" if total_cogs_cnt == 0 and positive_sale_postings else "ok"),
            "detail": (
                f"{pending_cnt} 条缺成本"
                if pending_cnt > 0
                else f"已锁定 {locked_cnt} 条（覆盖 {sales_cov}%）"
            ),
        },
        {
            "key": "payouts",
            "label": "实际回款 CNY",
            "status": "pending" if not month_payouts else ("warn" if pending_payout_cny_cnt > 0 else "ok"),
            "detail": (
                "本月尚无回款（使用暂估汇率）"
                if not month_payouts
                else (f"{pending_payout_cny_cnt} 笔待填实到 CNY" if pending_payout_cny_cnt > 0 else f"已确认 {len(month_payouts)} 笔")
            ),
        },
        {
            "key": "realization",
            "label": "正式月报核对",
            "status": "pending" if not realization_diff else "ok",
            "detail": (
                "未同步正式月报"
                if not realization_diff
                else f"已核对 {realization_diff['report_line_count']} 行（同口径差额 {realization_diff['diff_amount']} {realization_diff['currency']}）"
            ),
        },
        {
            "key": "period_lock",
            "label": "月度关账状态",
            "status": "ok" if locked else "pending",
            "detail": "已关账封存" if locked else "待关账（核对后可封存）",
        },
    ]

    return {
        "period_month": period_month,
        "store_id": store_id,
        "is_locked": locked,
        "fx_rate_used": f"{fx_rate:.6f}".rstrip("0").rstrip(".") if fx_rate is not None else None,
        "fx_rate_source": fx_source,
        "is_estimated_rate": is_est_rate,
        "order_sales_original": dec_str(order_sales) or "0.00",
        "order_fees_original": dec_str(order_fees) or "0.00",
        "store_fees_original": dec_str(store_fees) or "0.00",
        "net_accrual_original": dec_str(net_accrual_orig) or "0.00",
        "net_accrual_cny": dec_str(net_accrual_cny) if net_accrual_cny is not None else None,
        "accounted_cogs_cny": dec_str(accounted_cogs) or "0.00",
        "settlement_net_profit_cny": dec_str(settlement_net_profit) if settlement_net_profit is not None else None,
        "confirmed_payout_cny": dec_str(confirmed_payout_cny) or "0.00",
        "fx_payout_diff_cny": dec_str(fx_payout_diff) if fx_payout_diff is not None else None,
        "total_cogs_entries": total_cogs_cnt,
        "locked_cogs_entries": locked_cnt,
        "pending_cost_entries": pending_cnt,
        "order_coverage_pct": order_cov,
        "sales_coverage_pct": sales_cov,
        "pending_cost_sales_cny": dec_str(pending_sales_cny) or "0.00",
        "platform_accrual": platform_accrual,
        "accrual_drilldown": accrual_drilldown,
        "statements": [
            {
                "id": s.id,
                "store_id": s.store_id,
                "store_name": store_names.get(s.store_id, s.store_id),
                "period_begin": s.period_begin,
                "period_end": s.period_end,
                "currency": s.currency,
                "begin_balance": dec_str(s.begin_balance) or "0.00",
                "accrued_amount": dec_str(s.accrued_amount) or "0.00",
                "payout_amount": dec_str(s.payout_amount) or "0.00",
                "end_balance": dec_str(s.end_balance) or "0.00",
                "reconciliation_diff": dec_str(s.reconciliation_diff) or "0.00",
                "is_balanced": abs(Decimal(s.reconciliation_diff)) <= Decimal("0.05"),
                "source": s.source,
            }
            for s in statements
        ],
        "realization_diff": realization_diff,
        "checklist": checklist,
        "cogs_entries": [
            {
                "id": c.id,
                "store_id": c.store_id,
                "posting_number": c.posting_number,
                "sku": c.sku,
                "recognition_month": c.recognition_month,
                "entry_kind": c.entry_kind,
                "quantity_signed": c.quantity_signed,
                "unit_cost_cny": dec_str(c.unit_cost_cny) if c.unit_cost_cny is not None else None,
                "total_cost_cny": dec_str(c.total_cost_cny) if c.total_cost_cny is not None else None,
                "status": c.status,
                "note": c.note,
            }
            for c in cogs_rows
        ],
    }


def _chunked(items: list[str], size: int = 500) -> list[list[str]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


def _classify_order_accrual_nature(
    *,
    has_pos_sale: bool,
    has_neg_sale: bool,
    has_return_cancel: bool,
    sales_rub: Decimal,
    neg_sales_rub: Decimal,
    had_earlier_sale: bool,
    order: Order | None,
) -> str:
    if has_pos_sale:
        if has_neg_sale and (sales_rub + neg_sales_rub) <= 0:
            return "取消退回流水"
        return "销售已入账"
    order_status = (order.platform_status or "").lower() if order else ""
    if has_neg_sale or has_return_cancel or order_status in {"cancelled", "canceled", "returned", "client_arbitration", "arbitration"}:
        return "取消退回流水"
    if had_earlier_sale or (order is not None and order.delivered_date is not None):
        return "售后调整"
    return "销售前置费用"


def _append_order_fee_detail_sheet(
    wb: Workbook,
    db: Session,
    *,
    period_month: str,
    store_ids: list[str] | None,
    txs: list[FinanceTransaction],
    cogs_entries: list[dict],
    fx_rate: Decimal | None,
    store_names: dict[str, str],
) -> None:
    """Build the '订单费用明细' sheet aggregating all order-linked accruals by accrual_date."""
    start_d, _ = month_to_date_range(period_month)
    ws = wb.create_sheet("订单费用明细")
    ws.append([
        "订单号",
        "订单关联性质",
        "店铺",
        "履约方式",
        "销售额(RUB)",
        "销售佣金(RUB)",
        "收单业务(RUB)",
        "物流配送(RUB)",
        "电子服务与合同订立费(RUB)",
        "退款退货/平台补偿/其他订单费用(RUB)",
        "订单费用合计(RUB)",
        "订单净额(RUB)",
        "订单净额(CNY)",
        "采购成本(CNY)",
        "订单直接利润(CNY)",
        "备注",
    ])
    ws.freeze_panes = "D2"

    grouped: dict[tuple[str, str], list[FinanceTransaction]] = {}
    for tx in txs:
        pnum = (tx.posting_number or "").strip()
        if tx.is_store_level or not pnum:
            continue
        grouped.setdefault((tx.store_id, pnum), []).append(tx)

    if not grouped:
        return

    all_pnums = sorted({pnum for _, pnum in grouped})
    order_map: dict[tuple[str, str], Order] = {}
    order_num_fulfill: dict[tuple[str, str], set[str]] = {}
    earlier_sale_keys: set[tuple[str, str]] = set()
    earlier_cogs_keys: set[tuple[str, str]] = set()

    for chunk in _chunked(all_pnums):
        o_stmt = select(Order).options(selectinload(Order.profit_snapshot)).where(Order.posting_number.in_(chunk))
        if store_ids is not None:
            o_stmt = o_stmt.where(Order.store_id.in_(store_ids))
        for o in db.scalars(o_stmt).all():
            order_map[(o.store_id, o.posting_number)] = o

        on_stmt = select(Order.store_id, Order.order_number, Order.fulfillment_type).where(
            Order.order_number.in_(chunk)
        )
        if store_ids is not None:
            on_stmt = on_stmt.where(Order.store_id.in_(store_ids))
        for sid, onum, ftype in db.execute(on_stmt).all():
            if onum and ftype:
                order_num_fulfill.setdefault((sid, onum), set()).add(
                    ftype.value if hasattr(ftype, "value") else str(ftype)
                )

        es_stmt = (
            select(FinanceTransaction.store_id, FinanceTransaction.posting_number)
            .where(
                FinanceTransaction.accrual_date < start_d,
                FinanceTransaction.category == "sale",
                FinanceTransaction.amount_original > 0,
                FinanceTransaction.is_store_level.is_(False),
                FinanceTransaction.posting_number.in_(chunk),
            )
            .distinct()
        )
        if store_ids is not None:
            es_stmt = es_stmt.where(FinanceTransaction.store_id.in_(store_ids))
        for sid, pnum in db.execute(es_stmt).all():
            if pnum:
                earlier_sale_keys.add((sid, pnum))

        ec_stmt = (
            select(CogsEntry.store_id, CogsEntry.posting_number)
            .where(
                CogsEntry.recognition_month < period_month,
                CogsEntry.entry_kind == CogsEntryKind.sale_recognition,
                CogsEntry.posting_number.in_(chunk),
            )
            .distinct()
        )
        if store_ids is not None:
            ec_stmt = ec_stmt.where(CogsEntry.store_id.in_(store_ids))
        for sid, pnum in db.execute(ec_stmt).all():
            earlier_cogs_keys.add((sid, pnum))

    cogs_by_key: dict[tuple[str, str], list[dict]] = {}
    for c in cogs_entries:
        cogs_by_key.setdefault((c["store_id"], c["posting_number"]), []).append(c)

    sorted_keys = sorted(grouped.keys(), key=lambda k: (store_names.get(k[0], k[0]), k[1]))
    for key in sorted_keys:
        sid, pnum = key
        group_txs = grouped[key]
        order = order_map.get(key)
        if order is not None:
            fulfill_label = order.fulfillment_type.value
        else:
            ftypes = order_num_fulfill.get(key, set())
            fulfill_label = next(iter(ftypes)) if len(ftypes) == 1 else ("/".join(sorted(ftypes)) if ftypes else "—")

        sales_rub = Decimal("0")
        neg_sales_rub = Decimal("0")
        commission_rub = Decimal("0")
        acquiring_rub = Decimal("0")
        logistics_rub = Decimal("0")
        elec_contract_rub = Decimal("0")
        refund_other_rub = Decimal("0")
        has_pos_sale = False
        has_neg_sale = False
        has_return_cancel = False
        currency = "RUB"

        for tx in group_txs:
            amt = Decimal(tx.amount_original)
            if tx.currency:
                currency = tx.currency.upper()
            cat = tx.category
            if cat == "sale":
                if amt > 0:
                    sales_rub += amt
                    has_pos_sale = True
                elif amt < 0:
                    neg_sales_rub += amt
                    refund_other_rub += amt
                    has_neg_sale = True
            elif cat == "commission":
                commission_rub += amt
            elif cat == "acquiring":
                acquiring_rub += amt
            elif cat == "logistics":
                logistics_rub += amt
            elif cat in ("electronic_service", "contract_conclusion"):
                elec_contract_rub += amt
            elif cat == "return_or_cancel":
                refund_other_rub += amt
                has_return_cancel = True
            else:
                refund_other_rub += amt

        fees_total_rub = commission_rub + acquiring_rub + logistics_rub + elec_contract_rub + refund_other_rub
        net_rub = sales_rub + fees_total_rub
        if currency == "CNY":
            net_cny = q_money(net_rub)
        elif fx_rate and fx_rate > 0:
            net_cny = q_money(net_rub / fx_rate)
        else:
            net_cny = None

        nature = _classify_order_accrual_nature(
            has_pos_sale=has_pos_sale,
            has_neg_sale=has_neg_sale,
            has_return_cancel=has_return_cancel,
            sales_rub=sales_rub,
            neg_sales_rub=neg_sales_rub,
            had_earlier_sale=(key in earlier_sale_keys),
            order=order,
        )

        # Procurement cost (CNY): prefer period COGS vouchers; fallback to snapshot only for sale orders without voucher
        notes: list[str] = []
        cogs_cny: Decimal | None = None
        key_cogs = cogs_by_key.get(key, [])
        if key_cogs:
            if any(
                (c["status"].value if hasattr(c["status"], "value") else str(c["status"])) != CogsStatus.locked.value
                or c["total_cost_cny"] is None
                for c in key_cogs
            ):
                notes.append("缺SKU成本")
            else:
                cogs_cny = sum((Decimal(c["total_cost_cny"]) for c in key_cogs), Decimal("0"))
        elif has_pos_sale and key not in earlier_cogs_keys:
            snap = order.profit_snapshot if order else None
            if snap is not None and snap.purchase_cost_cny is not None:
                cogs_cny = Decimal(snap.purchase_cost_cny)
            else:
                notes.append("缺SKU成本")

        if net_cny is None:
            notes.append("缺折算汇率")
            direct_profit_cny: Decimal | None = None
        elif cogs_cny is not None:
            direct_profit_cny = q_money(net_cny - cogs_cny)
        elif nature in ("销售前置费用", "售后调整"):
            direct_profit_cny = net_cny
        elif nature == "取消退回流水" and not key_cogs:
            direct_profit_cny = net_cny
        else:
            direct_profit_cny = None

        if order is None and not order_num_fulfill.get(key):
            notes.append("未匹配订单主档")

        ws.append([
            pnum,
            nature,
            store_names.get(sid, sid),
            fulfill_label,
            float(q_money(sales_rub) or 0),
            float(q_money(commission_rub) or 0),
            float(q_money(acquiring_rub) or 0),
            float(q_money(logistics_rub) or 0),
            float(q_money(elec_contract_rub) or 0),
            float(q_money(refund_other_rub) or 0),
            float(q_money(fees_total_rub) or 0),
            float(q_money(net_rub) or 0),
            float(net_cny) if net_cny is not None else None,
            float(cogs_cny) if cogs_cny is not None else None,
            float(direct_profit_cny) if direct_profit_cny is not None else None,
            "、".join(notes),
        ])

    style_financial_sheet(
        ws,
        header_row=1,
        freeze_panes="D2",
        auto_filter=True,
        center_cols={4},
        numeric_cols={5, 6, 7, 8, 9, 10, 11, 12},
        currency_cols={13, 14, 15},
    )


_EXPORT_GROUP_ORDER: list[tuple[str, str]] = [
    ("sales", "销售收入"),
    ("commission", "平台佣金"),
    ("delivery_services", "配送服务"),
    ("promotion_and_ads", "推广和广告"),
    ("partner_services", "合作伙伴服务"),
    ("fines", "罚款"),
    ("other_accruals", "其他应计项目"),
]
_EXPORT_GROUP_ZH: dict[str, str] = dict(_EXPORT_GROUP_ORDER)
_COGS_KIND_ZH: dict[str, str] = {
    "sale_recognition": "销售扣减",
    "return_reversal": "退货冲回",
    "cost_adjustment": "成本调整",
}
_COGS_STATUS_ZH: dict[str, str] = {
    "locked": "已锁定",
    "pending_cost": "待补成本",
}
_FX_SOURCE_ZH: dict[str, str] = {
    "weighted_payout": "按实际到账加权计算",
    "reference_rate": "按参考汇率暂估",
    "missing": "缺失，请补录",
}


def _to_float_or_none(val: object) -> float | None:
    if val is None or val == "":
        return None
    return float(Decimal(str(val)))


def _classify_tx_for_export(tx: FinanceTransaction) -> tuple[str, str, str]:
    """Return (group_key, label_zh, scope_zh) for settlement workbook export."""
    scope_zh = "店铺级" if tx.is_store_level else "订单级"
    if tx.category == "sale":
        label_zh = "退货销售冲回" if Decimal(tx.amount_original) < 0 else "商品销售收入"
        return "sales", label_zh, scope_zh
    classified = classify_accrual_operation(tx.operation_type, tx.operation_name, tx.category)
    return classified.bucket, classified.label_zh, scope_zh


def export_settlement_workbook(
    db: Session,
    period_month: str,
    store_id: str | None = None,
    *,
    store_ids: list[str] | None = None,
) -> bytes:
    """Export 5-sheet formatted Excel workbook for monthly settlement reconciliation."""
    target_ids = _target_store_ids(store_id, store_ids)
    data = build_monthly_settlement(db, period_month, store_id, store_ids=target_ids)
    start_d, end_d = month_to_date_range(period_month)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    tx_stmt = select(FinanceTransaction).where(
        FinanceTransaction.accrual_date >= start_d,
        FinanceTransaction.accrual_date <= end_d,
    )
    if target_ids is not None:
        tx_stmt = tx_stmt.where(FinanceTransaction.store_id.in_(target_ids))
    txs = list(db.scalars(tx_stmt.order_by(FinanceTransaction.accrual_date.desc())).all())

    wb = Workbook()
    # Sheet 1: Simple, plain-Chinese executive summary (4 columns, no redundant category column)
    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "月度结算汇总"
    orig_curr = data.get("accrual_currency") or "RUB"
    if store_id:
        store_label = store_names.get(store_id, store_id)
    elif target_ids is not None:
        store_label = "全部授权店铺"
    else:
        store_label = "全部店铺"
    fx_source_zh = _FX_SOURCE_ZH.get(data["fx_rate_source"], data["fx_rate_source"])
    payout_detail = next((c["detail"] for c in data.get("checklist", []) if c.get("key") == "payout"), "")
    net_orig_dec = (
        Decimal(data["order_sales_original"])
        - Decimal(data["order_fees_original"])
        - Decimal(data["store_fees_original"])
    )
    pending_sales_note = (
        "已全部核算成本"
        if Decimal(data["pending_cost_sales_cny"]) == 0
        else f"待补成本销售额 ¥{data['pending_cost_sales_cny']}"
    )
    ws1.append(["指标", "数值", "币种 / 单位", "说明"])
    summary_rows: list[tuple[str, object, str, str, str | None]] = [
        (
            "账期",
            f"{period_month}（{start_d.isoformat()} 至 {end_d.isoformat()}）",
            "莫斯科时间",
            "已关账" if data["is_locked"] else "未关账",
            None,
        ),
        ("店铺", store_label, "", "", None),
        (
            "回款汇率",
            _to_float_or_none(data["fx_rate_used"]),
            f"1 CNY = ? {orig_curr}",
            fx_source_zh,
            "0.000000",
        ),
        (
            "订单销售额",
            _to_float_or_none(data["order_sales_original"]),
            orig_curr,
            "含退货冲回",
            "#,##0.00;[RED]-#,##0.00;-",
        ),
        (
            "订单平台扣费",
            _to_float_or_none(data["order_fees_original"]),
            orig_curr,
            "佣金、物流、收单等",
            "#,##0.00;[RED]-#,##0.00;-",
        ),
        (
            "店铺广告与订阅",
            _to_float_or_none(data["store_fees_original"]),
            orig_curr,
            "广告、会员订阅等店铺费用",
            "#,##0.00;[RED]-#,##0.00;-",
        ),
        (
            "平台净结算（原币）",
            float(net_orig_dec),
            orig_curr,
            "销售额 − 订单扣费 − 店铺费用",
            "#,##0.00;[RED]-#,##0.00;-",
        ),
        (
            "平台净结算（人民币）",
            _to_float_or_none(data["net_accrual_cny"]),
            "CNY",
            "按回款汇率折算",
            "¥#,##0.00;[RED]-¥#,##0.00;-",
        ),
        (
            "商品采购成本",
            _to_float_or_none(data["accounted_cogs_cny"]),
            "CNY",
            f"成本覆盖率 {data['sales_coverage_pct']}%",
            "¥#,##0.00;[RED]-¥#,##0.00;-",
        ),
        (
            "平台结算净利润",
            _to_float_or_none(data["settlement_net_profit_cny"]),
            "CNY",
            pending_sales_note,
            "¥#,##0.00;[RED]-¥#,##0.00;-",
        ),
        (
            "实际到账回款",
            _to_float_or_none(data["confirmed_payout_cny"]),
            "CNY",
            payout_detail,
            "¥#,##0.00;[RED]-¥#,##0.00;-",
        ),
        (
            "实际到账差额",
            _to_float_or_none(data["fx_payout_diff_cny"]),
            "CNY",
            "实际到账 − 平台净结算",
            "¥#,##0.00;[RED]-¥#,##0.00;-",
        ),
    ]
    for label, val, unit, note, _fmt in summary_rows:
        ws1.append([label, val, unit, note])
    style_financial_sheet(
        ws1,
        header_row=1,
        freeze_panes="A2",
        auto_filter=False,
        center_cols={3},
        numeric_cols={2},
        max_width=52,
    )
    bold_sum_font = Font(name="Microsoft YaHei", size=10, bold=True, color="18181B")
    key_fill = PatternFill(start_color="F2F1EC", end_color="F2F1EC", fill_type="solid")
    for idx, (label, val, _unit, _note, fmt) in enumerate(summary_rows, start=2):
        val_cell = ws1.cell(row=idx, column=2)
        if fmt and val is not None:
            val_cell.number_format = fmt
        elif val is None:
            val_cell.value = "缺失"
        if isinstance(val, str):
            val_cell.alignment = Alignment(horizontal="left", vertical="center")
        if label in {"平台净结算（人民币）", "平台结算净利润", "实际到账差额"}:
            for c_idx in range(1, 5):
                c = ws1.cell(row=idx, column=c_idx)
                c.font = bold_sum_font
                c.fill = key_fill

    # Sheet 2: Order-level Fee & Direct Profit Breakdown
    fx_rate_dec = Decimal(data["fx_rate_used"]) if data["fx_rate_used"] else None
    _append_order_fee_detail_sheet(
        wb,
        db,
        period_month=period_month,
        store_ids=target_ids,
        txs=txs,
        cogs_entries=data["cogs_entries"],
        fx_rate=fx_rate_dec,
        store_names=store_names,
    )

    # Sheet 3: Accrual Category Summary (collapsible outline groups, no repeated group label, no scope column)
    ws_sum = wb.create_sheet("应计分类汇总")
    ws_sum.sheet_properties.outlinePr.summaryBelow = False
    ws_sum.append(["大类", "费用 / 收入项目", "笔数", "原币金额", "折算人民币"])
    agg: dict[tuple[str, str], dict] = {}
    net_accrual_orig = Decimal("0")
    for tx in txs:
        g_key, l_zh, _s_zh = _classify_tx_for_export(tx)
        amt = Decimal(tx.amount_original)
        net_accrual_orig += amt
        bucket_entry = agg.setdefault(
            (g_key, l_zh),
            {"count": 0, "amount_original": Decimal("0")},
        )
        bucket_entry["count"] += 1
        bucket_entry["amount_original"] += amt

    group_header_rows: list[int] = []
    outline_ranges: list[tuple[int, int]] = []
    grand_total_row: int | None = None
    for g_key, g_zh in _EXPORT_GROUP_ORDER:
        items = [
            (l_zh, v["count"], v["amount_original"])
            for (k, l_zh), v in agg.items()
            if k == g_key
        ]
        if not items:
            continue
        items.sort(key=lambda row: abs(row[2]), reverse=True)
        group_count = sum(row[1] for row in items)
        group_orig = sum((row[2] for row in items), Decimal("0"))
        group_cny = q_money(group_orig / fx_rate_dec) if fx_rate_dec else None

        ws_sum.append([
            g_zh,
            f"共 {len(items)} 项",
            group_count,
            float(group_orig),
            float(group_cny) if group_cny is not None else None,
        ])
        group_header_rows.append(ws_sum.max_row)

        child_start = ws_sum.max_row + 1
        for l_zh, cnt, amt_orig in items:
            cny_val = q_money(amt_orig / fx_rate_dec) if fx_rate_dec else None
            ws_sum.append([
                "",
                l_zh,
                cnt,
                float(amt_orig),
                float(cny_val) if cny_val is not None else None,
            ])
        child_end = ws_sum.max_row
        if child_end >= child_start:
            outline_ranges.append((child_start, child_end))

    if txs:
        total_cny = q_money(net_accrual_orig / fx_rate_dec) if fx_rate_dec else None
        ws_sum.append([
            "合计（平台净结算）",
            "",
            len(txs),
            float(net_accrual_orig),
            float(total_cny) if total_cny is not None else None,
        ])
        grand_total_row = ws_sum.max_row

    style_financial_sheet(
        ws_sum,
        header_row=1,
        freeze_panes="A2",
        auto_filter=False,
        center_cols={3},
        numeric_cols={4},
        currency_cols={5},
        max_width=48,
    )
    for child_start, child_end in outline_ranges:
        ws_sum.row_dimensions.group(child_start, child_end, outline_level=1, hidden=False)
    bold_font = Font(name="Microsoft YaHei", size=10, bold=True, color="18181B")
    sub_fill = PatternFill(start_color="F2F1EC", end_color="F2F1EC", fill_type="solid")
    total_fill = PatternFill(start_color="E7E5DF", end_color="E7E5DF", fill_type="solid")
    for r_idx in group_header_rows:
        for c_idx in range(1, 6):
            cell = ws_sum.cell(row=r_idx, column=c_idx)
            cell.font = bold_font
            cell.fill = sub_fill
    if grand_total_row is not None:
        for c_idx in range(1, 6):
            cell = ws_sum.cell(row=grand_total_row, column=c_idx)
            cell.font = bold_font
            cell.fill = total_fill

    # Sheet 5: Accrual Transactions (fully Chinese-mapped, no raw Russian column)
    ws3 = wb.create_sheet("应计收支流水")
    ws3.append(["应计日期", "店铺", "订单号", "所属大类", "应计项目(中文)", "层级", "币种", "原币金额"])
    for tx in txs:
        g_key, l_zh, s_zh = _classify_tx_for_export(tx)
        ws3.append([
            tx.accrual_date.isoformat(),
            store_names.get(tx.store_id, tx.store_id),
            tx.posting_number or "",
            _EXPORT_GROUP_ZH.get(g_key, g_key),
            l_zh,
            s_zh,
            tx.currency,
            float(tx.amount_original),
        ])
    style_financial_sheet(
        ws3,
        header_row=1,
        freeze_panes="A2",
        auto_filter=True,
        center_cols={1, 6, 7},
        numeric_cols={8},
    )

    # Sheet 5: COGS Vouchers (placed last as supporting ledger)
    ws2 = wb.create_sheet("COGS成本凭证")
    ws2.append(["订单号", "SKU", "凭证类型", "数量(带符号)", "锁定单价(CNY)", "成本合计(CNY)", "状态", "说明"])
    for c in data["cogs_entries"]:
        raw_kind = c["entry_kind"].value if hasattr(c["entry_kind"], "value") else str(c["entry_kind"])
        raw_status = c["status"].value if hasattr(c["status"], "value") else str(c["status"])
        ws2.append([
            c["posting_number"],
            c["sku"],
            _COGS_KIND_ZH.get(raw_kind, raw_kind),
            c["quantity_signed"],
            float(c["unit_cost_cny"]) if c["unit_cost_cny"] is not None else None,
            float(c["total_cost_cny"]) if c["total_cost_cny"] is not None else None,
            _COGS_STATUS_ZH.get(raw_status, raw_status),
            c["note"] or "",
        ])
    style_financial_sheet(
        ws2,
        header_row=1,
        freeze_panes="C2",
        auto_filter=True,
        center_cols={3, 4, 7},
        currency_cols={5, 6},
    )

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def list_cogs_entries_paged(
    db: Session,
    *,
    period_month: str,
    store_id: str | None = None,
    store_ids: list[str] | None = None,
    search: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 30,
) -> dict:
    stmt = select(CogsEntry).where(CogsEntry.recognition_month == period_month)
    target_ids = _target_store_ids(store_id, store_ids)
    if target_ids is not None:
        stmt = stmt.where(CogsEntry.store_id.in_(target_ids))
    if status in {"pending_cost", "locked"}:
        stmt = stmt.where(CogsEntry.status == CogsStatus(status))
    if search and search.strip():
        kw = f"%{search.strip()}%"
        stmt = stmt.where(or_(CogsEntry.posting_number.ilike(kw), CogsEntry.sku.ilike(kw)))

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(CogsEntry.status.desc(), CogsEntry.posting_number.asc(), CogsEntry.sku.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [
            {
                "id": c.id,
                "store_id": c.store_id,
                "posting_number": c.posting_number,
                "sku": c.sku,
                "recognition_month": c.recognition_month,
                "entry_kind": c.entry_kind,
                "quantity_signed": c.quantity_signed,
                "unit_cost_cny": dec_str(c.unit_cost_cny) if c.unit_cost_cny is not None else None,
                "total_cost_cny": dec_str(c.total_cost_cny) if c.total_cost_cny is not None else None,
                "status": c.status,
                "note": c.note,
            }
            for c in rows
        ],
        "total": int(total),
        "page": page,
        "page_size": page_size,
    }


def _dec_or_zero(val: object) -> Decimal:
    if val is None or val == "":
        return Decimal("0")
    return Decimal(str(val))


def _parse_iso_date(val: object) -> date | None:
    if not val:
        return None
    s = str(val).strip()
    if "T" in s:
        s = s.split("T", 1)[0]
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def _record_raw_doc(
    db: Session,
    *,
    store_id: str,
    doc_type: str,
    source_endpoint: str,
    business_date: date | None,
    payload: dict,
) -> None:
    raw_str = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    sha = hashlib.sha256(raw_str.encode("utf-8")).hexdigest()
    db.add(
        RawPlatformDocument(
            store_id=store_id,
            doc_type=doc_type,
            source_endpoint=source_endpoint,
            business_date=business_date,
            content_sha256=sha,
            payload_text=raw_str,
        )
    )


async def sync_settlement_from_platform(
    db: Session,
    store: Store,
    period_month: str,
) -> dict:
    """Fetch cash-flow statements, payout balances, and formal realization report via HTTP, then commit cleanly."""
    start_d, end_d = month_to_date_range(period_month)
    api = LotmiSellerApi(store)
    warnings: list[str] = []

    cf_payload: dict | None = None
    try:
        cf_payload = await api.list_cash_flow_statements(start_d, end_d)
    except PlatformApiError as exc:
        warnings.append(f"现金流账单同步跳过：{exc}")

    # Query half-month windows (or statement windows) + next month's 1..19 window (for 16..end settlement)
    windows: list[tuple[date, date]] = []
    if cf_payload and cf_payload.get("cash_flows"):
        for cf in cf_payload["cash_flows"]:
            p = cf.get("period") or {}
            pb = _parse_iso_date(p.get("begin"))
            pe = _parse_iso_date(p.get("end"))
            if pb and pe and pb <= pe:
                windows.append((pb, pe))
    if not windows:
        mid_d = date(start_d.year, start_d.month, 15)
        windows = [(start_d, mid_d), (mid_d + timedelta(days=1), end_d)]
    next_month_start = end_d + timedelta(days=1)
    windows.append((next_month_start, next_month_start + timedelta(days=18)))

    payout_hits: list[tuple[date, Decimal, dict]] = []
    for w_start, w_end in windows:
        try:
            p_date, p_amt, bal_raw = await api.find_payout_in_window(w_start, w_end)
            if p_date and p_amt > 0:
                payout_hits.append((p_date, p_amt, bal_raw))
        except PlatformApiError as exc:
            warnings.append(f"余额划款查询 ({w_start}~{w_end}) 跳过：{exc}")

    realization_payload: dict | None = None
    try:
        year_i, month_i = (int(x) for x in period_month.split("-"))
        realization_payload = await api.fetch_realization_report(
            year_i, month_i, contract_currency=store.contract_currency or "RUB"
        )
    except PlatformApiError as exc:
        warnings.append(f"正式月报同步跳过：{exc}")

    # Short DB transaction after all external HTTP calls finish
    statements_synced = 0
    if cf_payload:
        _record_raw_doc(
            db,
            store_id=store.id,
            doc_type="cash_flow_statement",
            source_endpoint="/v1/finance/cash-flow-statement/list",
            business_date=end_d,
            payload=cf_payload,
        )
        details_by_period: dict[tuple[date, date], dict] = {}
        for det in cf_payload.get("details", []):
            dp = det.get("period") or {}
            dpb = _parse_iso_date(dp.get("begin"))
            dpe = _parse_iso_date(dp.get("end"))
            if dpb and dpe:
                details_by_period[(dpb, dpe)] = det

        for cf in cf_payload.get("cash_flows", []):
            p = cf.get("period") or {}
            pb = _parse_iso_date(p.get("begin"))
            pe = _parse_iso_date(p.get("end"))
            if not pb or not pe:
                continue
            det = details_by_period.get((pb, pe)) or {}
            curr = str(cf.get("currency_code") or store.contract_currency or "RUB").upper()
            begin_bal = _dec_or_zero(
                cf.get("begin_balance_amount")
                if cf.get("begin_balance_amount") is not None
                else det.get("begin_balance_amount")
            )
            end_bal = _dec_or_zero(
                cf.get("end_balance_amount")
                if cf.get("end_balance_amount") is not None
                else det.get("end_balance_amount")
            )
            payout_amt = abs(_dec_or_zero(cf.get("money_transfer")))
            if payout_amt == 0 and isinstance(det.get("payments"), list):
                payout_amt = sum(
                    (abs(_dec_or_zero(item.get("payment"))) for item in det["payments"] if isinstance(item, dict)),
                    Decimal("0"),
                )
            if payout_amt == 0:
                payout_amt = sum(
                    (amt for pd, amt, _ in payout_hits if pb <= pd <= pe),
                    Decimal("0"),
                )
            if cf.get("accrued_amount") is not None:
                accrued_amt = _dec_or_zero(cf.get("accrued_amount"))
            else:
                accrued_amt = (
                    _dec_or_zero(cf.get("orders_amount"))
                    + _dec_or_zero(cf.get("returns_amount"))
                    + _dec_or_zero(cf.get("commission_amount"))
                    + _dec_or_zero(cf.get("services_amount"))
                    + _dec_or_zero(cf.get("item_services_amount"))
                    + _dec_or_zero(cf.get("item_delivery_and_return_amount"))
                    + _dec_or_zero(cf.get("compensation_amount"))
                )
            diff = q_money((begin_bal + accrued_amt - payout_amt) - end_bal) or Decimal("0")
            existing_st = db.scalar(
                select(SettlementStatement).where(
                    SettlementStatement.store_id == store.id,
                    SettlementStatement.period_begin == pb,
                    SettlementStatement.period_end == pe,
                    SettlementStatement.currency == curr,
                )
            )
            if existing_st:
                existing_st.begin_balance = begin_bal
                existing_st.accrued_amount = accrued_amt
                existing_st.payout_amount = payout_amt
                existing_st.end_balance = end_bal
                existing_st.reconciliation_diff = diff
                existing_st.source = "ozon_cash_flow"
            else:
                db.add(
                    SettlementStatement(
                        store_id=store.id,
                        period_begin=pb,
                        period_end=pe,
                        currency=curr,
                        begin_balance=begin_bal,
                        accrued_amount=accrued_amt,
                        payout_amount=payout_amt,
                        end_balance=end_bal,
                        reconciliation_diff=diff,
                        source="ozon_cash_flow",
                    )
                )
            statements_synced += 1

    payouts_synced = 0
    seen_payout_idems: set[str] = set()
    for p_date, p_amt, bal_raw in payout_hits:
        curr_payout = extract_balance_payment_currency(bal_raw, default="RUB")
        idem = f"ozon-payout:{store.id}:{p_date.isoformat()}:{curr_payout}:{q_money(p_amt)}"
        if idem in seen_payout_idems:
            continue
        seen_payout_idems.add(idem)
        _record_raw_doc(
            db,
            store_id=store.id,
            doc_type="finance_balance",
            source_endpoint="/v1/finance/balance",
            business_date=p_date,
            payload=bal_raw,
        )
        existing_p = db.scalar(select(PayoutRecord).where(PayoutRecord.idempotency_key == idem))
        if not existing_p:
            # Repair legacy ozon_balance record if previously keyed under wrong currency
            existing_p = db.scalar(
                select(PayoutRecord).where(
                    PayoutRecord.store_id == store.id,
                    PayoutRecord.payout_date == p_date,
                    PayoutRecord.amount_original == p_amt,
                    PayoutRecord.source == "ozon_balance",
                )
            )
        if existing_p:
            # Preserve manually entered confirmed_cny and settlement_month
            existing_p.currency = curr_payout
            existing_p.idempotency_key = idem
            existing_p.amount_original = p_amt
            if not existing_p.settlement_month:
                existing_p.settlement_month = _default_settlement_month_for_payout(p_date)
        else:
            db.add(
                PayoutRecord(
                    store_id=store.id,
                    payout_date=p_date,
                    settlement_month=_default_settlement_month_for_payout(p_date),
                    currency=curr_payout,
                    amount_original=p_amt,
                    confirmed_cny=None,
                    idempotency_key=idem,
                    source="ozon_balance",
                )
            )
        payouts_synced += 1

    realization_lines_synced = 0
    if realization_payload and realization_payload.get("rows"):
        _record_raw_doc(
            db,
            store_id=store.id,
            doc_type="realization_report",
            source_endpoint="/v1/report/finance/realization",
            business_date=end_d,
            payload=realization_payload,
        )
        agg_lines: dict[tuple[str, str], dict] = {}
        rl_curr = str(realization_payload.get("currency") or "RUB").upper()
        for r in realization_payload["rows"]:
            pno = str(r.get("posting_number") or "").strip()
            rno = str(r.get("report_number") or period_month).strip()
            if not pno:
                continue
            key = (rno, pno)
            item = agg_lines.get(key)
            if item is None:
                item = {
                    "sold_qty": 0,
                    "returned_qty": 0,
                    "seller_price": Decimal("0"),
                    "net_accrual": Decimal("0"),
                }
                agg_lines[key] = item
            item["sold_qty"] += int(r.get("sold_qty") or 0)
            item["returned_qty"] += int(r.get("returned_qty") or 0)
            item["seller_price"] += _dec_or_zero(r.get("seller_price"))
            item["net_accrual"] += _dec_or_zero(r.get("net_accrual"))

        for (rno, pno), vals in agg_lines.items():
            existing_rl = db.scalar(
                select(RealizationReportLine).where(
                    RealizationReportLine.store_id == store.id,
                    RealizationReportLine.period_month == period_month,
                    RealizationReportLine.report_number == rno,
                    RealizationReportLine.posting_number == pno,
                )
            )
            if existing_rl:
                existing_rl.currency = rl_curr
                existing_rl.sold_qty = vals["sold_qty"]
                existing_rl.returned_qty = vals["returned_qty"]
                existing_rl.seller_price = vals["seller_price"]
                existing_rl.net_accrual = vals["net_accrual"]
            else:
                db.add(
                    RealizationReportLine(
                        store_id=store.id,
                        period_month=period_month,
                        report_number=rno,
                        posting_number=pno,
                        currency=rl_curr,
                        sold_qty=vals["sold_qty"],
                        returned_qty=vals["returned_qty"],
                        seller_price=vals["seller_price"],
                        net_accrual=vals["net_accrual"],
                    )
                )
            realization_lines_synced += 1

    return {
        "store_id": store.id,
        "period_month": period_month,
        "statements_synced": statements_synced,
        "payouts_synced": payouts_synced,
        "realization_lines_synced": realization_lines_synced,
        "warnings": warnings,
    }


def _default_settlement_month_for_payout(anchor_date: date) -> str:
    """Ozon semi-monthly payout rule: <= 18th settles previous month's 2nd half; >= 19th settles current month's 1st half."""
    if anchor_date.day <= 18:
        prev_last = anchor_date.replace(day=1) - timedelta(days=1)
        return prev_last.strftime("%Y-%m")
    return anchor_date.strftime("%Y-%m")


def _parse_payment_date_cell(val: object) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val or "").strip()
    if not s or s in {"—", "-", "null", "None"}:
        return None
    for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None


def _parse_cny_amount_cell(val: object) -> Decimal | None:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float, Decimal)):
        try:
            d = Decimal(str(val))
            return q_money(d) if d.is_finite() and d > 0 else None
        except InvalidOperation:
            return None
    cleaned = re.sub(r"[^\d.\-]", "", str(val).replace(",", ""))
    if not cleaned:
        return None
    try:
        d = Decimal(cleaned)
        return q_money(d) if d.is_finite() and d > 0 else None
    except InvalidOperation:
        return None


async def import_ozon_payments_xlsx(
    db: Session,
    store: Store,
    content: bytes,
    filename: str = "payments.xlsx",
) -> dict:
    """Parse Ozon Seller Portal 'Finance -> Payments' XLSX, auto-fetch missing payout RUB amounts via /v1/finance/balance, and match confirmed_cny + settlement_month."""
    store_id = store.id
    if not content.startswith(b"PK"):
        raise AppError("仅支持标准 .xlsx 付款导出文件", status_code=400, code="INVALID_XLSX")

    wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    try:
        ws = wb["Payments"] if "Payments" in wb.sheetnames else wb.worksheets[0]
        rows = list(ws.iter_rows(values_only=True))
    finally:
        wb.close()

    header_idx: int | None = None
    col_map: dict[str, int] = {}
    for idx, row in enumerate(rows[:20]):
        normalized = [str(c or "").strip().lower() for c in row]
        amt_col = next((i for i, h in enumerate(normalized) if "amount" in h and "cny" in h), None)
        if amt_col is None:
            amt_col = next((i for i, h in enumerate(normalized) if h in {"amount", "сумма", "金额"}), None)
        transfer_col = next((i for i, h in enumerate(normalized) if "date of payment transfer" in h or "дата перечисления" in h), None)
        planned_col = next((i for i, h in enumerate(normalized) if "planned payment date" in h or "плановая дата" in h), None)
        status_col = next((i for i, h in enumerate(normalized) if "payment status" in h or "статус" in h), None)
        if amt_col is not None and (transfer_col is not None or planned_col is not None):
            header_idx = idx
            col_map = {
                "amount": amt_col,
                "transfer": transfer_col if transfer_col is not None else -1,
                "planned": planned_col if planned_col is not None else -1,
                "status": status_col if status_col is not None else -1,
            }
            break

    if header_idx is None:
        raise AppError("未识别到 Ozon 付款表头（需要 Amount, CNY 与 Date of payment transfer 列）", status_code=400, code="UNRECOGNIZED_PAYMENTS_XLSX")

    parsed_items: list[tuple[date, date | None, Decimal]] = []
    for row in rows[header_idx + 1 :]:
        if all(c is None for c in row):
            continue
        if col_map["status"] >= 0:
            st_val = str(row[col_map["status"]] or "").strip().lower()
            if st_val and st_val not in {"paid", "выплачено", "已付款", "completed"}:
                continue
        cny_amt = _parse_cny_amount_cell(row[col_map["amount"]] if col_map["amount"] < len(row) else None)
        if not cny_amt or cny_amt <= 0:
            continue
        t_date = _parse_payment_date_cell(row[col_map["transfer"]] if 0 <= col_map["transfer"] < len(row) else None)
        p_date = _parse_payment_date_cell(row[col_map["planned"]] if 0 <= col_map["planned"] < len(row) else None)
        if not t_date:
            t_date = p_date
        if not t_date:
            continue
        parsed_items.append((t_date, p_date, cny_amt))

    # Layer 1 immutable evidence archive
    db.add(
        RawPlatformDocument(
            store_id=store_id,
            doc_type="ozon_payments_xlsx",
            source_endpoint=f"upload:{filename}",
            business_date=max((d for d, _, _ in parsed_items), default=None),
            content_sha256=hashlib.sha256(content).hexdigest(),
            payload_text=json.dumps(
                [
                    {
                        "transfer_date": d.isoformat(),
                        "planned_date": pd.isoformat() if pd else None,
                        "cny": str(a),
                    }
                    for d, pd, a in parsed_items
                ],
                ensure_ascii=False,
            ),
        )
    )

    store_payouts = db.scalars(
        select(PayoutRecord)
        .where(PayoutRecord.store_id == store_id)
        .order_by(PayoutRecord.payout_date.desc(), PayoutRecord.amount_original.desc())
    ).all()

    by_date: dict[date, list[PayoutRecord]] = {}
    for p in store_payouts:
        by_date.setdefault(p.payout_date, []).append(p)

    # Identify dates in XLSX that have fewer local PayoutRecords than XLSX rows
    xlsx_by_date: dict[date, list[tuple[date, date | None, Decimal]]] = {}
    for item in parsed_items:
        xlsx_by_date.setdefault(item[0], []).append(item)

    missing_dates = [
        d for d, items_on_day in xlsx_by_date.items() if len(by_date.get(d, [])) < len(items_on_day)
    ]

    # Auto-fetch single-day payout original amounts from /v1/finance/balance before DB writes
    fetched_balances: dict[date, tuple[Decimal, str, dict]] = {}
    if missing_dates:
        api = LotmiSellerApi(store)
        for m_date in sorted(missing_dates):
            try:
                bal_raw = await api.get_finance_balance(m_date, m_date)
                paid_amt = abs(extract_balance_payment_total(bal_raw))
                if paid_amt > 0:
                    curr = extract_balance_payment_currency(bal_raw, default="RUB")
                    fetched_balances[m_date] = (paid_amt, curr, bal_raw)
            except PlatformApiError:
                continue

    # Materialize missing PayoutRecords for newly fetched dates (splitting proportionally if multiple transfers on same day)
    for m_date, (day_orig_total, curr, bal_raw) in fetched_balances.items():
        if by_date.get(m_date):
            continue
        _record_raw_doc(
            db,
            store_id=store_id,
            doc_type="finance_balance",
            source_endpoint="/v1/finance/balance",
            business_date=m_date,
            payload=bal_raw,
        )
        day_rows = xlsx_by_date[m_date]
        day_cny_total = sum((x[2] for x in day_rows), Decimal("0"))
        remaining_orig = day_orig_total
        for idx_r, (_, p_date, cny_amt) in enumerate(day_rows):
            if idx_r == len(day_rows) - 1 or day_cny_total <= 0:
                part_orig = q_money(remaining_orig) or Decimal("0.01")
            else:
                part_orig = q_money(day_orig_total * cny_amt / day_cny_total) or Decimal("0.01")
                remaining_orig -= part_orig
            inferred_month = _default_settlement_month_for_payout(p_date or m_date)
            idem = f"ozon-payout:{store_id}:{m_date.isoformat()}:{curr}:{part_orig}:{idx_r}"
            new_p = PayoutRecord(
                store_id=store_id,
                payout_date=m_date,
                settlement_month=inferred_month,
                currency=curr,
                amount_original=part_orig,
                confirmed_cny=cny_amt,
                idempotency_key=idem,
                source="ozon_balance",
            )
            db.add(new_p)
            by_date.setdefault(m_date, []).append(new_p)

    used_ids: set[str] = set()
    matched_count = 0
    updated_count = 0
    unmatched_items: list[str] = []

    for t_date, p_date, cny_amt in parsed_items:
        candidates = [p for p in by_date.get(t_date, []) if p.id not in used_ids]
        if not candidates:
            unmatched_items.append(f"{t_date.isoformat()} (¥{cny_amt})")
            continue
        # Prefer unconfirmed record first
        candidates.sort(key=lambda p: (0 if p.confirmed_cny is None else 1))
        target = candidates[0]
        used_ids.add(target.id)
        matched_count += 1
        inferred_month = _default_settlement_month_for_payout(p_date or t_date)
        changed = False
        if target.confirmed_cny != cny_amt:
            target.confirmed_cny = cny_amt
            changed = True
        if target.settlement_month != inferred_month:
            target.settlement_month = inferred_month
            changed = True
        if changed:
            updated_count += 1

    return {
        "store_id": store_id,
        "total_paid_rows": len(parsed_items),
        "matched_count": matched_count,
        "updated_count": updated_count,
        "unmatched_items": unmatched_items,
    }
