import csv
import io
import json
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.decimal_utils import dec_str
from app.core.exceptions import AppError
from app.modules.auth.deps import Actor, get_current_actor, require_roles
from app.modules.auth.models import UserRole
from app.modules.stores.models import Store

from .models import CompletenessStatus, LifecycleStage, Order, OrderItem, OrderProfitSnapshot
from .profit_engine import compute_order_profit
from .schemas import (
    OrderItemResponse,
    OrderProfitDetailResponse,
    OrderProfitListResponse,
    OrderProfitRowResponse,
    OrderProfitSummary,
    ProfitBreakdownLine,
)

router = APIRouter(prefix="/api/orders", tags=["orders"])


def _serialize_order(order: Order, store_name: str, include_detail: bool = False):
    snap = order.profit_snapshot
    missing_reasons = json.loads(snap.missing_reasons_json) if snap else ["not_computed"]
    base = dict(
        id=order.id,
        store_id=order.store_id,
        store_name=store_name,
        posting_number=order.posting_number,
        fulfillment_type=order.fulfillment_type,
        platform_status=order.platform_status,
        market_country=order.market_country,
        original_currency=order.original_currency,
        ordered_date=order.ordered_date,
        shipped_date=order.shipped_date,
        delivered_date=order.delivered_date,
        delivery_evidence_source=order.delivery_evidence_source,
        lifecycle_stage=snap.lifecycle_stage if snap else LifecycleStage.pending_shipment,
        completeness_status=snap.completeness_status if snap else CompletenessStatus.incomplete,
        gross_sales_original=dec_str(order.gross_sales_original) or "0.00",
        gross_sales_cny=dec_str(snap.gross_sales_cny) if snap else None,
        platform_fees_original=dec_str(snap.platform_fees_original) if snap else None,
        platform_fees_cny=dec_str(snap.platform_fees_cny) if snap else None,
        purchase_cost_cny=dec_str(snap.purchase_cost_cny) if snap else None,
        net_profit_cny=dec_str(snap.net_profit_cny) if snap else None,
        profit_margin_pct=dec_str(snap.profit_margin_pct) if snap else None,
        missing_reasons=missing_reasons,
        items=[
            OrderItemResponse(
                sku=i.sku,
                offer_id=i.offer_id,
                product_name=i.product_name,
                quantity=i.quantity,
                unit_price_original=dec_str(i.unit_price_original) or "0.00",
                line_total_original=dec_str(i.line_total_original) or "0.00",
            )
            for i in order.items
        ],
    )
    if not include_detail:
        return OrderProfitRowResponse(**base)
    raw_bd = json.loads(snap.breakdown_json) if snap else []
    return OrderProfitDetailResponse(
        **base,
        goods_rate_to_rub=f"{snap.goods_rate_to_rub:.6f}".rstrip("0").rstrip(".") if snap and snap.goods_rate_to_rub else None,
        services_rate_to_rub=f"{snap.services_rate_to_rub:.6f}".rstrip("0").rstrip(".") if snap and snap.services_rate_to_rub else None,
        breakdown=[ProfitBreakdownLine(**line) for line in raw_bd],
        computed_at=snap.computed_at if snap else None,
    )


def _apply_order_filters(
    stmt,
    *,
    store_id: str | None,
    date_axis: str,
    date_from: date | None,
    date_to: date | None,
    lifecycle_stage: LifecycleStage | None,
    completeness_status: CompletenessStatus | None,
    market_country: str | None,
    q: str | None,
):
    if store_id:
        stmt = stmt.where(Order.store_id == store_id)
    date_col = {
        "ordered": Order.ordered_date,
        "shipped": Order.shipped_date,
        "delivered": Order.delivered_date,
    }.get(date_axis, Order.ordered_date)
    if date_from:
        stmt = stmt.where(date_col >= date_from)
    if date_to:
        stmt = stmt.where(date_col <= date_to)
    if lifecycle_stage:
        stmt = stmt.where(OrderProfitSnapshot.lifecycle_stage == lifecycle_stage)
    if completeness_status:
        stmt = stmt.where(OrderProfitSnapshot.completeness_status == completeness_status)
    if market_country:
        stmt = stmt.where(Order.market_country == market_country.upper())
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Order.posting_number.ilike(kw),
                Order.items.any(or_(OrderItem.sku.ilike(kw), OrderItem.product_name.ilike(kw))),
            )
        )
    return stmt


@router.get("", response_model=OrderProfitListResponse)
def list_orders(
    store_id: str | None = Query(default=None),
    date_axis: str = Query(default="ordered", pattern="^(ordered|shipped|delivered)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    lifecycle_stage: LifecycleStage | None = Query(default=None),
    completeness_status: CompletenessStatus | None = Query(default=None),
    market_country: str | None = Query(default=None),
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    _actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> OrderProfitListResponse:
    base_stmt = select(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
    filtered = _apply_order_filters(
        base_stmt,
        store_id=store_id,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        lifecycle_stage=lifecycle_stage,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )
    # Push summary aggregation down to SQL (avoids loading all Order + OrderItem ORM objects into RAM)
    agg_stmt = _apply_order_filters(
        select(
            func.count(Order.id),
            func.coalesce(
                func.sum(case((OrderProfitSnapshot.completeness_status == CompletenessStatus.complete_actual, 1), else_=0)),
                0,
            ),
            func.coalesce(
                func.sum(case((OrderProfitSnapshot.completeness_status == CompletenessStatus.estimated, 1), else_=0)),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            or_(
                                OrderProfitSnapshot.id.is_(None),
                                OrderProfitSnapshot.completeness_status == CompletenessStatus.incomplete,
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(func.sum(OrderProfitSnapshot.gross_sales_cny), Decimal("0")),
            func.coalesce(func.sum(OrderProfitSnapshot.platform_fees_cny), Decimal("0")),
            func.coalesce(func.sum(OrderProfitSnapshot.purchase_cost_cny), Decimal("0")),
            func.coalesce(func.sum(OrderProfitSnapshot.net_profit_cny), Decimal("0")),
        ).select_from(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id),
        store_id=store_id,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        lifecycle_stage=lifecycle_stage,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )
    (
        total,
        complete_cnt,
        estimated_cnt,
        incomplete_cnt,
        sum_sales,
        sum_fees,
        sum_cost,
        sum_profit,
    ) = db.execute(agg_stmt).one()
    total = int(total or 0)
    complete_cnt = int(complete_cnt or 0)
    estimated_cnt = int(estimated_cnt or 0)
    incomplete_cnt = int(incomplete_cnt or 0)
    sum_sales = Decimal(sum_sales or 0)
    sum_fees = Decimal(sum_fees or 0)
    sum_cost = Decimal(sum_cost or 0)
    sum_profit = Decimal(sum_profit or 0)

    rows = db.scalars(
        filtered.order_by(Order.ordered_at.desc().nullslast(), Order.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    return OrderProfitListResponse(
        items=[_serialize_order(o, store_names.get(o.store_id, "未知店铺")) for o in rows],
        summary=OrderProfitSummary(
            order_count=total,
            complete_count=complete_cnt,
            estimated_count=estimated_cnt,
            incomplete_count=incomplete_cnt,
            gross_sales_cny=dec_str(sum_sales) or "0.00",
            platform_fees_cny=dec_str(sum_fees) or "0.00",
            purchase_cost_cny=dec_str(sum_cost) or "0.00",
            net_profit_cny=dec_str(sum_profit) or "0.00",
        ),
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/export.csv")
def export_orders_csv(
    store_id: str | None = Query(default=None),
    date_axis: str = Query(default="ordered", pattern="^(ordered|shipped|delivered)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    lifecycle_stage: LifecycleStage | None = Query(default=None),
    completeness_status: CompletenessStatus | None = Query(default=None),
    market_country: str | None = Query(default=None),
    q: str | None = Query(default=None),
    _actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
):
    base_stmt = select(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
    filtered = _apply_order_filters(
        base_stmt,
        store_id=store_id,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        lifecycle_stage=lifecycle_stage,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )
    rows = db.scalars(filtered.order_by(Order.ordered_at.desc().nullslast())).all()
    store_names = dict(db.execute(select(Store.id, Store.name)).all())

    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "店铺",
            "订单号",
            "国家",
            "履约方式",
            "生命周期",
            "数据完整度",
            "下单日期",
            "发货日期",
            "签收日期",
            "销售额(原币)",
            "销售额(CNY)",
            "平台费用(CNY)",
            "采购成本(CNY)",
            "净利润(CNY)",
            "净利率(%)",
            "缺项原因",
        ]
    )
    for o in rows:
        s = o.profit_snapshot
        writer.writerow(
            [
                store_names.get(o.store_id, ""),
                o.posting_number,
                o.market_country,
                o.fulfillment_type.value,
                s.lifecycle_stage.value if s else "",
                s.completeness_status.value if s else "",
                o.ordered_date or "",
                o.shipped_date or "",
                o.delivered_date or "",
                dec_str(o.gross_sales_original) or "",
                dec_str(s.gross_sales_cny) if s and s.gross_sales_cny is not None else "",
                dec_str(s.platform_fees_cny) if s and s.platform_fees_cny is not None else "",
                dec_str(s.purchase_cost_cny) if s and s.purchase_cost_cny is not None else "",
                dec_str(s.net_profit_cny) if s and s.net_profit_cny is not None else "",
                dec_str(s.profit_margin_pct) if s and s.profit_margin_pct is not None else "",
                ",".join(json.loads(s.missing_reasons_json)) if s else "",
            ]
        )

    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=lotmi_order_profits.csv"},
    )


@router.get("/{order_id}", response_model=OrderProfitDetailResponse)
def get_order_detail(
    order_id: str,
    _actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> OrderProfitDetailResponse:
    order = db.get(Order, order_id)
    if not order:
        raise AppError("订单不存在", status_code=404, code="ORDER_NOT_FOUND")
    store = db.get(Store, order.store_id)
    return _serialize_order(order, store.name if store else "未知店铺", include_detail=True)


@router.post("/recompute", response_model=dict)
def recompute_all_orders(
    store_id: str | None = Query(default=None),
    _actor: Actor = Depends(require_roles(UserRole.admin, UserRole.finance)),
    db: Session = Depends(get_db),
) -> dict:
    stmt = select(Order)
    if store_id:
        stmt = stmt.where(Order.store_id == store_id)
    orders = db.scalars(stmt).all()
    for order in orders:
        compute_order_profit(db, order)
    db.commit()
    return {"recomputed": len(orders)}
