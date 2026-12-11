import json
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.decimal_utils import q_money
from app.core.time_utils import utcnow
from app.modules.costs.service import find_effective_cost
from app.modules.fee_rules.models import FeeType
from app.modules.fee_rules.service import ensure_default_fee_rules, evaluate_fee_rule, match_fee_rule
from app.modules.rates.models import RatePurpose
from app.modules.rates.service import find_effective_rate

from .models import (
    CompletenessStatus,
    FinanceTransaction,
    LifecycleStage,
    Order,
    OrderItem,
    OrderProfitSnapshot,
)

CANCELLED_STATUSES = {"cancelled", "canceled", "returned", "client_arbitration", "arbitration"}
DELIVERED_STATUSES = {"delivered"}
IN_TRANSIT_STATUSES = {"delivering", "driver_pickup", "sent_by_seller", "in_transit", "awaiting_deliver"}


def derive_lifecycle_stage(order: Order) -> LifecycleStage:
    st = (order.platform_status or "").lower()
    if st in CANCELLED_STATUSES:
        return LifecycleStage.cancelled_or_returned
    if order.delivered_at is not None or st in DELIVERED_STATUSES:
        return LifecycleStage.fulfilled
    if order.shipped_at is not None or st in IN_TRANSIT_STATUSES:
        return LifecycleStage.in_transit
    return LifecycleStage.pending_shipment


def _convert_to_cny(amount_original: Decimal, currency: str, cny_to_rub: Decimal | None) -> Decimal | None:
    curr = currency.upper()
    if curr == "CNY":
        return q_money(amount_original)
    if curr == "RUB":
        if cny_to_rub is None or cny_to_rub <= 0:
            return None
        return q_money(amount_original / cny_to_rub)
    return None


def compute_order_profit(db: Session, order: Order) -> OrderProfitSnapshot:
    """Compute unified '一单到底' profit snapshot. Missing cost/rate => None, never faked as 0."""
    ensure_default_fee_rules(db)
    lifecycle = derive_lifecycle_stage(order)
    ref_date: date | None = order.delivered_date or order.shipped_date or order.ordered_date
    cost_ref_date: date | None = order.shipped_date or order.ordered_date

    missing_reasons: list[str] = []
    breakdown: list[dict] = []

    goods_rate, goods_rate_date, goods_rate_src = find_effective_rate(db, "CNY", RatePurpose.GOODS, ref_date)
    services_rate, services_rate_date, services_rate_src = find_effective_rate(
        db, "CNY", RatePurpose.SERVICES, ref_date
    )

    gross_orig = Decimal(order.gross_sales_original or Decimal("0"))
    if order.original_currency.upper() == "RUB" and goods_rate is None:
        missing_reasons.append("missing_goods_rate")
    gross_cny = _convert_to_cny(gross_orig, order.original_currency, goods_rate)

    # Fetch actual order-level finance transactions
    txs = db.scalars(
        select(FinanceTransaction).where(
            FinanceTransaction.store_id == order.store_id,
            FinanceTransaction.posting_number == order.posting_number,
            FinanceTransaction.is_store_level.is_(False),
        )
    ).all()

    actual_by_cat: dict[str, Decimal] = {}
    for tx in txs:
        if tx.category == "sale":
            continue
        # Finance transactions for fees are negative on platform; store positive fee magnitude
        fee_mag = -Decimal(tx.amount_original)
        actual_by_cat[tx.category] = actual_by_cat.get(tx.category, Decimal("0")) + fee_mag

    total_qty = sum(max(1, i.quantity) for i in order.items) or 1
    used_estimate = False
    total_fees_orig = Decimal("0")

    if lifecycle == LifecycleStage.cancelled_or_returned:
        # Cancelled/returned: only count actual recorded platform fees (e.g. return/cancel logistics)
        for cat, amt in actual_by_cat.items():
            total_fees_orig += amt
            breakdown.append(
                {
                    "category": cat,
                    "label": _fee_label(cat),
                    "amount_original": str(q_money(amt)),
                    "currency": order.original_currency,
                    "source": "actual",
                    "formula": "平台实际财务流水汇总",
                }
            )
    else:
        fee_categories = [
            ("commission", FeeType.commission),
            ("acquiring", FeeType.acquiring),
            ("electronic_service", FeeType.electronic_service),
            ("contract_conclusion", FeeType.contract_conclusion),
            ("logistics", FeeType.logistics),
        ]
        for cat_key, fee_type in fee_categories:
            if cat_key in actual_by_cat:
                amt = q_money(actual_by_cat[cat_key]) or Decimal("0")
                total_fees_orig += amt
                breakdown.append(
                    {
                        "category": cat_key,
                        "label": _fee_label(cat_key),
                        "amount_original": str(amt),
                        "currency": order.original_currency,
                        "source": "actual",
                        "formula": "平台实际财务流水",
                    }
                )
                continue

            # Commission from order items payload if available
            if cat_key == "commission":
                item_comm = _estimate_commission_from_items(order.items)
                if item_comm is not None:
                    used_estimate = True
                    total_fees_orig += item_comm
                    breakdown.append(
                        {
                            "category": cat_key,
                            "label": _fee_label(cat_key),
                            "amount_original": str(item_comm),
                            "currency": order.original_currency,
                            "source": "rule_estimate",
                            "formula": "商品接口佣金比例/金额估算",
                        }
                    )
                    continue

            if ref_date is not None:
                rule = match_fee_rule(db, order.store_id, fee_type, ref_date)
                if rule is not None:
                    est = evaluate_fee_rule(rule, gross_orig, total_qty)
                    used_estimate = True
                    total_fees_orig += est
                    breakdown.append(
                        {
                            "category": cat_key,
                            "label": _fee_label(cat_key),
                            "amount_original": str(est),
                            "currency": rule.currency,
                            "source": "rule_estimate",
                            "formula": f"规则「{rule.name}」({rule.calc_mode.value}: {rule.rate_value})",
                        }
                    )
                    continue

        # Any other actual fee categories
        known = {c for c, _ in fee_categories}
        for cat, amt in actual_by_cat.items():
            if cat not in known:
                q_amt = q_money(amt) or Decimal("0")
                total_fees_orig += q_amt
                breakdown.append(
                    {
                        "category": cat,
                        "label": _fee_label(cat),
                        "amount_original": str(q_amt),
                        "currency": order.original_currency,
                        "source": "actual",
                        "formula": "平台实际其他费用流水",
                    }
                )

    total_fees_orig = q_money(total_fees_orig) or Decimal("0")
    if total_fees_orig != 0 and order.original_currency.upper() == "RUB" and services_rate is None:
        missing_reasons.append("missing_services_rate")
    platform_fees_cny = (
        Decimal("0.00")
        if total_fees_orig == 0
        else _convert_to_cny(total_fees_orig, order.original_currency, services_rate)
    )

    # Purchase cost (always deducted for non-cancelled orders; missing SKU cost => None!)
    purchase_cost_cny: Decimal | None = Decimal("0.00")
    if lifecycle == LifecycleStage.cancelled_or_returned:
        purchase_cost_cny = Decimal("0.00")
    else:
        acc_cost = Decimal("0")
        for item in order.items:
            unit_cost, cost_ver = find_effective_cost(db, order.store_id, item.sku, cost_ref_date)
            if unit_cost is None:
                purchase_cost_cny = None
                if "missing_cost" not in missing_reasons:
                    missing_reasons.append("missing_cost")
                breakdown.append(
                    {
                        "category": "purchase_cost",
                        "label": f"采购成本 ({item.sku})",
                        "amount_original": None,
                        "currency": "CNY",
                        "source": "missing",
                        "formula": f"缺少 {cost_ref_date} 生效的 SKU 采购成本版本",
                    }
                )
            else:
                line_cost = q_money(unit_cost * Decimal(item.quantity)) or Decimal("0")
                acc_cost += line_cost
                breakdown.append(
                    {
                        "category": "purchase_cost",
                        "label": f"采购成本 ({item.sku} × {item.quantity})",
                        "amount_original": str(line_cost),
                        "currency": "CNY",
                        "source": "actual",
                        "formula": f"单价 ¥{unit_cost:.2f}（生效日 {cost_ver.effective_from}）",
                    }
                )
        if purchase_cost_cny is not None:
            purchase_cost_cny = q_money(acc_cost)

    # Net profit CNY
    net_profit_cny: Decimal | None = None
    profit_margin_pct: Decimal | None = None
    if lifecycle == LifecycleStage.cancelled_or_returned:
        if platform_fees_cny is not None:
            net_profit_cny = q_money(-platform_fees_cny)
    else:
        if gross_cny is not None and platform_fees_cny is not None and purchase_cost_cny is not None:
            net_profit_cny = q_money(gross_cny - platform_fees_cny - purchase_cost_cny)
            if gross_cny > 0 and net_profit_cny is not None:
                profit_margin_pct = q_money(net_profit_cny * Decimal("100") / gross_cny)

    if missing_reasons:
        completeness = CompletenessStatus.incomplete
    elif used_estimate:
        completeness = CompletenessStatus.estimated
    else:
        completeness = CompletenessStatus.complete_actual

    snap = order.profit_snapshot
    if snap is None:
        snap = OrderProfitSnapshot(order_id=order.id)
        db.add(snap)

    snap.lifecycle_stage = lifecycle
    snap.completeness_status = completeness
    snap.gross_sales_original = gross_orig
    snap.gross_sales_cny = gross_cny
    snap.platform_fees_original = total_fees_orig
    snap.platform_fees_cny = platform_fees_cny
    snap.purchase_cost_cny = purchase_cost_cny
    snap.net_profit_cny = net_profit_cny
    snap.profit_margin_pct = profit_margin_pct
    snap.goods_rate_to_rub = goods_rate
    snap.services_rate_to_rub = services_rate
    snap.missing_reasons_json = json.dumps(missing_reasons, ensure_ascii=False)
    snap.breakdown_json = json.dumps(breakdown, ensure_ascii=False)
    snap.computed_at = utcnow()
    return snap


def recompute_orders_for_sku(db: Session, store_id: str, sku: str) -> int:
    orders = db.scalars(
        select(Order)
        .join(OrderItem, OrderItem.order_id == Order.id)
        .where(Order.store_id == store_id, OrderItem.sku == sku)
        .distinct()
    ).all()
    for order in orders:
        compute_order_profit(db, order)
    return len(orders)


def _estimate_commission_from_items(items: list[OrderItem]) -> Decimal | None:
    total = Decimal("0")
    found = False
    for item in items:
        if item.commission_amount_original is not None and item.commission_amount_original > 0:
            total += Decimal(item.commission_amount_original)
            found = True
        elif item.commission_percent is not None and item.commission_percent > 0:
            total += Decimal(item.line_total_original) * Decimal(item.commission_percent) / Decimal("100")
            found = True
    return q_money(total) if found else None


def _fee_label(cat: str) -> str:
    return {
        "commission": "平台销售佣金",
        "acquiring": "收单费用",
        "electronic_service": "电子服务费",
        "contract_conclusion": "合同订立费",
        "logistics": "跨境/平台物流费",
        "return_or_cancel": "取消/退货费用",
        "other": "其他订单费用",
    }.get(cat, cat)
