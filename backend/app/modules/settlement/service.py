import io
from decimal import Decimal

from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.decimal_utils import dec_str, q_money, q_rate
from app.core.time_utils import month_to_date_range
from app.modules.costs.service import find_effective_cost
from app.modules.orders.models import FinanceTransaction, Order
from app.modules.rates.models import RatePurpose
from app.modules.rates.service import find_effective_rate
from app.modules.stores.models import Store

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


def compute_weighted_payout_rate(
    db: Session,
    store_id: str | None,
    period_month: str,
    currency: str = "RUB",
) -> tuple[Decimal | None, str, bool]:
    """Return (rate_to_rub, source, is_estimated). 1 CNY = rate_to_rub RUB."""
    start_d, end_d = month_to_date_range(period_month)
    curr = currency.upper()
    if curr == "CNY":
        return Decimal("1"), "identity", False

    stmt = select(PayoutRecord).where(
        PayoutRecord.payout_date >= start_d,
        PayoutRecord.payout_date <= end_d,
        PayoutRecord.currency == curr,
        PayoutRecord.confirmed_cny.is_not(None),
    )
    if store_id:
        stmt = stmt.where(PayoutRecord.store_id == store_id)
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


def build_monthly_settlement(db: Session, period_month: str, store_id: str | None = None) -> dict:
    start_d, end_d = month_to_date_range(period_month)
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    tx_stmt = select(FinanceTransaction).where(
        FinanceTransaction.accrual_date >= start_d,
        FinanceTransaction.accrual_date <= end_d,
    )
    if store_id:
        tx_stmt = tx_stmt.where(FinanceTransaction.store_id == store_id)
    txs = db.scalars(tx_stmt).all()

    order_sales = Decimal("0")
    order_fees = Decimal("0")
    store_fees = Decimal("0")
    posting_sales: dict[str, Decimal] = {}

    for tx in txs:
        amt = Decimal(tx.amount_original)
        if tx.is_store_level:
            store_fees += -amt
        elif tx.category == "sale":
            order_sales += amt
            if tx.posting_number:
                posting_sales[tx.posting_number] = posting_sales.get(tx.posting_number, Decimal("0")) + amt
        else:
            order_fees += -amt

    net_accrual_orig = q_money(order_sales - order_fees - store_fees) or Decimal("0")
    fx_rate, fx_source, is_est_rate = compute_weighted_payout_rate(db, store_id, period_month, "RUB")
    net_accrual_cny = q_money(net_accrual_orig / fx_rate) if (fx_rate and fx_rate > 0) else None

    # COGS vouchers
    cogs_stmt = select(CogsEntry).where(CogsEntry.recognition_month == period_month)
    if store_id:
        cogs_stmt = cogs_stmt.where(CogsEntry.store_id == store_id)
    cogs_rows = db.scalars(cogs_stmt.order_by(CogsEntry.status.desc(), CogsEntry.posting_number.asc())).all()

    accounted_cogs = Decimal("0")
    locked_cnt = 0
    pending_cnt = 0
    pending_postings: set[str] = set()
    for c in cogs_rows:
        if c.status == CogsStatus.locked and c.total_cost_cny is not None:
            accounted_cogs += Decimal(c.total_cost_cny)
            locked_cnt += 1
        else:
            pending_cnt += 1
            pending_postings.add(c.posting_number)

    total_cogs_cnt = len(cogs_rows)
    order_cov = (
        f"{(locked_cnt / total_cogs_cnt * 100):.1f}" if total_cogs_cnt > 0 else "100.0"
    )
    pending_sales_orig = sum((posting_sales.get(p, Decimal("0")) for p in pending_postings), Decimal("0"))
    pending_sales_cny = q_money(pending_sales_orig / fx_rate) if (fx_rate and fx_rate > 0) else Decimal("0")
    sales_cov = (
        f"{(max(Decimal('0'), order_sales - pending_sales_orig) / order_sales * 100):.1f}"
        if order_sales > 0
        else "100.0"
    )

    settlement_net_profit = (
        q_money(net_accrual_cny - accounted_cogs) if net_accrual_cny is not None else None
    )

    # Confirmed payouts in month + FX/Payout diff
    p_stmt = select(PayoutRecord).where(
        PayoutRecord.payout_date >= start_d,
        PayoutRecord.payout_date <= end_d,
        PayoutRecord.confirmed_cny.is_not(None),
    )
    if store_id:
        p_stmt = p_stmt.where(PayoutRecord.store_id == store_id)
    payouts = db.scalars(p_stmt).all()
    confirmed_payout_cny = sum((Decimal(p.confirmed_cny) for p in payouts if p.confirmed_cny), Decimal("0"))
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
    if store_id:
        st_stmt = st_stmt.where(SettlementStatement.store_id == store_id)
    statements = db.scalars(st_stmt.order_by(SettlementStatement.period_begin.desc())).all()

    # Realization formal report diff
    rl_stmt = select(RealizationReportLine).where(RealizationReportLine.period_month == period_month)
    if store_id:
        rl_stmt = rl_stmt.where(RealizationReportLine.store_id == store_id)
    rl_rows = db.scalars(rl_stmt).all()
    realization_diff = None
    if rl_rows:
        rl_total = sum((Decimal(r.net_accrual) for r in rl_rows), Decimal("0"))
        order_net = order_sales - order_fees
        realization_diff = {
            "report_line_count": len(rl_rows),
            "realization_net_total": dec_str(rl_total) or "0.00",
            "accrual_order_net_total": dec_str(order_net) or "0.00",
            "diff_amount": dec_str(rl_total - order_net) or "0.00",
            "currency": rl_rows[0].currency,
        }

    locked = is_period_locked(db, store_id, period_month) if store_id else False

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


def export_settlement_workbook(db: Session, period_month: str, store_id: str | None = None) -> bytes:
    """Export 3-sheet formatted Excel workbook for monthly settlement reconciliation."""
    data = build_monthly_settlement(db, period_month, store_id)
    start_d, end_d = month_to_date_range(period_month)

    wb = Workbook()
    # Sheet 1: Summary
    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "月度结算汇总"
    ws1.append(["指标", "数值", "说明"])
    ws1.append(["结算月份", period_month, "已关账锁定" if data["is_locked"] else "未关账"])
    ws1.append(["折算汇率 (1 CNY = ? RUB)", data["fx_rate_used"] or "缺失", data["fx_rate_source"]])
    ws1.append(["订单销售应计 (原币)", data["order_sales_original"], ""])
    ws1.append(["订单级平台费用 (原币)", data["order_fees_original"], ""])
    ws1.append(["店铺级费用/广告 (原币)", data["store_fees_original"], ""])
    ws1.append(["应计净额 (CNY)", data["net_accrual_cny"] or "缺失", ""])
    ws1.append(["已核算 COGS 成本 (CNY)", data["accounted_cogs_cny"], f"覆盖率 {data['order_coverage_pct']}% / 销售额覆盖 {data['sales_coverage_pct']}%"])
    ws1.append(["已核算平台结算净利 (CNY)", data["settlement_net_profit_cny"] or "缺失", f"待补成本销售额 ¥{data['pending_cost_sales_cny']}"])
    ws1.append(["本月已确认实际回款 (CNY)", data["confirmed_payout_cny"], ""])
    ws1.append(["汇兑与实付差额 (CNY)", data["fx_payout_diff_cny"] or "—", "实际回款 CNY − 应计折算净额 CNY"])

    # Sheet 2: COGS Vouchers
    ws2 = wb.create_sheet("COGS成本凭证")
    ws2.append(["订单号", "SKU", "凭证类型", "数量(带符号)", "锁定单价(CNY)", "成本合计(CNY)", "状态", "说明"])
    for c in data["cogs_entries"]:
        ws2.append([
            c["posting_number"],
            c["sku"],
            c["entry_kind"].value if hasattr(c["entry_kind"], "value") else str(c["entry_kind"]),
            c["quantity_signed"],
            c["unit_cost_cny"] or "",
            c["total_cost_cny"] or "",
            c["status"].value if hasattr(c["status"], "value") else str(c["status"]),
            c["note"] or "",
        ])

    # Sheet 3: Accrual Transactions
    ws3 = wb.create_sheet("应计收支流水")
    ws3.append(["应计日期", "订单号", "分类", "店铺级", "平台操作名", "币种", "原币金额"])
    tx_stmt = select(FinanceTransaction).where(
        FinanceTransaction.accrual_date >= start_d,
        FinanceTransaction.accrual_date <= end_d,
    )
    if store_id:
        tx_stmt = tx_stmt.where(FinanceTransaction.store_id == store_id)
    for tx in db.scalars(tx_stmt.order_by(FinanceTransaction.accrual_date.desc())).all():
        ws3.append([
            tx.accrual_date.isoformat(),
            tx.posting_number or "",
            tx.category,
            "是" if tx.is_store_level else "否",
            tx.operation_name or tx.operation_type,
            tx.currency,
            float(tx.amount_original),
        ])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
