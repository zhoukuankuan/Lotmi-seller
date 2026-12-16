import csv
import io
import json
import logging
import threading
from datetime import date
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import Response, StreamingResponse
from openpyxl import Workbook
from sqlalchemy import case, func, or_, select
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.core.database import get_db
from app.core.decimal_utils import dec_str, q_money
from app.core.excel_utils import build_download_headers, style_financial_sheet
from app.core.exceptions import AppError
from app.modules.auth.deps import Actor, get_current_actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.rates.models import RatePurpose
from app.modules.rates.service import find_effective_rate
from app.modules.stores.models import Store

from .finance_taxonomy import classify_accrual_operation
from .models import (
    CompletenessStatus,
    FinanceTransaction,
    FulfillmentType,
    LifecycleStage,
    Order,
    OrderItem,
    OrderProfitSnapshot,
)
from .profit_engine import ProfitComputeCache, compute_order_profit
from .schemas import (
    FinanceAccrualTreeResponse,
    FinanceTreeNode,
    OrderItemResponse,
    OrderProfitDetailResponse,
    OrderProfitListResponse,
    OrderProfitRowResponse,
    OrderProfitSummary,
    ProfitBreakdownLine,
    RecomputeStatusResponse,
    StoreFeeBreakdownItem,
    StoreFeeBreakdownResponse,
    StoreFeeDailyItem,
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
        is_returned_after_delivery=bool(snap.is_returned_after_delivery) if snap else False,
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


def _order_by_for_axis(date_axis: str) -> tuple:
    if date_axis == "shipped":
        return (
            Order.shipped_date.desc().nullslast(),
            Order.shipped_at.desc().nullslast(),
            Order.ordered_at.desc().nullslast(),
            Order.created_at.desc(),
        )
    if date_axis == "delivered":
        return (
            Order.delivered_date.desc().nullslast(),
            Order.delivered_at.desc().nullslast(),
            Order.ordered_at.desc().nullslast(),
            Order.created_at.desc(),
        )
    return (Order.ordered_date.desc().nullslast(), Order.ordered_at.desc().nullslast(), Order.created_at.desc())


def _apply_order_filters(
    stmt,
    *,
    store_ids: list[str] | None,
    date_axis: str,
    date_from: date | None,
    date_to: date | None,
    fulfillment_type: FulfillmentType | None,
    lifecycle_stage: LifecycleStage | None,
    lifecycle_stages: list[LifecycleStage] | None,
    returned_after_delivery: bool | None = None,
    unshipped_only: bool | None = None,
    completeness_status: CompletenessStatus | None,
    market_country: str | None,
    q: str | None,
):
    if store_ids is not None:
        stmt = stmt.where(Order.store_id.in_(store_ids))
    if fulfillment_type:
        stmt = stmt.where(Order.fulfillment_type == fulfillment_type)
    date_col = {
        "ordered": Order.ordered_date,
        "shipped": Order.shipped_date,
        "delivered": Order.delivered_date,
    }.get(date_axis, Order.ordered_date)
    if date_axis in ("shipped", "delivered"):
        stmt = stmt.where(date_col.is_not(None))
    if date_from:
        stmt = stmt.where(date_col >= date_from)
    if date_to:
        stmt = stmt.where(date_col <= date_to)
    if lifecycle_stages:
        stmt = stmt.where(OrderProfitSnapshot.lifecycle_stage.in_(lifecycle_stages))
    elif lifecycle_stage == LifecycleStage.cancelled_or_returned:
        if unshipped_only is True:
            stmt = stmt.where(
                OrderProfitSnapshot.lifecycle_stage == LifecycleStage.cancelled_or_returned,
                Order.shipped_date.is_(None),
            )
        elif unshipped_only is False:
            stmt = stmt.where(
                OrderProfitSnapshot.lifecycle_stage == LifecycleStage.cancelled_or_returned,
                Order.shipped_date.is_not(None),
                or_(
                    OrderProfitSnapshot.is_returned_after_delivery.is_(False),
                    OrderProfitSnapshot.is_returned_after_delivery.is_(None),
                ),
            )
        else:
            stmt = stmt.where(
                or_(
                    OrderProfitSnapshot.lifecycle_stage == LifecycleStage.cancelled_or_returned,
                    OrderProfitSnapshot.is_returned_after_delivery.is_(True),
                )
            )
    elif lifecycle_stage:
        stmt = stmt.where(OrderProfitSnapshot.lifecycle_stage == lifecycle_stage)
    if unshipped_only is True and lifecycle_stage != LifecycleStage.cancelled_or_returned:
        stmt = stmt.where(Order.shipped_date.is_(None))
    if returned_after_delivery is True:
        stmt = stmt.where(OrderProfitSnapshot.is_returned_after_delivery.is_(True))
    elif returned_after_delivery is False:
        stmt = stmt.where(
            or_(
                OrderProfitSnapshot.id.is_(None),
                OrderProfitSnapshot.is_returned_after_delivery.is_(False),
            )
        )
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
    fulfillment_type: FulfillmentType | None = Query(default=None),
    lifecycle_stage: LifecycleStage | None = Query(default=None),
    lifecycle_stages: list[LifecycleStage] | None = Query(default=None),
    returned_after_delivery: bool | None = Query(default=None),
    unshipped_only: bool | None = Query(default=None),
    completeness_status: CompletenessStatus | None = Query(default=None),
    market_country: str | None = Query(default=None),
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> OrderProfitListResponse:
    store_ids = resolve_store_scope(actor, store_id)
    base_stmt = select(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
    filtered = _apply_order_filters(
        base_stmt,
        store_ids=store_ids,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        fulfillment_type=fulfillment_type,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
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
            func.coalesce(
                func.sum(
                    case(
                        (OrderProfitSnapshot.net_profit_cny.is_not(None), OrderProfitSnapshot.platform_fees_cny),
                        else_=Decimal("0"),
                    )
                ),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(
                    case(
                        (OrderProfitSnapshot.net_profit_cny.is_not(None), OrderProfitSnapshot.purchase_cost_cny),
                        else_=Decimal("0"),
                    )
                ),
                Decimal("0"),
            ),
            func.coalesce(func.sum(OrderProfitSnapshot.net_profit_cny), Decimal("0")),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (OrderProfitSnapshot.net_profit_cny.is_not(None))
                            & (OrderProfitSnapshot.lifecycle_stage != LifecycleStage.cancelled_or_returned)
                            & (OrderProfitSnapshot.goods_rate_to_rub.is_not(None)),
                            OrderProfitSnapshot.gross_sales_cny * OrderProfitSnapshot.goods_rate_to_rub,
                        ),
                        else_=Decimal("0"),
                    )
                ),
                Decimal("0"),
            ),
            func.coalesce(
                func.sum(
                    case(
                        (OrderProfitSnapshot.net_profit_cny.is_not(None), OrderProfitSnapshot.platform_fees_original),
                        else_=Decimal("0"),
                    )
                ),
                Decimal("0"),
            ),
        ).select_from(Order).outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id),
        store_ids=store_ids,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        fulfillment_type=fulfillment_type,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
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
        sum_sales_rub,
        sum_fees_rub,
    ) = db.execute(agg_stmt).one()
    total = int(total or 0)
    complete_cnt = int(complete_cnt or 0)
    estimated_cnt = int(estimated_cnt or 0)
    incomplete_cnt = int(incomplete_cnt or 0)
    sum_sales = Decimal(sum_sales or 0)
    sum_fees = Decimal(sum_fees or 0)
    sum_cost = Decimal(sum_cost or 0)
    sum_profit = Decimal(sum_profit or 0)
    sum_sales_rub = Decimal(sum_sales_rub or 0)
    sum_fees_rub = Decimal(sum_fees_rub or 0)

    # Aggregate store-level fees (advertising, subscriptions, etc.) for the same store & date window
    # NOTE: Store-level fees are NEVER allocated onto individual orders; they are shown only in the summary ribbon.
    store_fee_stmt = select(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.currency,
        func.sum(-FinanceTransaction.amount_original).label("fee_orig"),
    ).where(FinanceTransaction.is_store_level.is_(True))
    if store_ids is not None:
        store_fee_stmt = store_fee_stmt.where(FinanceTransaction.store_id.in_(store_ids))
    if date_from:
        store_fee_stmt = store_fee_stmt.where(FinanceTransaction.accrual_date >= date_from)
    if date_to:
        store_fee_stmt = store_fee_stmt.where(FinanceTransaction.accrual_date <= date_to)
    store_fee_stmt = store_fee_stmt.group_by(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.currency,
    )

    rate_cache: dict[date, Decimal | None] = {}
    adv_fees_cny = Decimal("0")
    svc_fees_cny = Decimal("0")
    other_store_fees_cny = Decimal("0")
    store_fees_rub = Decimal("0")
    for row in db.execute(store_fee_stmt).all():
        fee_orig = Decimal(row.fee_orig or 0)
        if fee_orig == 0:
            continue
        curr = (row.currency or "RUB").upper()
        if curr == "CNY":
            fee_cny = q_money(fee_orig) or Decimal("0")
        elif curr == "RUB":
            store_fees_rub += fee_orig
            acc_day = row.accrual_date
            if acc_day not in rate_cache:
                rate_cache[acc_day] = find_effective_rate(db, "CNY", RatePurpose.SERVICES, acc_day)[0]
            rate = rate_cache[acc_day]
            if rate is None or rate <= 0:
                continue
            fee_cny = q_money(fee_orig / rate) or Decimal("0")
        else:
            continue
        if row.category == "advertising":
            adv_fees_cny += fee_cny
        elif row.category == "store_service":
            svc_fees_cny += fee_cny
        else:
            other_store_fees_cny += fee_cny

    store_level_fees_cny = q_money(adv_fees_cny + svc_fees_cny + other_store_fees_cny) or Decimal("0")
    net_profit_after_store_fees = q_money(sum_profit - store_level_fees_cny) or Decimal("0")

    rows = db.scalars(
        filtered.order_by(*_order_by_for_axis(date_axis))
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
            gross_sales_rub=dec_str(q_money(sum_sales_rub)) or "0.00",
            platform_fees_cny=dec_str(sum_fees) or "0.00",
            platform_fees_rub=dec_str(q_money(sum_fees_rub)) or "0.00",
            purchase_cost_cny=dec_str(sum_cost) or "0.00",
            net_profit_cny=dec_str(sum_profit) or "0.00",
            store_level_fees_cny=dec_str(store_level_fees_cny) or "0.00",
            store_level_fees_rub=dec_str(q_money(store_fees_rub)) or "0.00",
            advertising_fees_cny=dec_str(q_money(adv_fees_cny)) or "0.00",
            store_service_fees_cny=dec_str(q_money(svc_fees_cny + other_store_fees_cny)) or "0.00",
            net_profit_after_store_fees_cny=dec_str(net_profit_after_store_fees) or "0.00",
        ),
        total=total,
        page=page,
        page_size=page_size,
    )


ORDER_EXPORT_HEADERS = [
    "店铺",
    "订单号",
    "国家",
    "履约方式",
    "SKU明细",
    "生命周期",
    "下单日期",
    "发货日期",
    "签收日期",
    "销售额(CNY)",
    "汇率(1CNY=RUB)",
    "平台费用合计(原币)",
    "销售佣金(原币)",
    "收单业务(原币)",
    "物流配送(原币)",
    "电子服务(原币)",
    "合同订立(原币)",
    "取消/退货(原币)",
    "其他费用(原币)",
    "平台费用(CNY)",
    "采购成本(CNY)",
    "订单毛利(CNY)",
    "订单毛利率(%)",
    "缺项原因",
]

LIFECYCLE_LABELS_ZH = {
    "pending_shipment": "待发货",
    "in_transit": "在途中",
    "fulfilled": "已签收",
    "cancelled_or_returned": "退货/取消",
    "returned_after_delivery": "签收后退货",
}

MISSING_REASON_LABELS_ZH = {
    "missing_cost": "缺SKU采购成本",
    "missing_goods_rate": "缺GOODS汇率",
    "missing_services_rate": "缺SERVICES汇率",
    "not_computed": "尚未计算",
}


def _lifecycle_label(snapshot: OrderProfitSnapshot | None, order: Order | None = None) -> str:
    if snapshot is None:
        return ""
    if snapshot.is_returned_after_delivery:
        return LIFECYCLE_LABELS_ZH["returned_after_delivery"]
    if snapshot.lifecycle_stage == LifecycleStage.cancelled_or_returned and order is not None:
        return "在途取消" if order.shipped_date is not None else "未发货取消"
    return LIFECYCLE_LABELS_ZH.get(snapshot.lifecycle_stage.value, snapshot.lifecycle_stage.value)


def _missing_reasons_label(snapshot: OrderProfitSnapshot | None) -> str:
    if snapshot is None:
        return ""
    try:
        reasons = json.loads(snapshot.missing_reasons_json or "[]")
    except Exception:
        return ""
    return "、".join(MISSING_REASON_LABELS_ZH.get(r, str(r)) for r in reasons)


def _build_order_export_filename(
    ext: str,
    *,
    store_id: str | None,
    store_names: dict[str, str],
    date_axis: str,
    date_from: date | None,
    date_to: date | None,
    lifecycle_stage: LifecycleStage | None,
    lifecycle_stages: list[LifecycleStage] | None,
    returned_after_delivery: bool | None,
    unshipped_only: bool | None,
) -> str:
    store_part = store_names.get(store_id, "全部店铺") if store_id else "全部店铺"
    axis_part = {"ordered": "下单日", "shipped": "发货日", "delivered": "签收日"}.get(date_axis, date_axis)
    if date_from and date_to:
        date_part = f"{date_from.isoformat()}_至_{date_to.isoformat()}"
    elif date_from:
        date_part = f"{date_from.isoformat()}_起"
    elif date_to:
        date_part = f"截至_{date_to.isoformat()}"
    else:
        date_part = "全量日期"

    if returned_after_delivery is True:
        status_part = "签收后退货"
    elif unshipped_only is True and lifecycle_stage == LifecycleStage.cancelled_or_returned:
        status_part = "未发货取消"
    elif unshipped_only is False and lifecycle_stage == LifecycleStage.cancelled_or_returned:
        status_part = "在途取消"
    elif lifecycle_stage == LifecycleStage.fulfilled and returned_after_delivery is False:
        status_part = "签收无退货"
    elif lifecycle_stage is not None:
        status_part = LIFECYCLE_LABELS_ZH.get(lifecycle_stage.value, lifecycle_stage.value).replace("/", "")
    elif lifecycle_stages:
        status_part = "-".join(
            LIFECYCLE_LABELS_ZH.get(st.value, st.value).replace("/", "") for st in lifecycle_stages
        )
    else:
        status_part = "全部订单"

    return f"Lotmi_订单毛利_{store_part}_{axis_part}_{date_part}_{status_part}.{ext}"


def _extract_fee_breakdown_decimals(snapshot: OrderProfitSnapshot | None) -> dict[str, Decimal | None]:
    buckets: dict[str, Decimal] = {
        "commission": Decimal("0"),
        "acquiring": Decimal("0"),
        "logistics": Decimal("0"),
        "electronic_service": Decimal("0"),
        "contract_conclusion": Decimal("0"),
        "return_or_cancel": Decimal("0"),
        "other": Decimal("0"),
    }
    if snapshot is None:
        return {k: None for k in buckets}
    try:
        items = json.loads(snapshot.breakdown_json or "[]")
    except Exception:
        return {k: None for k in buckets}
    missing_cats: set[str] = set()
    for entry in items:
        cat = str(entry.get("category") or "other")
        if cat in ("purchase_cost", "sale", "gross_sales"):
            continue
        target = cat if cat in buckets else "other"
        amt_raw = entry.get("amount_original")
        if amt_raw is None or entry.get("source") == "missing":
            missing_cats.add(target)
        else:
            buckets[target] += Decimal(str(amt_raw))
    return {
        k: (None if k in missing_cats else (q_money(v) or Decimal("0")))
        for k, v in buckets.items()
    }


def _fmt_rate(val: Decimal | None) -> str:
    if val is None:
        return ""
    return f"{Decimal(val):.6f}".rstrip("0").rstrip(".")


def _build_order_export_rows(
    db: Session,
    *,
    store_ids: list[str] | None,
    date_axis: str,
    date_from: date | None,
    date_to: date | None,
    fulfillment_type: FulfillmentType | None,
    lifecycle_stage: LifecycleStage | None,
    lifecycle_stages: list[LifecycleStage] | None,
    returned_after_delivery: bool | None,
    unshipped_only: bool | None,
    completeness_status: CompletenessStatus | None,
    market_country: str | None,
    q: str | None,
) -> tuple[list[Order], dict[str, str]]:
    base_stmt = (
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.profit_snapshot))
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
    )
    filtered = _apply_order_filters(
        base_stmt,
        store_ids=store_ids,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        fulfillment_type=fulfillment_type,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )
    rows = list(db.scalars(filtered.order_by(*_order_by_for_axis(date_axis))).all())
    store_names = dict(db.execute(select(Store.id, Store.name)).all())
    return rows, store_names


@router.get("/export.csv")
def export_orders_csv(
    store_id: str | None = Query(default=None),
    date_axis: str = Query(default="ordered", pattern="^(ordered|shipped|delivered)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    fulfillment_type: FulfillmentType | None = Query(default=None),
    lifecycle_stage: LifecycleStage | None = Query(default=None),
    lifecycle_stages: list[LifecycleStage] | None = Query(default=None),
    returned_after_delivery: bool | None = Query(default=None),
    unshipped_only: bool | None = Query(default=None),
    completeness_status: CompletenessStatus | None = Query(default=None),
    market_country: str | None = Query(default=None),
    q: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
):
    store_ids = resolve_store_scope(actor, store_id)
    rows, store_names = _build_order_export_rows(
        db,
        store_ids=store_ids,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        fulfillment_type=fulfillment_type,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )

    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(ORDER_EXPORT_HEADERS)
    for o in rows:
        s = o.profit_snapshot
        fees = _extract_fee_breakdown_decimals(s)
        sku_detail = "; ".join(f"{it.sku} x{it.quantity}" for it in o.items)
        writer.writerow(
            [
                store_names.get(o.store_id, ""),
                o.posting_number,
                o.market_country,
                o.fulfillment_type.value,
                sku_detail,
                _lifecycle_label(s, o),
                o.ordered_date or "",
                o.shipped_date or "",
                o.delivered_date or "",
                dec_str(s.gross_sales_cny) if s and s.gross_sales_cny is not None else "",
                _fmt_rate(s.goods_rate_to_rub) if s else "",
                dec_str(s.platform_fees_original) if s and s.platform_fees_original is not None else "",
                dec_str(fees["commission"]) if fees["commission"] is not None else "",
                dec_str(fees["acquiring"]) if fees["acquiring"] is not None else "",
                dec_str(fees["logistics"]) if fees["logistics"] is not None else "",
                dec_str(fees["electronic_service"]) if fees["electronic_service"] is not None else "",
                dec_str(fees["contract_conclusion"]) if fees["contract_conclusion"] is not None else "",
                dec_str(fees["return_or_cancel"]) if fees["return_or_cancel"] is not None else "",
                dec_str(fees["other"]) if fees["other"] is not None else "",
                dec_str(s.platform_fees_cny) if s and s.platform_fees_cny is not None else "",
                dec_str(s.purchase_cost_cny) if s and s.purchase_cost_cny is not None else "",
                dec_str(s.net_profit_cny) if s and s.net_profit_cny is not None else "",
                dec_str(s.profit_margin_pct) if s and s.profit_margin_pct is not None else "",
                _missing_reasons_label(s),
            ]
        )

    filename_zh = _build_order_export_filename(
        "csv",
        store_id=store_id,
        store_names=store_names,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
    )
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers=build_download_headers(filename_zh, "lotmi_order_profits.csv"),
    )


@router.get("/export.xlsx")
def export_orders_xlsx(
    store_id: str | None = Query(default=None),
    date_axis: str = Query(default="ordered", pattern="^(ordered|shipped|delivered)$"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    fulfillment_type: FulfillmentType | None = Query(default=None),
    lifecycle_stage: LifecycleStage | None = Query(default=None),
    lifecycle_stages: list[LifecycleStage] | None = Query(default=None),
    returned_after_delivery: bool | None = Query(default=None),
    unshipped_only: bool | None = Query(default=None),
    completeness_status: CompletenessStatus | None = Query(default=None),
    market_country: str | None = Query(default=None),
    q: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator, UserRole.finance)),
    db: Session = Depends(get_db),
):
    store_ids = resolve_store_scope(actor, store_id)
    rows, store_names = _build_order_export_rows(
        db,
        store_ids=store_ids,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        fulfillment_type=fulfillment_type,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
        completeness_status=completeness_status,
        market_country=market_country,
        q=q,
    )

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "订单毛利明细"
    ws.append(ORDER_EXPORT_HEADERS)

    for o in rows:
        s = o.profit_snapshot
        fees = _extract_fee_breakdown_decimals(s)
        sku_detail = "; ".join(f"{it.sku} x{it.quantity}" for it in o.items)
        ws.append(
            [
                store_names.get(o.store_id, ""),
                o.posting_number,
                o.market_country,
                o.fulfillment_type.value,
                sku_detail,
                _lifecycle_label(s),
                o.ordered_date.isoformat() if o.ordered_date else "",
                o.shipped_date.isoformat() if o.shipped_date else "",
                o.delivered_date.isoformat() if o.delivered_date else "",
                float(s.gross_sales_cny) if s and s.gross_sales_cny is not None else None,
                float(s.goods_rate_to_rub) if s and s.goods_rate_to_rub is not None else None,
                float(s.platform_fees_original) if s and s.platform_fees_original is not None else None,
                float(fees["commission"]) if fees["commission"] is not None else None,
                float(fees["acquiring"]) if fees["acquiring"] is not None else None,
                float(fees["logistics"]) if fees["logistics"] is not None else None,
                float(fees["electronic_service"]) if fees["electronic_service"] is not None else None,
                float(fees["contract_conclusion"]) if fees["contract_conclusion"] is not None else None,
                float(fees["return_or_cancel"]) if fees["return_or_cancel"] is not None else None,
                float(fees["other"]) if fees["other"] is not None else None,
                float(s.platform_fees_cny) if s and s.platform_fees_cny is not None else None,
                float(s.purchase_cost_cny) if s and s.purchase_cost_cny is not None else None,
                float(s.net_profit_cny) if s and s.net_profit_cny is not None else None,
                float(s.profit_margin_pct) if s and s.profit_margin_pct is not None else None,
                _missing_reasons_label(s),
            ]
        )

    style_financial_sheet(
        ws,
        header_row=1,
        freeze_panes="C2",
        auto_filter=True,
        center_cols={3, 4, 6, 7, 8, 9},
        numeric_cols={12, 13, 14, 15, 16, 17, 18, 19},
        rate_cols={11},
        currency_cols={10, 20, 21, 22},
        percent_cols={23},
    )

    buf = io.BytesIO()
    wb.save(buf)
    filename_zh = _build_order_export_filename(
        "xlsx",
        store_id=store_id,
        store_names=store_names,
        date_axis=date_axis,
        date_from=date_from,
        date_to=date_to,
        lifecycle_stage=lifecycle_stage,
        lifecycle_stages=lifecycle_stages,
        returned_after_delivery=returned_after_delivery,
        unshipped_only=unshipped_only,
    )
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=build_download_headers(filename_zh, "lotmi_order_gross_profits.xlsx"),
    )


@router.get("/store-fees", response_model=StoreFeeBreakdownResponse)
def get_store_fees_breakdown(
    store_id: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> StoreFeeBreakdownResponse:
    store_ids = resolve_store_scope(actor, store_id)
    stmt = select(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.operation_type,
        FinanceTransaction.operation_name,
        FinanceTransaction.currency,
        func.count(FinanceTransaction.id).label("cnt"),
        func.sum(-FinanceTransaction.amount_original).label("fee_orig"),
    ).where(FinanceTransaction.is_store_level.is_(True))
    if store_ids is not None:
        stmt = stmt.where(FinanceTransaction.store_id.in_(store_ids))
    if date_from:
        stmt = stmt.where(FinanceTransaction.accrual_date >= date_from)
    if date_to:
        stmt = stmt.where(FinanceTransaction.accrual_date <= date_to)
    stmt = stmt.group_by(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.operation_type,
        FinanceTransaction.operation_name,
        FinanceTransaction.currency,
    )

    rate_cache: dict[date, Decimal | None] = {}
    by_op: dict[tuple[str, str, str], dict[str, object]] = {}
    by_day: dict[date, dict[str, object]] = {}
    adv_cny = Decimal("0")
    svc_cny = Decimal("0")
    other_cny = Decimal("0")
    total_rub = Decimal("0")
    total_count = 0

    for row in db.execute(stmt).all():
        fee_orig = Decimal(row.fee_orig or 0)
        cnt = int(row.cnt or 0)
        if fee_orig == 0:
            continue
        curr = (row.currency or "RUB").upper()
        fee_rub = Decimal("0")
        if curr == "CNY":
            fee_cny = q_money(fee_orig) or Decimal("0")
        elif curr == "RUB":
            fee_rub = fee_orig
            acc_day = row.accrual_date
            if acc_day not in rate_cache:
                rate_cache[acc_day] = find_effective_rate(db, "CNY", RatePurpose.SERVICES, acc_day)[0]
            rate = rate_cache[acc_day]
            if rate is None or rate <= 0:
                continue
            fee_cny = q_money(fee_orig / rate) or Decimal("0")
        else:
            continue

        total_count += cnt
        total_rub += fee_rub
        cat = str(row.category or "other")
        if cat == "advertising":
            adv_cny += fee_cny
        elif cat == "store_service":
            svc_cny += fee_cny
        else:
            other_cny += fee_cny

        op_type = str(row.operation_type or "")
        op_name = str(row.operation_name or "")
        op_key = (cat, op_type, op_name)
        if op_key not in by_op:
            by_op[op_key] = {"cnt": 0, "rub": Decimal("0"), "cny": Decimal("0")}
        by_op[op_key]["cnt"] = int(by_op[op_key]["cnt"]) + cnt
        by_op[op_key]["rub"] = Decimal(by_op[op_key]["rub"]) + fee_rub
        by_op[op_key]["cny"] = Decimal(by_op[op_key]["cny"]) + fee_cny

        acc_day = row.accrual_date
        if acc_day not in by_day:
            by_day[acc_day] = {
                "cnt": 0,
                "adv": Decimal("0"),
                "svc": Decimal("0"),
                "total_cny": Decimal("0"),
                "total_rub": Decimal("0"),
            }
        by_day[acc_day]["cnt"] = int(by_day[acc_day]["cnt"]) + cnt
        if cat == "advertising":
            by_day[acc_day]["adv"] = Decimal(by_day[acc_day]["adv"]) + fee_cny
        else:
            by_day[acc_day]["svc"] = Decimal(by_day[acc_day]["svc"]) + fee_cny
        by_day[acc_day]["total_cny"] = Decimal(by_day[acc_day]["total_cny"]) + fee_cny
        by_day[acc_day]["total_rub"] = Decimal(by_day[acc_day]["total_rub"]) + fee_rub

    total_cny = q_money(adv_cny + svc_cny + other_cny) or Decimal("0")
    items: list[StoreFeeBreakdownItem] = []
    for (cat, op_type, op_name), agg in sorted(
        by_op.items(), key=lambda kv: Decimal(kv[1]["cny"]), reverse=True
    ):
        item_cny = q_money(Decimal(agg["cny"])) or Decimal("0")
        item_rub = q_money(Decimal(agg["rub"])) or Decimal("0")
        share = (
            q_money((item_cny / total_cny) * Decimal("100"))
            if total_cny != 0
            else Decimal("0")
        )
        items.append(
            StoreFeeBreakdownItem(
                category=cat,
                operation_type=op_type,
                operation_name=op_name,
                label_zh=classify_accrual_operation(op_type, op_name, cat).label_zh,
                transaction_count=int(agg["cnt"]),
                amount_rub=dec_str(item_rub) or "0.00",
                amount_cny=dec_str(item_cny) or "0.00",
                share_pct=dec_str(share) or "0.00",
            )
        )

    daily: list[StoreFeeDailyItem] = []
    for acc_day, agg in sorted(by_day.items(), key=lambda kv: kv[0], reverse=True):
        daily.append(
            StoreFeeDailyItem(
                accrual_date=acc_day,
                transaction_count=int(agg["cnt"]),
                advertising_cny=dec_str(q_money(Decimal(agg["adv"]))) or "0.00",
                store_service_cny=dec_str(q_money(Decimal(agg["svc"]))) or "0.00",
                total_cny=dec_str(q_money(Decimal(agg["total_cny"]))) or "0.00",
                total_rub=dec_str(q_money(Decimal(agg["total_rub"]))) or "0.00",
            )
        )

    return StoreFeeBreakdownResponse(
        total_count=total_count,
        total_cny=dec_str(total_cny) or "0.00",
        total_rub=dec_str(q_money(total_rub)) or "0.00",
        advertising_fees_cny=dec_str(q_money(adv_cny)) or "0.00",
        store_service_fees_cny=dec_str(q_money(svc_cny)) or "0.00",
        other_store_fees_cny=dec_str(q_money(other_cny)) or "0.00",
        items=items,
        daily=daily,
    )


@router.get("/finance-tree", response_model=FinanceAccrualTreeResponse)
def get_finance_accrual_tree(
    store_id: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> FinanceAccrualTreeResponse:
    store_ids = resolve_store_scope(actor, store_id)
    sign_expr = case((FinanceTransaction.amount_original >= 0, "pos"), else_="neg")
    stmt = select(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.is_store_level,
        FinanceTransaction.operation_type,
        FinanceTransaction.operation_name,
        FinanceTransaction.currency,
        sign_expr.label("sign_bucket"),
        func.count(FinanceTransaction.id).label("cnt"),
        func.sum(FinanceTransaction.amount_original).label("amt_orig"),
    )
    if store_ids is not None:
        stmt = stmt.where(FinanceTransaction.store_id.in_(store_ids))
    if date_from:
        stmt = stmt.where(FinanceTransaction.accrual_date >= date_from)
    if date_to:
        stmt = stmt.where(FinanceTransaction.accrual_date <= date_to)
    stmt = stmt.group_by(
        FinanceTransaction.accrual_date,
        FinanceTransaction.category,
        FinanceTransaction.is_store_level,
        FinanceTransaction.operation_type,
        FinanceTransaction.operation_name,
        FinanceTransaction.currency,
        sign_expr,
    )

    rate_cache: dict[tuple[RatePurpose, date], Decimal | None] = {}

    def _to_cny(amt_orig: Decimal, currency: str, purpose: RatePurpose, acc_day: date) -> tuple[Decimal, Decimal]:
        curr = (currency or "RUB").upper()
        if curr == "CNY":
            return Decimal("0"), q_money(amt_orig) or Decimal("0")
        if curr == "RUB":
            cache_key = (purpose, acc_day)
            if cache_key not in rate_cache:
                rate_cache[cache_key] = find_effective_rate(db, "CNY", purpose, acc_day)[0]
            rate = rate_cache[cache_key]
            if rate is None or rate <= 0:
                return amt_orig, Decimal("0")
            return amt_orig, q_money(amt_orig / rate) or Decimal("0")
        return Decimal("0"), Decimal("0")

    # Accumulators
    def _new_acc() -> dict[str, object]:
        return {"cnt": 0, "rub": Decimal("0"), "cny": Decimal("0"), "is_store_level": False}

    sales_acc = _new_acc()
    returns_acc = _new_acc()
    comm_charge_acc = _new_acc()
    comm_refund_acc = _new_acc()

    delivery_items: dict[tuple[str, str], dict[str, object]] = {}
    promo_items: dict[tuple[str, str], dict[str, object]] = {}
    fine_items: dict[tuple[str, str], dict[str, object]] = {}
    partner_items: dict[tuple[str, str], dict[str, object]] = {}
    other_accrual_items: dict[tuple[str, str], dict[str, object]] = {}
    by_day_store: dict[date, dict[str, object]] = {}

    total_count = 0
    net_accrual_rub = Decimal("0")
    net_accrual_cny = Decimal("0")

    def _add_to(acc: dict[str, object], cnt: int, rub: Decimal, cny: Decimal, is_store_level: bool) -> None:
        acc["cnt"] = int(acc["cnt"]) + cnt
        acc["rub"] = Decimal(acc["rub"]) + rub
        acc["cny"] = Decimal(acc["cny"]) + cny
        if is_store_level:
            acc["is_store_level"] = True

    def _add_bucket(
        bucket: dict[tuple[str, str], dict[str, object]],
        op_type: str,
        op_name: str,
        cnt: int,
        rub: Decimal,
        cny: Decimal,
        is_store_level: bool,
    ) -> None:
        key = (op_type, op_name)
        if key not in bucket:
            bucket[key] = _new_acc()
        _add_to(bucket[key], cnt, rub, cny, is_store_level)

    for row in db.execute(stmt).all():
        amt_orig = Decimal(row.amt_orig or 0)
        cnt = int(row.cnt or 0)
        if amt_orig == 0 and cnt == 0:
            continue
        cat = str(row.category or "other")
        op_type = str(row.operation_type or "")
        op_name = str(row.operation_name or "")
        is_store_lvl = bool(row.is_store_level)
        purpose = RatePurpose.GOODS if cat == "sale" else RatePurpose.SERVICES
        rub, cny = _to_cny(amt_orig, str(row.currency or "RUB"), purpose, row.accrual_date)

        total_count += cnt
        net_accrual_rub += rub
        net_accrual_cny += cny

        if is_store_lvl:
            acc_day = row.accrual_date
            if acc_day not in by_day_store:
                by_day_store[acc_day] = {
                    "cnt": 0,
                    "adv": Decimal("0"),
                    "svc": Decimal("0"),
                    "total_cny": Decimal("0"),
                    "total_rub": Decimal("0"),
                }
            by_day_store[acc_day]["cnt"] = int(by_day_store[acc_day]["cnt"]) + cnt
            fee_cny = -cny
            fee_rub = -rub
            if cat == "advertising":
                by_day_store[acc_day]["adv"] = Decimal(by_day_store[acc_day]["adv"]) + fee_cny
            else:
                by_day_store[acc_day]["svc"] = Decimal(by_day_store[acc_day]["svc"]) + fee_cny
            by_day_store[acc_day]["total_cny"] = Decimal(by_day_store[acc_day]["total_cny"]) + fee_cny
            by_day_store[acc_day]["total_rub"] = Decimal(by_day_store[acc_day]["total_rub"]) + fee_rub

        if cat == "sale":
            if row.sign_bucket == "pos":
                _add_to(sales_acc, cnt, rub, cny, is_store_lvl)
            else:
                _add_to(returns_acc, cnt, rub, cny, is_store_lvl)
        elif cat == "commission":
            if row.sign_bucket == "neg":
                _add_to(comm_charge_acc, cnt, rub, cny, is_store_lvl)
            else:
                _add_to(comm_refund_acc, cnt, rub, cny, is_store_lvl)
        else:
            cls = classify_accrual_operation(op_type, op_name, cat)
            if cls.bucket == "partner_services":
                _add_bucket(partner_items, op_type, op_name, cnt, rub, cny, is_store_lvl)
            elif cls.bucket == "promotion_and_ads":
                _add_bucket(promo_items, op_type, op_name, cnt, rub, cny, is_store_lvl)
            elif cls.bucket == "fines":
                _add_bucket(fine_items, op_type, op_name, cnt, rub, cny, is_store_lvl)
            elif cls.bucket == "delivery_services":
                _add_bucket(delivery_items, op_type, op_name, cnt, rub, cny, is_store_lvl)
            else:
                _add_bucket(other_accrual_items, op_type, op_name, cnt, rub, cny, is_store_lvl)

    net_sales_rub = Decimal(sales_acc["rub"]) + Decimal(returns_acc["rub"])
    net_sales_cny = Decimal(sales_acc["cny"]) + Decimal(returns_acc["cny"])

    def _pct(rub_val: Decimal) -> str | None:
        if net_sales_rub <= 0:
            return None
        val = (abs(rub_val) / net_sales_rub) * Decimal("100")
        return f"{val.quantize(Decimal('0.1'))}"

    def _build_leaf_nodes(bucket: dict[tuple[str, str], dict[str, object]], prefix: str) -> list[FinanceTreeNode]:
        out: list[FinanceTreeNode] = []
        for (op_type, op_name), agg in sorted(
            bucket.items(), key=lambda kv: abs(Decimal(kv[1]["rub"])), reverse=True
        ):
            rub = Decimal(agg["rub"])
            cny = Decimal(agg["cny"])
            label = classify_accrual_operation(op_type, op_name, "").label_zh
            subtitle = f"{op_type} · {op_name}" if op_name and op_name != op_type else op_type or None
            out.append(
                FinanceTreeNode(
                    key=f"{prefix}:{op_type}:{op_name}",
                    label=label,
                    subtitle=subtitle,
                    transaction_count=int(agg["cnt"]),
                    amount_rub=dec_str(q_money(rub)) or "0.00",
                    amount_cny=dec_str(q_money(cny)) or "0.00",
                    share_pct=_pct(rub),
                    is_store_level=bool(agg["is_store_level"]),
                )
            )
        return out

    def _sum_group(
        key: str,
        label: str,
        children: list[FinanceTreeNode],
        *,
        is_store_level: bool = False,
    ) -> FinanceTreeNode:
        cnt = sum(c.transaction_count for c in children)
        rub = sum((Decimal(c.amount_rub) for c in children), Decimal("0"))
        cny = sum((Decimal(c.amount_cny) for c in children), Decimal("0"))
        return FinanceTreeNode(
            key=key,
            label=label,
            transaction_count=cnt,
            amount_rub=dec_str(q_money(rub)) or "0.00",
            amount_cny=dec_str(q_money(cny)) or "0.00",
            share_pct=_pct(rub),
            is_store_level=is_store_level,
            children=children,
        )

    # Build Platform Services & Fines tree (matches Ozon Seller Center structure)
    comm_children: list[FinanceTreeNode] = []
    if int(comm_charge_acc["cnt"]) > 0:
        comm_children.append(
            FinanceTreeNode(
                key="commission:charge",
                label="销售代理佣金",
                subtitle="订单成交佣金扣减",
                transaction_count=int(comm_charge_acc["cnt"]),
                amount_rub=dec_str(q_money(Decimal(comm_charge_acc["rub"]))) or "0.00",
                amount_cny=dec_str(q_money(Decimal(comm_charge_acc["cny"]))) or "0.00",
                share_pct=_pct(Decimal(comm_charge_acc["rub"])),
            )
        )
    if int(comm_refund_acc["cnt"]) > 0:
        comm_children.append(
            FinanceTreeNode(
                key="commission:refund",
                label="代理佣金退还",
                subtitle="退货订单佣金返还",
                transaction_count=int(comm_refund_acc["cnt"]),
                amount_rub=dec_str(q_money(Decimal(comm_refund_acc["rub"]))) or "0.00",
                amount_cny=dec_str(q_money(Decimal(comm_refund_acc["cny"]))) or "0.00",
                share_pct=_pct(Decimal(comm_refund_acc["rub"])),
            )
        )

    platform_children: list[FinanceTreeNode] = []
    if comm_children:
        platform_children.append(_sum_group("commission", "平台佣金", comm_children))
    delivery_nodes = _build_leaf_nodes(delivery_items, "delivery")
    if delivery_nodes:
        platform_children.append(_sum_group("delivery_services", "配送服务", delivery_nodes))
    promo_nodes = _build_leaf_nodes(promo_items, "promo")
    if promo_nodes:
        platform_children.append(_sum_group("promotion_and_ads", "推广和广告", promo_nodes, is_store_level=True))
    fine_nodes = _build_leaf_nodes(fine_items, "fines")
    if fine_nodes:
        platform_children.append(_sum_group("fines", "罚款", fine_nodes))

    nodes: list[FinanceTreeNode] = [
        FinanceTreeNode(
            key="sales",
            label="销售",
            subtitle="正向销售商品应计收入",
            transaction_count=int(sales_acc["cnt"]),
            amount_rub=dec_str(q_money(Decimal(sales_acc["rub"]))) or "0.00",
            amount_cny=dec_str(q_money(Decimal(sales_acc["cny"]))) or "0.00",
            share_pct=None,
        ),
        FinanceTreeNode(
            key="returns",
            label="退货",
            subtitle="买家退货冲减",
            transaction_count=int(returns_acc["cnt"]),
            amount_rub=dec_str(q_money(Decimal(returns_acc["rub"]))) or "0.00",
            amount_cny=dec_str(q_money(Decimal(returns_acc["cny"]))) or "0.00",
            share_pct=_pct(Decimal(returns_acc["rub"])),
        ),
    ]
    if platform_children:
        nodes.append(_sum_group("platform_services", "平台服务费与罚款", platform_children))

    partner_nodes = _build_leaf_nodes(partner_items, "partner")
    if partner_nodes:
        nodes.append(_sum_group("partner_services", "合作伙伴服务", partner_nodes))

    other_accrual_nodes = _build_leaf_nodes(other_accrual_items, "other_accrual")
    if other_accrual_nodes:
        other_group = _sum_group("other_accruals", "其他应计项目", other_accrual_nodes)
        other_group.share_pct = None
        for child in other_group.children:
            child.share_pct = None
        nodes.append(other_group)

    daily: list[StoreFeeDailyItem] = []
    for acc_day, agg in sorted(by_day_store.items(), key=lambda kv: kv[0], reverse=True):
        daily.append(
            StoreFeeDailyItem(
                accrual_date=acc_day,
                transaction_count=int(agg["cnt"]),
                advertising_cny=dec_str(q_money(Decimal(agg["adv"]))) or "0.00",
                store_service_cny=dec_str(q_money(Decimal(agg["svc"]))) or "0.00",
                total_cny=dec_str(q_money(Decimal(agg["total_cny"]))) or "0.00",
                total_rub=dec_str(q_money(Decimal(agg["total_rub"]))) or "0.00",
            )
        )

    return FinanceAccrualTreeResponse(
        total_count=total_count,
        net_sales_rub=dec_str(q_money(net_sales_rub)) or "0.00",
        net_sales_cny=dec_str(q_money(net_sales_cny)) or "0.00",
        net_accrual_rub=dec_str(q_money(net_accrual_rub)) or "0.00",
        net_accrual_cny=dec_str(q_money(net_accrual_cny)) or "0.00",
        nodes=nodes,
        daily=daily,
    )


@router.get("/{order_id}", response_model=OrderProfitDetailResponse)
def get_order_detail(
    order_id: str,
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> OrderProfitDetailResponse:
    order = db.get(Order, order_id)
    if not order:
        raise AppError("订单不存在", status_code=404, code="ORDER_NOT_FOUND")
    require_store_access(actor, order.store_id)
    store = db.get(Store, order.store_id)
    return _serialize_order(order, store.name if store else "未知店铺", include_detail=True)


logger = logging.getLogger(__name__)
_RECOMPUTE_LOCK = threading.Lock()
_RECOMPUTE_JOBS: dict[str, dict] = {}


def _update_recompute_job(job_id: str, **fields: object) -> None:
    with _RECOMPUTE_LOCK:
        job = _RECOMPUTE_JOBS.get(job_id)
        if job is not None:
            job.update(fields)


def _run_recompute_job(
    job_id: str,
    bind: Engine | Connection,
    target_scopes: list[str | None],
    store_ids: list[str] | None,
) -> None:
    from app.modules.settlement.service import sync_cogs_entries_for_unlocked_months
    from app.modules.sync.service import (
        backfill_delivered_dates_from_accruals,
        backfill_fbp_fbo_shipped_dates,
        repair_cancelled_unshipped_dates,
    )

    session_factory = sessionmaker(bind=bind, autoflush=False, autocommit=False, expire_on_commit=False)
    try:
        with session_factory() as db:
            for sid in target_scopes:
                repair_cancelled_unshipped_dates(db, store_id=sid)
                backfill_fbp_fbo_shipped_dates(db, store_id=sid)
                backfill_delivered_dates_from_accruals(db, store_id=sid)

            stmt = select(Order).options(selectinload(Order.items), selectinload(Order.profit_snapshot))
            if store_ids is not None:
                stmt = stmt.where(Order.store_id.in_(store_ids))
            orders = list(db.scalars(stmt).all())
            total = len(orders)
            _update_recompute_job(job_id, phase="computing", total=total, processed=0, progress_pct=5)

            cache = ProfitComputeCache(db, orders)
            for idx, order in enumerate(orders, start=1):
                compute_order_profit(db, order, cache=cache)
                if idx % 20 == 0 or idx == total:
                    pct = 5 + int(idx / total * 85) if total > 0 else 90
                    _update_recompute_job(job_id, processed=idx, progress_pct=pct)

            db.commit()
            _update_recompute_job(job_id, phase="cogs", progress_pct=92)

            for sid in target_scopes:
                sync_cogs_entries_for_unlocked_months(db, store_id=sid)

            _update_recompute_job(job_id, status="done", phase="done", processed=total, progress_pct=100)
    except Exception as exc:
        logger.exception("Background full order recompute failed")
        _update_recompute_job(job_id, status="failed", phase="failed", error=str(exc))


@router.post("/recompute", response_model=RecomputeStatusResponse)
def recompute_all_orders(
    background_tasks: BackgroundTasks,
    store_id: str | None = Query(default=None),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> RecomputeStatusResponse:
    store_ids = resolve_store_scope(actor, store_id)
    target_scopes: list[str | None] = [None] if store_ids is None else list(store_ids)

    job_id = str(uuid4())
    initial = {
        "job_id": job_id,
        "status": "running",
        "phase": "preparing",
        "total": 0,
        "processed": 0,
        "progress_pct": 0,
        "error": None,
    }
    with _RECOMPUTE_LOCK:
        _RECOMPUTE_JOBS[job_id] = initial

    background_tasks.add_task(
        _run_recompute_job,
        job_id,
        db.get_bind(),
        target_scopes,
        list(store_ids) if store_ids is not None else None,
    )
    return RecomputeStatusResponse(**initial)


@router.get("/recompute/{job_id}", response_model=RecomputeStatusResponse)
def get_recompute_status(
    job_id: str,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
) -> RecomputeStatusResponse:
    with _RECOMPUTE_LOCK:
        job = _RECOMPUTE_JOBS.get(job_id)
        if not job:
            raise AppError("重算任务不存在", status_code=404, code="RECOMPUTE_JOB_NOT_FOUND")
        return RecomputeStatusResponse(**job)
