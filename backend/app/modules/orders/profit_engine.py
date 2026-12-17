import json
import logging
from datetime import date
from decimal import ROUND_DOWN, Decimal

from sqlalchemy import func, select
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.core.decimal_utils import q_money
from app.core.time_utils import utcnow
from app.modules.costs.service import find_effective_cost
from app.modules.fee_rules.models import FeeCalcMode, FeeType
from app.modules.fee_rules.service import ensure_default_fee_rules, evaluate_fee_rule, match_fee_rule
from app.modules.pricing.calculator import compute_shipping_cny, select_tariff
from app.modules.pricing.models import PricingLogisticsTariff, PricingScenario
from app.modules.pricing.schemas import PricingCalculateRequest
from app.modules.pricing.seed import ensure_default_pricing_tariffs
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
ALLOC_STEP = Decimal("0.0001")


def _split_amount(amount: Decimal, weights: list[Decimal]) -> list[Decimal]:
    """Deterministically split amount across weights with exact remainder on the last entry."""
    if not weights:
        return []
    if len(weights) == 1:
        return [amount]
    total = sum(weights, Decimal("0"))
    if total <= 0:
        weights = [Decimal("1") for _ in weights]
        total = Decimal(len(weights))
    parts = [(amount * w / total).quantize(ALLOC_STEP, rounding=ROUND_DOWN) for w in weights[:-1]]
    return [*parts, amount - sum(parts, Decimal("0"))]


def _allocate_order_level_tx(
    tx: FinanceTransaction,
    order: Order,
    siblings: list[Order],
) -> Decimal | None:
    """Attribute a 2-part order_number transaction (e.g. Acquiring) to this posting without double-counting."""
    amt = Decimal(tx.amount_original)
    if len(siblings) <= 1:
        return amt

    if tx.item_sku:
        sku_siblings = [
            s for s in siblings if any(i.sku == tx.item_sku and i.quantity > 0 for i in s.items)
        ]
        if len(sku_siblings) == 1:
            return amt if sku_siblings[0].id == order.id else None
        if len(sku_siblings) > 1:
            if tx.item_quantity is not None:
                exact = [
                    s
                    for s in sku_siblings
                    if sum(i.quantity for i in s.items if i.sku == tx.item_sku) == tx.item_quantity
                ]
                if len(exact) == 1:
                    return amt if exact[0].id == order.id else None
            weights = [
                sum(
                    (Decimal(i.line_total_original or Decimal("0")) for i in s.items if i.sku == tx.item_sku),
                    Decimal("0"),
                )
                for s in sku_siblings
            ]
            if sum(weights, Decimal("0")) <= 0:
                weights = [
                    Decimal(sum(i.quantity for i in s.items if i.sku == tx.item_sku))
                    for s in sku_siblings
                ]
            parts = _split_amount(amt, weights)
            for sib, part in zip(sku_siblings, parts, strict=False):
                if sib.id == order.id:
                    return part
            return None

    weights = [Decimal(s.gross_sales_original or Decimal("0")) for s in siblings]
    parts = _split_amount(amt, weights)
    for sib, part in zip(siblings, parts, strict=False):
        if sib.id == order.id:
            return part
    return None


def _load_order_finance_transactions(
    db: Session,
    order: Order,
) -> list[tuple[FinanceTransaction, Decimal]]:
    """Load posting-level accruals plus attributed 2-part order_number accruals (such as Acquiring)."""
    direct_txs = db.scalars(
        select(FinanceTransaction).where(
            FinanceTransaction.store_id == order.store_id,
            FinanceTransaction.posting_number == order.posting_number,
            FinanceTransaction.is_store_level.is_(False),
        )
    ).all()
    results: list[tuple[FinanceTransaction, Decimal]] = [
        (tx, Decimal(tx.amount_original)) for tx in direct_txs
    ]

    if order.order_number and order.order_number != order.posting_number:
        order_level_txs = db.scalars(
            select(FinanceTransaction).where(
                FinanceTransaction.store_id == order.store_id,
                FinanceTransaction.posting_number == order.order_number,
                FinanceTransaction.is_store_level.is_(False),
            )
        ).all()
        if order_level_txs:
            siblings = list(
                db.scalars(
                    select(Order)
                    .options(selectinload(Order.items))
                    .where(
                        Order.store_id == order.store_id,
                        Order.order_number == order.order_number,
                    )
                    .order_by(Order.posting_number.asc())
                ).all()
            )
            if not any(s.id == order.id for s in siblings):
                siblings.append(order)
                siblings.sort(key=lambda s: s.posting_number)
            for tx in order_level_txs:
                alloc = _allocate_order_level_tx(tx, order, siblings)
                if alloc is not None and alloc != 0:
                    results.append((tx, alloc))
    return results


class ProfitComputeCache:
    """In-memory lookup & preloaded transaction cache for fast batch profit recomputation."""

    def __init__(self, db: Session, orders: list[Order]) -> None:
        ensure_default_fee_rules(db)
        self.rates: dict[tuple[str, RatePurpose, date | None], tuple[Decimal | None, object, object]] = {}
        self.costs: dict[tuple[str, str, date | None], tuple[Decimal | None, object]] = {}
        self.fee_rules: dict[tuple[str, FeeType, date], object] = {}
        self.tariffs: list[PricingLogisticsTariff] | None = None
        self.pricing_scenarios: dict[tuple[str, str], PricingScenario | None] = {}
        self.tx_by_posting: dict[tuple[str, str], list[FinanceTransaction]] = {}
        self.siblings_by_order_num: dict[tuple[str, str], list[Order]] = {}

        store_ids = sorted({o.store_id for o in orders})
        if not store_ids:
            return

        txs = db.scalars(
            select(FinanceTransaction).where(
                FinanceTransaction.store_id.in_(store_ids),
                FinanceTransaction.is_store_level.is_(False),
            )
        ).all()
        for tx in txs:
            self.tx_by_posting.setdefault((tx.store_id, tx.posting_number), []).append(tx)

        needed_nums = sorted(
            {
                o.order_number
                for o in orders
                if o.order_number
                and o.order_number != o.posting_number
                and (o.store_id, o.order_number) in self.tx_by_posting
            }
        )
        if needed_nums:
            sibs = db.scalars(
                select(Order)
                .options(selectinload(Order.items))
                .where(
                    Order.store_id.in_(store_ids),
                    Order.order_number.in_(needed_nums),
                )
                .order_by(Order.posting_number.asc())
            ).all()
            for s in sibs:
                if s.order_number:
                    self.siblings_by_order_num.setdefault((s.store_id, s.order_number), []).append(s)

    def get_rate(self, db: Session, currency: str, purpose: RatePurpose, target_date: date | None):
        key = (currency, purpose, target_date)
        val = self.rates.get(key)
        if val is None:
            val = find_effective_rate(db, currency, purpose, target_date)
            self.rates[key] = val
        return val

    def get_cost(self, db: Session, store_id: str, sku: str, target_date: date | None):
        key = (store_id, sku, target_date)
        val = self.costs.get(key)
        if val is None:
            val = find_effective_cost(db, store_id, sku, target_date)
            self.costs[key] = val
        return val

    def get_fee_rule(self, db: Session, store_id: str, fee_type: FeeType, target_date: date):
        key = (store_id, fee_type, target_date)
        if key not in self.fee_rules:
            self.fee_rules[key] = match_fee_rule(db, store_id, fee_type, target_date)
        return self.fee_rules[key]

    def get_tariffs(self, db: Session) -> list[PricingLogisticsTariff]:
        if self.tariffs is None:
            ensure_default_pricing_tariffs(db)
            self.tariffs = list(
                db.scalars(
                    select(PricingLogisticsTariff).where(PricingLogisticsTariff.is_active.is_(True))
                ).all()
            )
        return self.tariffs

    def get_pricing_scenario(self, db: Session, store_id: str, sku: str) -> PricingScenario | None:
        key = (store_id, sku)
        if key not in self.pricing_scenarios:
            self.pricing_scenarios[key] = _find_latest_pricing_scenario(db, store_id, sku)
        return self.pricing_scenarios[key]

    def load_order_txs(self, order: Order) -> list[tuple[FinanceTransaction, Decimal]]:
        direct_txs = self.tx_by_posting.get((order.store_id, order.posting_number), [])
        results: list[tuple[FinanceTransaction, Decimal]] = [
            (tx, Decimal(tx.amount_original)) for tx in direct_txs
        ]
        if order.order_number and order.order_number != order.posting_number:
            order_level_txs = self.tx_by_posting.get((order.store_id, order.order_number), [])
            if order_level_txs:
                siblings = list(self.siblings_by_order_num.get((order.store_id, order.order_number), []))
                if not any(s.id == order.id for s in siblings):
                    siblings.append(order)
                    siblings.sort(key=lambda s: s.posting_number)
                for tx in order_level_txs:
                    alloc = _allocate_order_level_tx(tx, order, siblings)
                    if alloc is not None and alloc != 0:
                        results.append((tx, alloc))
        return results


def derive_lifecycle_stage(order: Order) -> LifecycleStage:
    st = (order.platform_status or "").lower()
    if st in CANCELLED_STATUSES:
        return LifecycleStage.cancelled_or_returned
    if order.delivered_at is not None or order.delivered_date is not None or st in DELIVERED_STATUSES:
        return LifecycleStage.fulfilled
    if order.shipped_at is not None or order.shipped_date is not None or st in IN_TRANSIT_STATUSES:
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


def _find_latest_pricing_scenario(db: Session, store_id: str, sku: str) -> PricingScenario | None:
    """Find latest PricingScenario for (store_id, sku), falling back to any matching SKU scenario."""
    row = db.scalar(
        select(PricingScenario)
        .where(PricingScenario.store_id == store_id, PricingScenario.sku == sku)
        .order_by(PricingScenario.updated_at.desc(), PricingScenario.created_at.desc())
        .limit(1)
    )
    if row is not None:
        return row
    return db.scalar(
        select(PricingScenario)
        .where(PricingScenario.sku == sku)
        .order_by(PricingScenario.updated_at.desc(), PricingScenario.created_at.desc())
        .limit(1)
    )


def _estimate_logistics_from_pricing(
    db: Session,
    order: Order,
    gross_orig: Decimal,
    goods_rate: Decimal | None,
    cache: ProfitComputeCache | None,
) -> tuple[Decimal, str] | None:
    """Estimate cross-border logistics in CNY using saved Pricing Calculator SKU scenarios."""
    if not order.items:
        return None
    scenarios: list[tuple[OrderItem, PricingScenario]] = []
    for item in order.items:
        sc = (
            cache.get_pricing_scenario(db, order.store_id, item.sku)
            if cache is not None
            else _find_latest_pricing_scenario(db, order.store_id, item.sku)
        )
        if sc is None:
            return None
        scenarios.append((item, sc))

    if cache is not None:
        tariffs = cache.get_tariffs(db)
    else:
        ensure_default_pricing_tariffs(db)
        tariffs = list(
            db.scalars(select(PricingLogisticsTariff).where(PricingLogisticsTariff.is_active.is_(True))).all()
        )
    if not tariffs:
        return None

    total_weight_kg = Decimal("0")
    total_price_rub = Decimal("0")
    total_price_cny = Decimal("0")
    total_volume_cm3 = Decimal("0")
    all_have_dims = True
    max_longest = Decimal("0")
    max_side_sum = Decimal("0")
    first_sc = scenarios[0][1]
    order_curr = order.original_currency.upper()
    total_units = 0

    for item, sc in scenarios:
        qty = max(1, item.quantity)
        total_units += qty
        line_orig = Decimal(item.line_total_original or 0)
        if line_orig <= 0 and len(order.items) == 1:
            line_orig = gross_orig
        ex_rate = goods_rate if (goods_rate is not None and goods_rate > 0) else Decimal(sc.exchange_rate)
        if order_curr == "RUB" and line_orig > 0:
            line_rub = line_orig
            line_cny = line_rub / ex_rate
        elif order_curr == "CNY" and line_orig > 0:
            line_cny = line_orig
            line_rub = line_orig * ex_rate
        else:
            line_rub = Decimal(sc.selling_price_rub) * Decimal(qty)
            line_cny = Decimal(sc.selling_price_cny) * Decimal(qty)

        total_price_rub += max(line_rub, Decimal("1"))
        total_price_cny += max(line_cny, Decimal("0.01"))
        total_weight_kg += Decimal(sc.actual_weight_kg) * Decimal(qty)

        dims = [d for d in (sc.length_cm, sc.width_cm, sc.height_cm) if d is not None and d > 0]
        if len(dims) == 3:
            l_val, w_val, h_val = sorted((Decimal(dims[0]), Decimal(dims[1]), Decimal(dims[2])), reverse=True)
            total_volume_cm3 += l_val * w_val * h_val * Decimal(qty)
            # Stack along shortest dimension for multi-unit parcel estimation
            stacked_h = h_val * Decimal(qty)
            max_longest = max(max_longest, l_val, stacked_h)
            max_side_sum = max(max_side_sum, l_val + w_val + stacked_h)
        else:
            all_have_dims = False

    parcel_req = PricingCalculateRequest(
        store_id=order.store_id,
        sku=first_sc.sku,
        input_mode="forward",
        price_currency="RUB",
        selling_price=total_price_rub,
        purchase_cost_cny=Decimal(first_sc.purchase_cost_cny),
        exchange_rate=goods_rate if (goods_rate is not None and goods_rate > 0) else Decimal(first_sc.exchange_rate),
        actual_weight_kg=total_weight_kg,
        tariff_id=first_sc.tariff_id if len(scenarios) == 1 else None,
    )
    vol = total_volume_cm3 if all_have_dims and total_volume_cm3 > 0 else None
    side_sum = max_side_sum if vol is not None else None
    longest = max_longest if vol is not None else None
    chosen, w_eval, _ = select_tariff(
        tariffs,
        parcel_req,
        price_rub=total_price_rub,
        price_cny=total_price_cny,
        volume_cm3=vol,
        side_sum_cm=side_sum,
        longest_side_cm=longest,
        partial_dims=False,
    )
    est_cny = q_money(compute_shipping_cny(chosen, w_eval.chargeable_weight_kg))
    if est_cny is None:
        return None
    w_str = f"{w_eval.chargeable_weight_kg:.3f}".rstrip("0").rstrip(".") or "0"
    if len(scenarios) == 1:
        return est_cny, f"价格计算器预估（{chosen.name} · 计费 {w_str} kg）"
    return est_cny, f"价格计算器预估（{len(order.items)} 个 SKU · 共 {total_units} 件 · {chosen.name} · {w_str} kg）"


def compute_order_profit(
    db: Session,
    order: Order,
    *,
    cache: ProfitComputeCache | None = None,
) -> OrderProfitSnapshot:
    """Compute unified '一单到底' profit snapshot aligned with official Ozon Global / Lotmi FX rules:
    - Goods sales & commission: GOODS rate on order creation date (ordered_date).
    - Acquiring & cross-border estimated services: SERVICES rate on ordered_date.
    - Actual other service accruals (logistics/returns/other): SERVICES rate on accrual_date.
    - Missing cost or rate strictly returns None, never faked as 0.
    """
    if cache is None:
        ensure_default_fee_rules(db)
    lifecycle = derive_lifecycle_stage(order)
    order_rate_date: date | None = order.ordered_date or order.shipped_date or order.delivered_date
    cost_ref_date: date | None = order.shipped_date or order.ordered_date

    missing_reasons: list[str] = []
    breakdown: list[dict] = []

    if cache is not None:
        goods_rate, _, _ = cache.get_rate(db, "CNY", RatePurpose.GOODS, order_rate_date)
        services_rate, _, _ = cache.get_rate(db, "CNY", RatePurpose.SERVICES, order_rate_date)
        tx_entries = cache.load_order_txs(order)
    else:
        goods_rate, _, _ = find_effective_rate(db, "CNY", RatePurpose.GOODS, order_rate_date)
        services_rate, _, _ = find_effective_rate(db, "CNY", RatePurpose.SERVICES, order_rate_date)
        tx_entries = _load_order_finance_transactions(db, order)

    sale_txs: list[tuple[FinanceTransaction, Decimal]] = []
    actual_by_cat: dict[str, list[tuple[FinanceTransaction, Decimal]]] = {}
    for tx, alloc_amt in tx_entries:
        if tx.category == "sale":
            sale_txs.append((tx, alloc_amt))
            continue
        actual_by_cat.setdefault(tx.category, []).append((tx, alloc_amt))

    has_actual_sale = any(alloc_amt > 0 for _, alloc_amt in sale_txs)
    is_returned_after_delivery = (
        lifecycle == LifecycleStage.fulfilled and any(alloc_amt < 0 for _, alloc_amt in sale_txs)
    )

    gross_orig = Decimal(order.gross_sales_original or Decimal("0"))
    if lifecycle == LifecycleStage.cancelled_or_returned:
        gross_cny: Decimal | None = Decimal("0.00")
    elif has_actual_sale:
        acc_sale_cny = Decimal("0")
        sale_cny_missing = False
        for stx, s_amt in sale_txs:
            if s_amt == 0:
                continue
            s_curr = stx.currency.upper()
            if s_curr == "CNY":
                acc_sale_cny += q_money(s_amt) or Decimal("0")
            elif s_curr == "RUB":
                if goods_rate is None or goods_rate <= 0:
                    sale_cny_missing = True
                    if "missing_goods_rate" not in missing_reasons:
                        missing_reasons.append("missing_goods_rate")
                else:
                    acc_sale_cny += _convert_to_cny(s_amt, s_curr, goods_rate) or Decimal("0")
            else:
                sale_cny_missing = True
        gross_cny = None if sale_cny_missing else q_money(acc_sale_cny)
    else:
        if order.original_currency.upper() == "RUB" and goods_rate is None:
            missing_reasons.append("missing_goods_rate")
        gross_cny = _convert_to_cny(gross_orig, order.original_currency, goods_rate)

    total_qty = sum(max(1, i.quantity) for i in order.items) or 1
    used_estimate = False
    total_fees_orig = Decimal("0")
    total_fees_cny_acc = Decimal("0")
    fees_cny_missing = False

    def _add_fee_cny(amt_orig: Decimal, currency: str, *, use_goods: bool, target_date: date | None) -> None:
        nonlocal total_fees_cny_acc, fees_cny_missing
        if amt_orig == 0:
            return
        curr = currency.upper()
        if curr == "CNY":
            total_fees_cny_acc += q_money(amt_orig) or Decimal("0")
            return
        if use_goods:
            if target_date == order_rate_date:
                rate = goods_rate
            elif cache is not None:
                rate = cache.get_rate(db, "CNY", RatePurpose.GOODS, target_date)[0]
            else:
                rate = find_effective_rate(db, "CNY", RatePurpose.GOODS, target_date)[0]
            if rate is None:
                fees_cny_missing = True
                if "missing_goods_rate" not in missing_reasons:
                    missing_reasons.append("missing_goods_rate")
                return
            converted = _convert_to_cny(amt_orig, curr, rate)
        else:
            if target_date == order_rate_date:
                rate = services_rate
            elif cache is not None:
                rate = cache.get_rate(db, "CNY", RatePurpose.SERVICES, target_date)[0]
            else:
                rate = find_effective_rate(db, "CNY", RatePurpose.SERVICES, target_date)[0]
            if rate is None:
                fees_cny_missing = True
                if "missing_services_rate" not in missing_reasons:
                    missing_reasons.append("missing_services_rate")
                return
            converted = _convert_to_cny(amt_orig, curr, rate)
        if converted is None:
            fees_cny_missing = True
        else:
            total_fees_cny_acc += converted

    if lifecycle == LifecycleStage.cancelled_or_returned:
        # Cancelled/returned: only count actual recorded platform fees (e.g. return/cancel logistics)
        for cat, cat_txs in actual_by_cat.items():
            amt = sum((-alloc_amt for _, alloc_amt in cat_txs), Decimal("0"))
            total_fees_orig += amt
            for t, alloc_amt in cat_txs:
                t_amt = -alloc_amt
                use_goods = cat == "commission"
                t_date = order_rate_date if cat in {"commission", "acquiring"} else t.accrual_date
                _add_fee_cny(t_amt, t.currency, use_goods=use_goods, target_date=t_date)
            breakdown.append(
                {
                    "category": cat,
                    "label": _fee_label(cat),
                    "amount_original": str(q_money(amt)),
                    "currency": cat_txs[0][0].currency.upper() if cat_txs else order.original_currency,
                    "source": "actual",
                    "formula": "平台实际财务流水汇总（按实际应计日 SERVICES 汇率）",
                }
            )
    elif has_actual_sale:
        # Settled order with positive sale accrual: strictly use actual platform finance transactions only
        # (never overlay rule estimates on top of settled platform accruals).
        preferred_order = [
            "commission",
            "acquiring",
            "electronic_service",
            "contract_conclusion",
            "logistics",
            "return_or_cancel",
            "other",
        ]
        ordered_cats = [c for c in preferred_order if c in actual_by_cat] + [
            c for c in actual_by_cat if c not in preferred_order
        ]
        for cat in ordered_cats:
            cat_txs = actual_by_cat[cat]
            amt = q_money(sum((-alloc_amt for _, alloc_amt in cat_txs), Decimal("0"))) or Decimal("0")
            total_fees_orig += amt
            use_goods = cat == "commission"
            for t, alloc_amt in cat_txs:
                t_amt = -alloc_amt
                t_date = order_rate_date if cat in {"commission", "acquiring"} else t.accrual_date
                _add_fee_cny(t_amt, t.currency, use_goods=use_goods, target_date=t_date)
            rate_hint = (
                f"下单日 {order_rate_date} GOODS 汇率"
                if use_goods
                else (f"下单日 {order_rate_date} SERVICES 汇率" if cat == "acquiring" else "服务发生日 SERVICES 汇率")
            )
            breakdown.append(
                {
                    "category": cat,
                    "label": _fee_label(cat),
                    "amount_original": str(amt),
                    "currency": cat_txs[0][0].currency.upper() if cat_txs else order.original_currency,
                    "source": "actual",
                    "formula": f"平台实际财务流水（{rate_hint}）",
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
                cat_txs = actual_by_cat[cat_key]
                amt = q_money(sum((-alloc_amt for _, alloc_amt in cat_txs), Decimal("0"))) or Decimal("0")
                total_fees_orig += amt
                use_goods = cat_key == "commission"
                for t, alloc_amt in cat_txs:
                    t_amt = -alloc_amt
                    t_date = order_rate_date if cat_key in {"commission", "acquiring"} else t.accrual_date
                    _add_fee_cny(t_amt, t.currency, use_goods=use_goods, target_date=t_date)
                rate_hint = (
                    f"下单日 {order_rate_date} GOODS 汇率"
                    if use_goods
                    else (f"下单日 {order_rate_date} SERVICES 汇率" if cat_key == "acquiring" else "服务发生日 SERVICES 汇率")
                )
                breakdown.append(
                    {
                        "category": cat_key,
                        "label": _fee_label(cat_key),
                        "amount_original": str(amt),
                        "currency": cat_txs[0][0].currency.upper() if cat_txs else order.original_currency,
                        "source": "actual",
                        "formula": f"平台实际财务流水（{rate_hint}）",
                    }
                )
                continue

            # Commission from order items payload if available (GOODS rate on order date)
            if cat_key == "commission":
                item_comm = _estimate_commission_from_items(order.items)
                if item_comm is not None:
                    used_estimate = True
                    total_fees_orig += item_comm
                    _add_fee_cny(item_comm, order.original_currency, use_goods=True, target_date=order_rate_date)
                    breakdown.append(
                        {
                            "category": cat_key,
                            "label": _fee_label(cat_key),
                            "amount_original": str(item_comm),
                            "currency": order.original_currency,
                            "source": "rule_estimate",
                            "formula": f"商品接口佣金估算（下单日 {order_rate_date} GOODS 汇率）",
                        }
                    )
                    continue

            if cat_key == "logistics":
                pricing_est = _estimate_logistics_from_pricing(
                    db, order, gross_orig, goods_rate, cache
                )
                if pricing_est is not None:
                    est_cny, est_formula = pricing_est
                    used_estimate = True
                    order_curr = order.original_currency.upper()
                    if order_curr == "CNY":
                        total_fees_orig += est_cny
                    elif order_curr == "RUB" and services_rate is not None and services_rate > 0:
                        total_fees_orig += q_money(est_cny * services_rate) or Decimal("0")
                    _add_fee_cny(est_cny, "CNY", use_goods=False, target_date=order_rate_date)
                    breakdown.append(
                        {
                            "category": cat_key,
                            "label": _fee_label(cat_key),
                            "amount_original": str(est_cny),
                            "currency": "CNY",
                            "source": "rule_estimate",
                            "formula": est_formula,
                        }
                    )
                    continue

            if order_rate_date is not None:
                rule = (
                    cache.get_fee_rule(db, order.store_id, fee_type, order_rate_date)
                    if cache is not None
                    else match_fee_rule(db, order.store_id, fee_type, order_rate_date)
                )
                if rule is not None:
                    rule_curr = rule.currency.upper()
                    order_curr = order.original_currency.upper()
                    if rule_curr == order_curr or rule.calc_mode == FeeCalcMode.fixed_per_unit:
                        est = evaluate_fee_rule(rule, gross_orig, total_qty)
                        est_curr = rule_curr
                    elif rule.calc_mode == FeeCalcMode.percent:
                        est = evaluate_fee_rule(rule, gross_orig, total_qty)
                        est_curr = order_curr
                    else:
                        gross_in_rule_curr: Decimal | None = None
                        if order_curr == "CNY" and rule_curr == "RUB" and goods_rate is not None and goods_rate > 0:
                            gross_in_rule_curr = gross_orig * goods_rate
                        elif order_curr == "RUB" and rule_curr == "CNY" and goods_rate is not None and goods_rate > 0:
                            gross_in_rule_curr = gross_orig / goods_rate
                        if gross_in_rule_curr is None:
                            used_estimate = True
                            fees_cny_missing = True
                            if "missing_goods_rate" not in missing_reasons:
                                missing_reasons.append("missing_goods_rate")
                            breakdown.append(
                                {
                                    "category": cat_key,
                                    "label": _fee_label(cat_key),
                                    "amount_original": None,
                                    "currency": rule_curr,
                                    "source": "missing",
                                    "formula": f"规则「{rule.name}」需下单日 GOODS 汇率换算后按上下限计算",
                                }
                            )
                            continue
                        est = evaluate_fee_rule(rule, gross_in_rule_curr, total_qty)
                        est_curr = rule_curr

                    used_estimate = True
                    total_fees_orig += est
                    _add_fee_cny(
                        est,
                        est_curr,
                        use_goods=(cat_key == "commission"),
                        target_date=order_rate_date,
                    )
                    breakdown.append(
                        {
                            "category": cat_key,
                            "label": _fee_label(cat_key),
                            "amount_original": str(est),
                            "currency": est_curr,
                            "source": "rule_estimate",
                            "formula": _format_fee_rule_formula(rule),
                        }
                    )
                    continue

            if cat_key == "logistics":
                breakdown.append(
                    {
                        "category": cat_key,
                        "label": _fee_label(cat_key),
                        "amount_original": None,
                        "currency": "CNY",
                        "source": "missing",
                        "formula": "未匹配价格计算器 SKU 方案或物流费率规则（在价格计算器保存该 SKU 方案即可自动预估）",
                    }
                )

        # Any other actual fee categories (SERVICES rate on accrual date)
        known = {c for c, _ in fee_categories}
        for cat, cat_txs in actual_by_cat.items():
            if cat not in known:
                q_amt = q_money(sum((-alloc_amt for _, alloc_amt in cat_txs), Decimal("0"))) or Decimal("0")
                total_fees_orig += q_amt
                for t, alloc_amt in cat_txs:
                    _add_fee_cny(-alloc_amt, t.currency, use_goods=False, target_date=t.accrual_date)
                breakdown.append(
                    {
                        "category": cat,
                        "label": _fee_label(cat),
                        "amount_original": str(q_amt),
                        "currency": cat_txs[0][0].currency.upper() if cat_txs else order.original_currency,
                        "source": "actual",
                        "formula": "平台实际其他费用流水（服务发生日 SERVICES 汇率）",
                    }
                )

    total_fees_orig = q_money(total_fees_orig) or Decimal("0")
    platform_fees_cny = (
        None
        if fees_cny_missing
        else (Decimal("0.00") if total_fees_orig == 0 and total_fees_cny_acc == 0 else q_money(total_fees_cny_acc))
    )

    # Purchase cost (always deducted for non-cancelled orders; missing SKU cost => None!)
    purchase_cost_cny: Decimal | None = Decimal("0.00")
    if lifecycle == LifecycleStage.cancelled_or_returned:
        purchase_cost_cny = Decimal("0.00")
    else:
        acc_cost = Decimal("0")
        for item in order.items:
            unit_cost, cost_ver = (
                cache.get_cost(db, order.store_id, item.sku, cost_ref_date)
                if cache is not None
                else find_effective_cost(db, order.store_id, item.sku, cost_ref_date)
            )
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

    snap = order.profit_snapshot or db.scalar(
        select(OrderProfitSnapshot).where(OrderProfitSnapshot.order_id == order.id)
    )
    if snap is None:
        snap = OrderProfitSnapshot(order_id=order.id)
        db.add(snap)
        order.profit_snapshot = snap

    snap.lifecycle_stage = lifecycle
    snap.is_returned_after_delivery = is_returned_after_delivery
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
    orders = list(
        db.scalars(
            select(Order)
            .options(selectinload(Order.items), selectinload(Order.profit_snapshot))
            .join(OrderItem, OrderItem.order_id == Order.id)
            .where(Order.store_id == store_id, OrderItem.sku == sku)
            .distinct()
        ).all()
    )
    cache = ProfitComputeCache(db, orders)
    for order in orders:
        compute_order_profit(db, order, cache=cache)
    return len(orders)


def recompute_orders_incremental(
    db: Session,
    *,
    store_id: str | None = None,
    date_from: date | None = None,
    batch_limit: int = 500,
) -> int:
    """Incrementally recompute only orders affected by a rate or fee-rule change."""
    stmt = select(Order).options(selectinload(Order.items), selectinload(Order.profit_snapshot))
    if store_id:
        stmt = stmt.where(Order.store_id == store_id)
    if date_from is not None:
        ref_col = func.coalesce(Order.delivered_date, Order.shipped_date, Order.ordered_date)
        stmt = stmt.where(ref_col >= date_from)

    orders = list(db.scalars(stmt.order_by(Order.ordered_at.desc().nullslast()).limit(batch_limit)).all())
    cache = ProfitComputeCache(db, orders)
    for order in orders:
        compute_order_profit(db, order, cache=cache)
    return len(orders)


logger = logging.getLogger(__name__)


def run_incremental_recompute_task(
    bind: Engine | Connection,
    *,
    store_id: str | None = None,
    date_from: date | None = None,
    batch_limit: int = 500,
) -> None:
    """Run incremental order profit recomputation in a standalone background session."""
    session_factory = sessionmaker(bind=bind, autoflush=False, autocommit=False, expire_on_commit=False)
    try:
        with session_factory() as bg_db:
            recompute_orders_incremental(
                bg_db,
                store_id=store_id,
                date_from=date_from,
                batch_limit=batch_limit,
            )
            bg_db.commit()
    except Exception:
        logger.exception("Background incremental order recompute failed")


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


def _fmt_rule_num(val: Decimal | None) -> str:
    if val is None:
        return ""
    s = f"{Decimal(val):.4f}".rstrip("0").rstrip(".")
    return s or "0"


def _format_fee_rule_formula(rule: object) -> str:
    rate_str = _fmt_rule_num(getattr(rule, "rate_value", None))
    curr = str(getattr(rule, "currency", "RUB") or "RUB").upper()
    mode = getattr(rule, "calc_mode", None)
    if mode == FeeCalcMode.fixed_per_unit:
        desc = f"每件 {rate_str} {curr}"
    elif mode == FeeCalcMode.percent_with_clamp:
        lo = getattr(rule, "min_per_unit", None)
        hi = getattr(rule, "max_per_unit", None)
        if lo is not None and hi is not None:
            desc = f"按销售额 {rate_str}%，单件 {_fmt_rule_num(lo)}–{_fmt_rule_num(hi)} {curr}"
        elif lo is not None:
            desc = f"按销售额 {rate_str}%，单件最低 {_fmt_rule_num(lo)} {curr}"
        elif hi is not None:
            desc = f"按销售额 {rate_str}%，单件最高 {_fmt_rule_num(hi)} {curr}"
        else:
            desc = f"按销售额 {rate_str}%"
    else:
        desc = f"按销售额 {rate_str}%"
    return f"规则「{getattr(rule, 'name', '')}」（{desc}）"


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
