import json
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.decimal_utils import dec_str, q_money
from app.core.exceptions import AppError
from app.core.time_utils import business_today
from app.modules.costs.models import SkuCostVersion
from app.modules.costs.service import find_effective_cost
from app.modules.fee_rules.models import FeeType
from app.modules.fee_rules.service import match_fee_rule
from app.modules.orders.models import LifecycleStage, Order, OrderItem, OrderProfitSnapshot
from app.modules.rates.models import RatePurpose
from app.modules.rates.service import find_effective_rate
from app.modules.stores.models import Store

from .calculator import _fmt_pct, calculate_pricing, default_include_import_vat
from .models import PricingLogisticsTariff, PricingScenario
from .schemas import (
    PricingCalculateRequest,
    PricingCalculateResponse,
    PricingDefaultsResponse,
    PricingScenarioResponse,
    PricingSkuOption,
    SkuBenchmarkResponse,
    TariffResponse,
)
from .seed import ensure_default_pricing_tariffs


def serialize_tariff(t: PricingLogisticsTariff) -> TariffResponse:
    return TariffResponse(
        id=t.id,
        code=t.code,
        provider_name=t.provider_name,
        transport_type=t.transport_type,
        tier_key=t.tier_key,
        tier_label=t.tier_label,
        name=t.name,
        delivery_days=t.delivery_days,
        base_fee_cny=dec_str(t.base_fee_cny) or "0.00",
        per_gram_fee_cny=f"{Decimal(t.per_gram_fee_cny):.6f}".rstrip("0").rstrip(".") or "0",
        min_weight_kg=f"{Decimal(t.min_weight_kg):.3f}".rstrip("0").rstrip(".") or "0",
        max_weight_kg=f"{Decimal(t.max_weight_kg):.3f}".rstrip("0").rstrip(".") or "0",
        min_goods_value_rub=dec_str(t.min_goods_value_rub) or "0.00",
        max_goods_value_rub=dec_str(t.max_goods_value_rub) or "0.00",
        min_goods_value_cny=dec_str(t.min_goods_value_cny),
        max_goods_value_cny=dec_str(t.max_goods_value_cny),
        max_side_sum_cm=f"{Decimal(t.max_side_sum_cm):.1f}".rstrip("0").rstrip(".") if t.max_side_sum_cm is not None else None,
        max_longest_side_cm=(
            f"{Decimal(t.max_longest_side_cm):.1f}".rstrip("0").rstrip(".")
            if t.max_longest_side_cm is not None
            else None
        ),
        max_volume_weight_kg=(
            f"{Decimal(t.max_volume_weight_kg):.1f}".rstrip("0").rstrip(".")
            if t.max_volume_weight_kg is not None
            else None
        ),
        volume_divisor=f"{Decimal(t.volume_divisor):.1f}".rstrip("0").rstrip(".") or "12000",
        volume_threshold_side_sum_cm=(
            f"{Decimal(t.volume_threshold_side_sum_cm):.1f}".rstrip("0").rstrip(".")
            if t.volume_threshold_side_sum_cm is not None
            else None
        ),
        weight_rounding_grams=t.weight_rounding_grams,
        is_default_provider=t.is_default_provider,
        is_active=t.is_active,
        note=t.note,
        updated_at=t.updated_at,
    )


def get_store_pricing_defaults(db: Session, store_id: str | None) -> PricingDefaultsResponse:
    store = db.get(Store, store_id) if store_id else None
    today = business_today(store.timezone if store else None)

    rate_val = None
    rate_date = None
    rate_purpose = None
    rate_source = None
    for purpose in (RatePurpose.GOODS, RatePurpose.SERVICES, RatePurpose.PAYOUT):
        val, dt, src = find_effective_rate(db, "CNY", purpose, today)
        if val is not None:
            rate_val, rate_date, rate_source = val, dt, src
            rate_purpose = purpose.value
            break

    eff_store = store_id or ""
    comm_rule = match_fee_rule(db, eff_store, FeeType.commission, today)
    acq_rule = match_fee_rule(db, eff_store, FeeType.acquiring, today)
    es_rule = match_fee_rule(db, eff_store, FeeType.electronic_service, today)
    cc_rule = match_fee_rule(db, eff_store, FeeType.contract_conclusion, today)

    def _rule_pct(rule, fallback: str) -> str:
        if rule is None:
            return fallback
        return f"{Decimal(rule.rate_value):.4f}".rstrip("0").rstrip(".") or "0"

    es_min = (
        dec_str(es_rule.min_per_unit) if (es_rule and es_rule.min_per_unit is not None) else "15.00"
    )
    es_max = (
        dec_str(es_rule.max_per_unit) if (es_rule and es_rule.max_per_unit is not None) else "200.00"
    )

    return PricingDefaultsResponse(
        store_id=store_id,
        exchange_rate=f"{rate_val:.4f}".rstrip("0").rstrip(".") if rate_val is not None else None,
        exchange_rate_date=rate_date,
        exchange_rate_purpose=rate_purpose,
        exchange_rate_source=rate_source,
        commission_pct=_rule_pct(comm_rule, "14"),
        return_rate_pct="0",
        acquiring_pct=_rule_pct(acq_rule, "1.5"),
        electronic_service_pct=_rule_pct(es_rule, "2"),
        electronic_service_min_rub=es_min or "15.00",
        electronic_service_max_rub=es_max or "200.00",
        contract_conclusion_pct=_rule_pct(cc_rule, "0.33"),
        withdrawal_pct="1.2",
        ad_pct="0",
        promo_discount_pct="0",
    )


def list_store_skus(db: Session, store_id: str, q: str | None = None) -> list[PricingSkuOption]:
    kw = q.strip().lower() if q and q.strip() else None
    merged: dict[str, dict[str, str | None]] = {}

    cost_rows = db.scalars(
        select(SkuCostVersion)
        .where(SkuCostVersion.store_id == store_id, SkuCostVersion.is_active.is_(True))
        .order_by(SkuCostVersion.effective_from.desc(), SkuCostVersion.created_at.desc())
    ).all()
    for c in cost_rows:
        if c.sku not in merged:
            merged[c.sku] = {
                "sku": c.sku,
                "product_name": c.product_name,
                "latest_cost_cny": dec_str(c.unit_cost_cny),
            }

    order_rows = db.execute(
        select(OrderItem.sku, func.max(OrderItem.product_name))
        .join(Order, Order.id == OrderItem.order_id)
        .where(Order.store_id == store_id)
        .group_by(OrderItem.sku)
    ).all()
    for sku, pname in order_rows:
        if sku not in merged:
            merged[sku] = {
                "sku": sku,
                "product_name": pname or None,
                "latest_cost_cny": None,
            }
        elif not merged[sku]["product_name"] and pname:
            merged[sku]["product_name"] = pname

    items: list[PricingSkuOption] = []
    for entry in merged.values():
        sku_str = entry["sku"] or ""
        name_str = entry["product_name"] or ""
        if kw and kw not in f"{sku_str} {name_str}".lower():
            continue
        items.append(
            PricingSkuOption(
                sku=sku_str,
                product_name=entry["product_name"],
                latest_cost_cny=entry["latest_cost_cny"],
            )
        )
    items.sort(key=lambda r: (r.latest_cost_cny is None, r.sku))
    return items[:100]


def load_sku_benchmark(db: Session, store_id: str, sku: str) -> SkuBenchmarkResponse:
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")

    today = business_today(store.timezone)
    cost_val, cost_row = find_effective_cost(db, store_id, sku, today)

    rows = db.execute(
        select(Order, OrderItem, OrderProfitSnapshot)
        .join(OrderItem, OrderItem.order_id == Order.id)
        .outerjoin(OrderProfitSnapshot, OrderProfitSnapshot.order_id == Order.id)
        .where(Order.store_id == store_id, OrderItem.sku == sku)
    ).all()

    def _eff_date(order: Order):
        return order.ordered_date or order.shipped_date or order.delivered_date

    default_end = today
    default_start = today - timedelta(days=29)
    in_recent = [r for r in rows if (dt := _eff_date(r[0])) is not None and default_start <= dt <= default_end]

    if in_recent:
        window_rows = in_recent
        window_start, window_end = default_start, default_end
        window_label = "近30天"
    else:
        dates = [dt for r in rows if (dt := _eff_date(r[0])) is not None]
        if dates:
            latest_dt = max(dates)
            window_end = latest_dt
            window_start = latest_dt - timedelta(days=29)
            window_rows = [
                r for r in rows if (dt := _eff_date(r[0])) is not None and window_start <= dt <= window_end
            ]
            window_label = "最近有单30天"
        else:
            window_rows = []
            window_start, window_end = default_start, default_end
            window_label = "近30天"

    order_count = len(window_rows)
    units_sold = 0
    returned_count = 0
    accounted_orders = 0
    accounted_units = 0
    sales_rub = Decimal("0")
    sales_cny = Decimal("0")
    fees_cny = Decimal("0")
    cost_cny = Decimal("0")
    profit_cny = Decimal("0")
    comm_pcts: list[Decimal] = []
    latest_name: str | None = cost_row.product_name if cost_row else None

    for o, item, snap in window_rows:
        if not latest_name and item.product_name:
            latest_name = item.product_name
        qty = max(1, item.quantity)
        units_sold += qty
        if item.commission_percent is not None:
            comm_pcts.append(Decimal(item.commission_percent))

        if not snap:
            continue
        if snap.lifecycle_stage == LifecycleStage.cancelled_or_returned or snap.is_returned_after_delivery:
            returned_count += 1

        total_line_orig = sum((Decimal(i.line_total_original) for i in o.items), Decimal("0"))
        share = (
            Decimal(item.line_total_original) / total_line_orig
            if total_line_orig > 0
            else Decimal("1") / Decimal(max(1, len(o.items)))
        )

        if snap.net_profit_cny is not None:
            accounted_orders += 1
            accounted_units += qty
            if o.original_currency.upper() == "RUB" and snap.gross_sales_original is not None:
                sales_rub += Decimal(snap.gross_sales_original) * share
            elif snap.gross_sales_cny is not None and snap.goods_rate_to_rub is not None:
                sales_rub += Decimal(snap.gross_sales_cny) * Decimal(snap.goods_rate_to_rub) * share
            if snap.gross_sales_cny is not None:
                sales_cny += Decimal(snap.gross_sales_cny) * share
            if snap.platform_fees_cny is not None:
                fees_cny += Decimal(snap.platform_fees_cny) * share
            if snap.purchase_cost_cny is not None:
                cost_cny += Decimal(snap.purchase_cost_cny) * share
            profit_cny += Decimal(snap.net_profit_cny) * share

    if not latest_name:
        for _, item, _ in rows:
            if item.product_name:
                latest_name = item.product_name
                break

    ret_rate_pct = (
        f"{(returned_count / order_count * 100):.1f}" if order_count > 0 else None
    )
    avg_price_rub = q_money(sales_rub / Decimal(accounted_units)) if accounted_units > 0 and sales_rub > 0 else None
    avg_price_cny = q_money(sales_cny / Decimal(accounted_units)) if accounted_units > 0 and sales_cny > 0 else None
    avg_fee_cny = q_money(fees_cny / Decimal(accounted_units)) if accounted_units > 0 else None
    avg_cost_cny = q_money(cost_cny / Decimal(accounted_units)) if accounted_units > 0 else None
    avg_profit_cny = q_money(profit_cny / Decimal(accounted_units)) if accounted_units > 0 else None
    actual_margin = (
        _fmt_pct(profit_cny * Decimal("100") / sales_cny)
        if accounted_orders > 0 and sales_cny > 0
        else None
    )
    avg_comm = (
        _fmt_pct(sum(comm_pcts, Decimal("0")) / Decimal(len(comm_pcts)))
        if comm_pcts
        else None
    )

    return SkuBenchmarkResponse(
        store_id=store_id,
        sku=sku,
        product_name=latest_name,
        latest_cost_cny=dec_str(cost_val),
        cost_effective_from=cost_row.effective_from if cost_row else None,
        window_label=window_label,
        window_start=window_start,
        window_end=window_end,
        order_count=order_count,
        accounted_order_count=accounted_orders,
        units_sold=units_sold,
        returned_count=returned_count,
        return_rate_pct=ret_rate_pct,
        avg_selling_price_rub=dec_str(avg_price_rub),
        avg_selling_price_cny=dec_str(avg_price_cny),
        avg_platform_fee_cny=dec_str(avg_fee_cny),
        avg_purchase_cost_cny=dec_str(avg_cost_cny),
        avg_net_profit_cny=dec_str(avg_profit_cny),
        actual_margin_pct=actual_margin,
        actual_commission_pct=avg_comm,
    )


def run_pricing_calculation(
    db: Session,
    req: PricingCalculateRequest,
) -> PricingCalculateResponse:
    ensure_default_pricing_tariffs(db)
    tariffs = db.scalars(
        select(PricingLogisticsTariff).order_by(
            PricingLogisticsTariff.is_default_provider.desc(),
            PricingLogisticsTariff.provider_name.asc(),
            PricingLogisticsTariff.tier_key.asc(),
        )
    ).all()

    if req.include_import_vat is None:
        store = db.get(Store, req.store_id) if req.store_id else None
        today = business_today(store.timezone if store else None)
        req = req.model_copy(update={"include_import_vat": default_include_import_vat(today)})

    raw = calculate_pricing(tariffs, req)
    tariff_obj: PricingLogisticsTariff = raw.pop("tariff")

    benchmark: SkuBenchmarkResponse | None = None
    margin_delta: str | None = None
    if req.store_id and req.sku and req.sku.strip():
        benchmark = load_sku_benchmark(db, req.store_id, req.sku.strip())
        if benchmark.actual_margin_pct is not None:
            delta = Decimal(raw["net_margin_pct"]) - Decimal(benchmark.actual_margin_pct)
            margin_delta = _fmt_pct(delta)

    return PricingCalculateResponse(
        **raw,
        selected_tariff=serialize_tariff(tariff_obj),
        sku_benchmark=benchmark,
        margin_delta_pct=margin_delta,
    )


def serialize_scenario(
    row: PricingScenario,
    *,
    store_name: str | None = None,
    tariff_name: str | None = None,
    include_snapshot: bool = True,
) -> PricingScenarioResponse:
    snap_obj = None
    if include_snapshot and row.result_snapshot_json:
        try:
            snap_obj = PricingCalculateResponse.model_validate_json(row.result_snapshot_json)
        except Exception:
            snap_obj = None

    return PricingScenarioResponse(
        id=row.id,
        store_id=row.store_id,
        store_name=store_name,
        sku=row.sku,
        product_name=row.product_name,
        tariff_id=row.tariff_id,
        tariff_name=tariff_name,
        input_mode=row.input_mode,
        price_currency=row.price_currency,
        selling_price_rub=dec_str(row.selling_price_rub) or "0.00",
        selling_price_cny=dec_str(row.selling_price_cny) or "0.00",
        purchase_cost_cny=dec_str(row.purchase_cost_cny) or "0.00",
        sticker_fee_cny=dec_str(row.sticker_fee_cny) or "0.00",
        exchange_rate=f"{Decimal(row.exchange_rate):.4f}".rstrip("0").rstrip(".") or "0",
        actual_weight_kg=f"{Decimal(row.actual_weight_kg):.3f}".rstrip("0").rstrip(".") or "0",
        length_cm=f"{Decimal(row.length_cm):.1f}".rstrip("0").rstrip(".") if row.length_cm is not None else None,
        width_cm=f"{Decimal(row.width_cm):.1f}".rstrip("0").rstrip(".") if row.width_cm is not None else None,
        height_cm=f"{Decimal(row.height_cm):.1f}".rstrip("0").rstrip(".") if row.height_cm is not None else None,
        commission_pct=_fmt_pct(Decimal(row.commission_pct)),
        return_rate_pct=_fmt_pct(Decimal(row.return_rate_pct)),
        acquiring_pct=_fmt_pct(Decimal(row.acquiring_pct)),
        electronic_service_pct=_fmt_pct(Decimal(row.electronic_service_pct)),
        electronic_service_min_rub=dec_str(row.electronic_service_min_rub) or "0.00",
        electronic_service_max_rub=dec_str(row.electronic_service_max_rub) or "0.00",
        contract_conclusion_pct=_fmt_pct(Decimal(row.contract_conclusion_pct)),
        withdrawal_pct=_fmt_pct(Decimal(row.withdrawal_pct)),
        ad_pct=_fmt_pct(Decimal(row.ad_pct)),
        promo_discount_pct=_fmt_pct(Decimal(row.promo_discount_pct)),
        include_import_vat=bool(row.include_import_vat),
        import_vat_pct=_fmt_pct(Decimal(row.import_vat_pct)),
        target_net_margin_pct=(
            _fmt_pct(Decimal(row.target_net_margin_pct))
            if row.target_net_margin_pct is not None
            else None
        ),
        computed_logistics_cny=dec_str(row.computed_logistics_cny) or "0.00",
        computed_net_profit_cny=dec_str(row.computed_net_profit_cny) or "0.00",
        computed_net_margin_pct=_fmt_pct(Decimal(row.computed_net_margin_pct)),
        break_even_price_rub=dec_str(row.break_even_price_rub),
        risk_level=row.risk_level,
        note=row.note,
        created_by=row.created_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
        result_snapshot=snap_obj,
    )


def save_scenario_record(
    db: Session,
    *,
    store_id: str | None,
    sku: str | None,
    product_name: str,
    note: str | None,
    calc_req: PricingCalculateRequest,
    calc_res: PricingCalculateResponse,
    actor_username: str,
) -> PricingScenario:
    row = PricingScenario(
        store_id=store_id,
        sku=sku.strip() if sku and sku.strip() else None,
        product_name=product_name.strip(),
        tariff_id=calc_res.selected_tariff.id,
        input_mode=calc_req.input_mode,
        price_currency=calc_req.price_currency,
        selling_price_rub=Decimal(calc_res.selling_price_rub),
        selling_price_cny=Decimal(calc_res.selling_price_cny),
        purchase_cost_cny=Decimal(calc_req.purchase_cost_cny),
        sticker_fee_cny=Decimal(calc_req.sticker_fee_cny),
        exchange_rate=Decimal(calc_req.exchange_rate),
        actual_weight_kg=Decimal(calc_req.actual_weight_kg),
        length_cm=calc_req.length_cm,
        width_cm=calc_req.width_cm,
        height_cm=calc_req.height_cm,
        commission_pct=Decimal(calc_req.commission_pct),
        return_rate_pct=Decimal(calc_req.return_rate_pct),
        acquiring_pct=Decimal(calc_req.acquiring_pct),
        electronic_service_pct=Decimal(calc_req.electronic_service_pct),
        electronic_service_min_rub=Decimal(calc_req.electronic_service_min_rub),
        electronic_service_max_rub=Decimal(calc_req.electronic_service_max_rub),
        contract_conclusion_pct=Decimal(calc_req.contract_conclusion_pct),
        withdrawal_pct=Decimal(calc_req.withdrawal_pct),
        ad_pct=Decimal(calc_req.ad_pct),
        promo_discount_pct=Decimal(calc_req.promo_discount_pct),
        include_import_vat=calc_res.include_import_vat,
        import_vat_pct=Decimal(calc_req.import_vat_pct),
        target_net_margin_pct=calc_req.target_net_margin_pct,
        computed_logistics_cny=Decimal(calc_res.shipping_cny),
        computed_net_profit_cny=Decimal(calc_res.net_profit_cny),
        computed_net_margin_pct=Decimal(calc_res.net_margin_pct),
        break_even_price_rub=(
            Decimal(calc_res.break_even_price_rub) if calc_res.break_even_price_rub is not None else None
        ),
        risk_level=calc_res.risk_level,
        result_snapshot_json=json.dumps(calc_res.model_dump(mode="json"), ensure_ascii=False),
        note=note.strip() if note and note.strip() else None,
        created_by=actor_username,
    )
    db.add(row)
    db.flush()
    return row
