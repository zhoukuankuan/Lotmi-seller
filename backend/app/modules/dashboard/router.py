from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import String, case, cast, func, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.decimal_utils import dec_str, q_money
from app.core.time_utils import as_utc, month_to_date_range, utcnow
from app.modules.auth.deps import Actor, get_current_actor, resolve_store_scope
from app.modules.orders.models import CompletenessStatus, LifecycleStage, Order, OrderProfitSnapshot
from app.modules.settlement.models import PayoutRecord
from app.modules.settlement.service import build_monthly_settlement
from app.modules.stores.models import Store
from app.modules.sync.models import SyncDayState, SyncDayStatus

from .schemas import (
    DashboardOverviewResponse,
    DashboardSkuHighlightItem,
    ExceptionTodoItem,
    MonthlyTrendPoint,
    SkuEconomicsResponse,
    SkuEconomicsRow,
)

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


def _prev_months(period_month: str, count: int = 6) -> list[str]:
    y, m = map(int, period_month.split("-"))
    out: list[str] = []
    for _ in range(count):
        out.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    out.reverse()
    return out


@router.get("/overview", response_model=DashboardOverviewResponse)
def get_dashboard_overview(
    period_month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> DashboardOverviewResponse:
    store_ids = resolve_store_scope(actor, store_id)
    start_d, end_d = month_to_date_range(period_month)

    # 1. Layer 1: Order Operating Profit in period_month (aligned with /orders default: delivered_date)
    o_stmt = (
        select(Order)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(Order.delivered_date >= start_d, Order.delivered_date <= end_d)
    )
    if store_ids is not None:
        o_stmt = o_stmt.where(Order.store_id.in_(store_ids))
    orders = db.scalars(o_stmt).all()

    order_sales = Decimal("0")
    order_profit = Decimal("0")
    accounted_orders = 0
    for o in orders:
        s = o.profit_snapshot
        if not s:
            continue
        if s.net_profit_cny is not None:
            accounted_orders += 1
            order_profit += Decimal(s.net_profit_cny)
            if (
                s.gross_sales_cny is not None
                and s.lifecycle_stage != LifecycleStage.cancelled_or_returned
            ):
                order_sales += Decimal(s.gross_sales_cny)

    order_cnt = len(orders)
    order_cov = f"{(accounted_orders / order_cnt * 100):.1f}" if order_cnt > 0 else "100.0"

    # Exception counts scan active/in-month orders (ordered OR delivered in period_month) so pending-cost
    # in-transit orders are surfaced in the Actionable Exceptions Hub.
    ex_stmt = (
        select(Order)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(
            or_(
                (Order.ordered_date >= start_d) & (Order.ordered_date <= end_d),
                (Order.delivered_date >= start_d) & (Order.delivered_date <= end_d),
            )
        )
    )
    if store_ids is not None:
        ex_stmt = ex_stmt.where(Order.store_id.in_(store_ids))
    ex_orders = db.scalars(ex_stmt).all()
    missing_cost_orders = 0
    missing_ship_orders = 0
    for o in ex_orders:
        if o.shipped_at is None and o.platform_status.lower() not in {"cancelled", "canceled"}:
            missing_ship_orders += 1
        s = o.profit_snapshot
        if not s or s.completeness_status == CompletenessStatus.incomplete:
            missing_cost_orders += 1

    # 2. Layer 2: Platform Settlement Profit
    settlement = build_monthly_settlement(db, period_month, store_id, store_ids=store_ids)
    settlement_profit = (
        Decimal(settlement["settlement_net_profit_cny"])
        if settlement["settlement_net_profit_cny"] is not None
        else None
    )

    # 3. Cash Ledger is independent petty cash; do NOT deduct from comprehensive net profit.
    comprehensive = (
        q_money(settlement_profit)
        if settlement_profit is not None
        else q_money(order_profit)
    )

    # 4. Unified Actionable Exceptions Hub
    unconfirmed_payouts_stmt = select(func.count()).select_from(PayoutRecord).where(
        PayoutRecord.confirmed_cny.is_(None)
    )
    if store_ids is not None:
        unconfirmed_payouts_stmt = unconfirmed_payouts_stmt.where(PayoutRecord.store_id.in_(store_ids))
    unconfirmed_payouts = db.scalar(unconfirmed_payouts_stmt) or 0

    failed_days_stmt = select(func.count()).select_from(SyncDayState).where(
        SyncDayState.status == SyncDayStatus.failed
    )
    if store_ids is not None:
        failed_days_stmt = failed_days_stmt.where(SyncDayState.store_id.in_(store_ids))
    failed_days = db.scalar(failed_days_stmt) or 0

    warn_cutoff = utcnow() + timedelta(days=get_settings().api_key_expiry_warn_days)
    expiring_stores_stmt = select(Store).where(Store.api_key_expires_at.is_not(None))
    if store_ids is not None:
        expiring_stores_stmt = expiring_stores_stmt.where(Store.id.in_(store_ids))
    expiring_keys = sum(
        1 for st in db.scalars(expiring_stores_stmt).all()
        if st.api_key_expires_at and as_utc(st.api_key_expires_at) <= warn_cutoff
    )

    store_q = f"&store_id={store_id}" if store_id else ""
    exceptions = [
        ExceptionTodoItem(
            key="missing_cost",
            title="缺成本 / 缺汇率待补录订单",
            count=missing_cost_orders,
            severity="amber" if missing_cost_orders > 0 else "neutral",
            action_label="去补录成本",
            target_path=f"/costs?missing_only=true{store_q}",
        ),
        ExceptionTodoItem(
            key="unconfirmed_payouts",
            title="待填实际到账 CNY 的回款",
            count=int(unconfirmed_payouts),
            severity="amber" if unconfirmed_payouts > 0 else "neutral",
            action_label="去核对回款",
            target_path=f"/settlement?month={period_month}&tab=payouts{store_q}",
        ),
        ExceptionTodoItem(
            key="missing_ship",
            title="缺发货日期订单",
            count=missing_ship_orders,
            severity="amber" if missing_ship_orders > 0 else "neutral",
            action_label="查看订单",
            target_path=f"/orders?date_from={start_d}&date_to={end_d}{store_q}",
        ),
        ExceptionTodoItem(
            key="failed_sync_days",
            title="历史同步失败日期",
            count=int(failed_days),
            severity="rose" if failed_days > 0 else "neutral",
            action_label="去补拉恢复",
            target_path="/stores",
        ),
        ExceptionTodoItem(
            key="expiring_api_keys",
            title="API Key 即将到期 / 已过期店铺",
            count=expiring_keys,
            severity="rose" if expiring_keys > 0 else "neutral",
            action_label="去轮换密钥",
            target_path="/stores",
        ),
    ]

    # 5. 6-month trend via 2 single SQL GROUP BY queries (SQLite & PostgreSQL compatible)
    months_list = _prev_months(period_month, 6)
    trend_start, _ = month_to_date_range(months_list[0])
    _, trend_end = month_to_date_range(months_list[-1])

    order_month_expr = func.substr(cast(Order.delivered_date, String), 1, 7)
    o_trend_stmt = (
        select(
            order_month_expr.label("m"),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (OrderProfitSnapshot.net_profit_cny.is_not(None))
                            & (OrderProfitSnapshot.lifecycle_stage != LifecycleStage.cancelled_or_returned),
                            OrderProfitSnapshot.gross_sales_cny,
                        ),
                        else_=Decimal("0"),
                    )
                ),
                Decimal("0"),
            ),
            func.coalesce(func.sum(OrderProfitSnapshot.net_profit_cny), Decimal("0")),
        )
        .select_from(Order)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(
            Order.delivered_date >= trend_start,
            Order.delivered_date <= trend_end,
            *([Order.store_id.in_(store_ids)] if store_ids is not None else []),
        )
        .group_by(order_month_expr)
    )
    o_trend_map = {m: (Decimal(s or 0), Decimal(p or 0)) for m, s, p in db.execute(o_trend_stmt).all()}

    trend: list[MonthlyTrendPoint] = []
    for m_str in months_list:
        msales, mprofit = o_trend_map.get(m_str, (Decimal("0"), Decimal("0")))
        trend.append(
            MonthlyTrendPoint(
                month=m_str,
                order_sales_cny=dec_str(msales) or "0.00",
                order_profit_cny=dec_str(mprofit) or "0.00",
                operating_expense_cny="0.00",
            )
        )

    # 6. Current in-transit estimate (store-scoped, all active in-transit orders)
    in_transit_stmt = (
        select(Order)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(OrderProfitSnapshot.lifecycle_stage == LifecycleStage.in_transit)
    )
    if store_ids is not None:
        in_transit_stmt = in_transit_stmt.where(Order.store_id.in_(store_ids))
    in_transit_orders = db.scalars(in_transit_stmt).all()
    in_transit_sales = Decimal("0")
    in_transit_profit = Decimal("0")
    in_transit_incomplete = 0
    for o in in_transit_orders:
        s = o.profit_snapshot
        if not s:
            continue
        if s.gross_sales_cny is not None:
            in_transit_sales += Decimal(s.gross_sales_cny)
        if s.net_profit_cny is not None:
            in_transit_profit += Decimal(s.net_profit_cny)
        else:
            in_transit_incomplete += 1

    # 7. Returned / cancelled orders in period_month (by effective axis date)
    ret_axis = func.coalesce(Order.delivered_date, Order.shipped_date, Order.ordered_date)
    ret_stmt = (
        select(Order)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(
            ret_axis >= start_d,
            ret_axis <= end_d,
            or_(
                OrderProfitSnapshot.lifecycle_stage == LifecycleStage.cancelled_or_returned,
                OrderProfitSnapshot.is_returned_after_delivery.is_(True),
            ),
        )
    )
    if store_ids is not None:
        ret_stmt = ret_stmt.where(Order.store_id.in_(store_ids))
    ret_orders = db.scalars(ret_stmt).all()
    returned_fee = Decimal("0")
    for o in ret_orders:
        s = o.profit_snapshot
        if s and s.platform_fees_cny is not None:
            returned_fee += Decimal(s.platform_fees_cny)

    # 8. SKU profit top 5 & loss/high-return alert top 5 for period_month
    sku_rows, _, _ = _compute_sku_economics(
        db, store_ids=store_ids, date_from=start_d, date_to=end_d, q=None
    )
    top_profit_skus = [
        _to_sku_highlight(r)
        for r in sorted(
            (r for r in sku_rows if r.net_profit_cny is not None and Decimal(r.net_profit_cny) > 0),
            key=lambda r: Decimal(r.net_profit_cny or "0"),
            reverse=True,
        )[:5]
    ]
    alert_skus = [
        _to_sku_highlight(r)
        for r in sorted(
            (r for r in sku_rows if r.is_loss or r.is_high_return),
            key=lambda r: (
                Decimal(r.net_profit_cny) if r.net_profit_cny is not None else Decimal("0"),
                -Decimal(r.return_rate_pct),
            ),
        )[:5]
    ]

    return DashboardOverviewResponse(
        period_month=period_month,
        store_id=store_id,
        order_sales_cny=dec_str(order_sales) or "0.00",
        order_profit_cny=dec_str(order_profit) or "0.00",
        order_count=order_cnt,
        order_coverage_pct=order_cov,
        settlement_profit_cny=settlement["settlement_net_profit_cny"],
        settlement_coverage_pct=settlement["order_coverage_pct"],
        operating_expense_cny="0.00",
        comprehensive_net_profit_cny=dec_str(comprehensive) if comprehensive is not None else None,
        net_accrual_cny=settlement["net_accrual_cny"],
        confirmed_payout_cny=settlement["confirmed_payout_cny"],
        fx_payout_diff_cny=settlement["fx_payout_diff_cny"],
        in_transit_count=len(in_transit_orders),
        in_transit_sales_cny=dec_str(q_money(in_transit_sales)) or "0.00",
        in_transit_profit_cny=dec_str(q_money(in_transit_profit)) or "0.00",
        in_transit_incomplete_count=in_transit_incomplete,
        returned_count=len(ret_orders),
        returned_fee_cny=dec_str(q_money(returned_fee)) or "0.00",
        top_profit_skus=top_profit_skus,
        alert_skus=alert_skus,
        exceptions=exceptions,
        trend=trend,
    )


def _to_sku_highlight(r: SkuEconomicsRow) -> DashboardSkuHighlightItem:
    return DashboardSkuHighlightItem(
        store_id=r.store_id,
        store_name=r.store_name,
        sku=r.sku,
        product_name=r.product_name,
        order_count=r.order_count,
        units_sold=r.units_sold,
        returned_count=r.returned_count,
        return_rate_pct=r.return_rate_pct,
        sales_cny=r.sales_cny,
        net_profit_cny=r.net_profit_cny,
        margin_pct=r.margin_pct,
        is_loss=r.is_loss,
        is_high_return=r.is_high_return,
    )


def _compute_sku_economics(
    db: Session,
    *,
    store_ids: list[str] | None,
    date_from: date | None,
    date_to: date | None,
    q: str | None,
) -> tuple[list[SkuEconomicsRow], int, int]:
    stmt = select(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
    if store_ids is not None:
        stmt = stmt.where(Order.store_id.in_(store_ids))
    if date_from:
        stmt = stmt.where(Order.ordered_date >= date_from)
    if date_to:
        stmt = stmt.where(Order.ordered_date <= date_to)
    orders = db.scalars(stmt).all()
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    agg: dict[tuple[str, str], dict] = {}
    for o in orders:
        snap = o.profit_snapshot
        total_line_orig = sum((Decimal(i.line_total_original) for i in o.items), Decimal("0"))
        for item in o.items:
            key = (o.store_id, item.sku)
            bucket = agg.setdefault(
                key,
                {
                    "store_id": o.store_id,
                    "sku": item.sku,
                    "product_name": item.product_name or item.sku,
                    "order_count": 0,
                    "units_sold": 0,
                    "fulfilled_count": 0,
                    "returned_count": 0,
                    "sales_cny": Decimal("0"),
                    "fees_cny": Decimal("0"),
                    "cost_cny": Decimal("0"),
                    "net_profit_cny": Decimal("0"),
                    "has_any_profit": False,
                    "missing_order_count": 0,
                },
            )
            bucket["order_count"] += 1
            bucket["units_sold"] += max(1, item.quantity)
            if snap:
                if snap.lifecycle_stage == LifecycleStage.cancelled_or_returned or snap.is_returned_after_delivery:
                    bucket["returned_count"] += 1
                elif snap.lifecycle_stage == LifecycleStage.fulfilled:
                    bucket["fulfilled_count"] += 1
                share = (
                    Decimal(item.line_total_original) / total_line_orig
                    if total_line_orig > 0
                    else Decimal("1") / Decimal(max(1, len(o.items)))
                )
                if snap.gross_sales_cny is not None:
                    bucket["sales_cny"] += Decimal(snap.gross_sales_cny) * share
                if snap.platform_fees_cny is not None:
                    bucket["fees_cny"] += Decimal(snap.platform_fees_cny) * share
                if snap.purchase_cost_cny is not None:
                    bucket["cost_cny"] += Decimal(snap.purchase_cost_cny) * share
                if snap.net_profit_cny is not None:
                    bucket["net_profit_cny"] += Decimal(snap.net_profit_cny) * share
                    bucket["has_any_profit"] = True
                else:
                    bucket["missing_order_count"] += 1
            else:
                bucket["missing_order_count"] += 1

    kw = q.strip().lower() if q and q.strip() else None
    rows: list[SkuEconomicsRow] = []
    loss_cnt = 0
    high_ret_cnt = 0
    for b in agg.values():
        if kw and kw not in f"{b['sku']} {b['product_name']}".lower():
            continue
        ret_rate = (b["returned_count"] / b["order_count"] * 100) if b["order_count"] > 0 else 0.0
        profit_val = q_money(b["net_profit_cny"]) if b["has_any_profit"] else None
        avg_unit = (
            q_money(profit_val / Decimal(b["units_sold"]))
            if (profit_val is not None and b["units_sold"] > 0)
            else None
        )
        margin = (
            q_money(profit_val * Decimal("100") / b["sales_cny"])
            if (profit_val is not None and b["sales_cny"] > 0)
            else None
        )
        is_loss = profit_val is not None and profit_val < 0
        is_high_ret = ret_rate >= 15.0 and b["returned_count"] >= 1
        if is_loss:
            loss_cnt += 1
        if is_high_ret:
            high_ret_cnt += 1

        rows.append(
            SkuEconomicsRow(
                store_id=b["store_id"],
                store_name=store_names.get(b["store_id"], b["store_id"]),
                sku=b["sku"],
                product_name=b["product_name"],
                order_count=b["order_count"],
                units_sold=b["units_sold"],
                fulfilled_count=b["fulfilled_count"],
                returned_count=b["returned_count"],
                return_rate_pct=f"{ret_rate:.1f}",
                sales_cny=dec_str(b["sales_cny"]) or "0.00",
                fees_cny=dec_str(b["fees_cny"]) or "0.00",
                cost_cny=dec_str(b["cost_cny"]) or "0.00",
                net_profit_cny=dec_str(profit_val) if profit_val is not None else None,
                avg_profit_per_unit_cny=dec_str(avg_unit) if avg_unit is not None else None,
                margin_pct=dec_str(margin) if margin is not None else None,
                missing_order_count=b["missing_order_count"],
                is_loss=is_loss,
                is_high_return=is_high_ret,
            )
        )

    rows.sort(key=lambda r: (not r.is_loss, -(float(r.sales_cny) if r.sales_cny else 0)))
    return rows, loss_cnt, high_ret_cnt


@router.get("/sku-economics", response_model=SkuEconomicsResponse)
def get_sku_economics(
    store_id: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    q: str | None = Query(default=None),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> SkuEconomicsResponse:
    store_ids = resolve_store_scope(actor, store_id)
    rows, loss_cnt, high_ret_cnt = _compute_sku_economics(
        db, store_ids=store_ids, date_from=date_from, date_to=date_to, q=q
    )
    return SkuEconomicsResponse(
        items=rows,
        total_skus=len(rows),
        loss_sku_count=loss_cnt,
        high_return_sku_count=high_ret_cnt,
    )
