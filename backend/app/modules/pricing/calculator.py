from dataclasses import dataclass
from datetime import date
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal, localcontext

from app.core.decimal_utils import dec_str, q_money
from app.core.exceptions import AppError
from app.core.time_utils import business_today

from .models import PricingLogisticsTariff
from .schemas import (
    CandidateChannelItem,
    PricingCalculateRequest,
    PricingCostLine,
    PricingRiskLevel,
    PromoAnalysis,
)

AUTO_TIER_ORDER = ("ExtraSmall", "Budget", "Small", "Big", "PremiumSmall", "PremiumBig")
TWO_PLACES = Decimal("0.01")
WEIGHT_QUANT = Decimal("0.001")
DIM_QUANT = Decimal("0.1")
IMPORT_VAT_EFFECTIVE_DATE = date(2027, 1, 1)


def default_include_import_vat(target_date: date | None = None) -> bool:
    """22% cross-border import VAT takes effect on 2027-01-01."""
    return (target_date or business_today()) >= IMPORT_VAT_EFFECTIVE_DATE


def _fmt_pct(val: Decimal) -> str:
    return f"{val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP):.2f}"


def _fmt_kg(val: Decimal) -> str:
    return f"{val.quantize(WEIGHT_QUANT, rounding=ROUND_HALF_UP):.3f}".rstrip("0").rstrip(".") or "0"


def _fmt_cm(val: Decimal) -> str:
    return f"{val.quantize(DIM_QUANT, rounding=ROUND_HALF_UP):.1f}".rstrip("0").rstrip(".") or "0"


@dataclass
class WeightEval:
    actual_weight_kg: Decimal
    volume_cm3: Decimal | None
    side_sum_cm: Decimal | None
    longest_side_cm: Decimal | None
    volumetric_weight_kg: Decimal | None
    chargeable_weight_kg: Decimal
    weight_basis: str  # "actual" | "volumetric"
    volumetric_rule_applied: bool
    warnings: list[str]


def _extract_dims(req: PricingCalculateRequest) -> tuple[Decimal | None, Decimal | None, Decimal | None, bool]:
    dims_raw = (req.length_cm, req.width_cm, req.height_cm)
    provided = [d for d in dims_raw if d is not None and d > 0]
    if len(provided) == 3:
        length_cm, width_cm, height_cm = provided
        volume = length_cm * width_cm * height_cm
        side_sum = length_cm + width_cm + height_cm
        longest = max(length_cm, width_cm, height_cm)
        return volume, side_sum, longest, False
    return None, None, None, len(provided) > 0


def evaluate_weight_and_limits(
    tariff: PricingLogisticsTariff,
    *,
    actual_weight_kg: Decimal,
    price_rub: Decimal,
    price_cny: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> WeightEval:
    divisor = Decimal(tariff.volume_divisor or Decimal("12000"))
    raw_vol = (volume_cm3 / divisor) if volume_cm3 is not None else None
    warnings: list[str] = []

    vol_rule_applied = False
    effective_vol = Decimal("0")
    if tariff.max_volume_weight_kg is not None:
        if volume_cm3 is None:
            warnings.append("该渠道按体积重/抛重计费，建议补齐长宽高尺寸")
        else:
            threshold = tariff.volume_threshold_side_sum_cm
            if threshold is not None and side_sum_cm is not None and side_sum_cm <= Decimal(threshold):
                effective_vol = Decimal("0")
            else:
                effective_vol = raw_vol or Decimal("0")
                vol_rule_applied = True
    elif partial_dims:
        warnings.append("包装尺寸未填写完整，无法校验三边和与最长边限制")

    chargeable = max(actual_weight_kg, effective_vol)
    weight_basis = "volumetric" if (vol_rule_applied and effective_vol > actual_weight_kg) else "actual"

    step = tariff.weight_rounding_grams
    if step and step > 0:
        step_dec = Decimal(step)
        chargeable = (
            (chargeable * Decimal("1000") / step_dec).to_integral_value(rounding=ROUND_CEILING)
            * step_dec
            / Decimal("1000")
        )

    if actual_weight_kg < Decimal(tariff.min_weight_kg) or actual_weight_kg > Decimal(tariff.max_weight_kg):
        warnings.append(
            f"实重超出渠道范围（{_fmt_kg(Decimal(tariff.min_weight_kg))}~{_fmt_kg(Decimal(tariff.max_weight_kg))} kg）"
        )

    if tariff.min_goods_value_cny is not None or tariff.max_goods_value_cny is not None:
        min_cny = Decimal(tariff.min_goods_value_cny or Decimal("0"))
        max_cny = Decimal(tariff.max_goods_value_cny or Decimal("9999999"))
        if price_cny < min_cny or price_cny > max_cny:
            warnings.append(f"货值超出渠道范围（¥{min_cny:.2f}~¥{max_cny:.0f}）")
    elif price_rub < Decimal(tariff.min_goods_value_rub) or price_rub > Decimal(tariff.max_goods_value_rub):
        warnings.append(
            f"货值超出渠道范围（{tariff.min_goods_value_rub:.0f}~{tariff.max_goods_value_rub:.0f} RUB）"
        )

    if tariff.max_side_sum_cm is not None and side_sum_cm is not None and side_sum_cm > Decimal(tariff.max_side_sum_cm):
        warnings.append(f"三边和超过渠道限制（上限 {tariff.max_side_sum_cm:.0f} cm）")
    if (
        tariff.max_longest_side_cm is not None
        and longest_side_cm is not None
        and longest_side_cm > Decimal(tariff.max_longest_side_cm)
    ):
        warnings.append(f"最长边超过渠道限制（上限 {tariff.max_longest_side_cm:.0f} cm）")
    if (
        tariff.max_volume_weight_kg is not None
        and raw_vol is not None
        and vol_rule_applied
        and raw_vol > Decimal(tariff.max_volume_weight_kg)
    ):
        warnings.append(f"体积重超过渠道上限（{tariff.max_volume_weight_kg:.1f} kg）")

    return WeightEval(
        actual_weight_kg=actual_weight_kg,
        volume_cm3=volume_cm3,
        side_sum_cm=side_sum_cm,
        longest_side_cm=longest_side_cm,
        volumetric_weight_kg=raw_vol,
        chargeable_weight_kg=chargeable,
        weight_basis=weight_basis,
        volumetric_rule_applied=vol_rule_applied,
        warnings=warnings,
    )


def compute_shipping_cny(tariff: PricingLogisticsTariff, chargeable_weight_kg: Decimal) -> Decimal:
    return Decimal(tariff.base_fee_cny) + Decimal(tariff.per_gram_fee_cny) * chargeable_weight_kg * Decimal("1000")


def _fallback_tier(
    weight_kg: Decimal,
    price_rub: Decimal,
    price_cny: Decimal,
    use_cny_bounds: bool,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
) -> str:
    if use_cny_bounds:
        if price_cny <= Decimal("135"):
            return "ExtraSmall" if weight_kg <= Decimal("0.5") else "Budget"
        if price_cny <= Decimal("635"):
            return "Small" if weight_kg <= Decimal("2") else "Big"
        return "PremiumSmall" if weight_kg <= Decimal("5") else "PremiumBig"

    if price_rub <= Decimal("1500"):
        return "ExtraSmall" if weight_kg <= Decimal("0.5") else "Budget"
    if price_rub <= Decimal("7000"):
        s_ok = side_sum_cm is None or side_sum_cm <= Decimal("150")
        l_ok = longest_side_cm is None or longest_side_cm <= Decimal("60")
        return "Small" if (weight_kg <= Decimal("2") and s_ok and l_ok) else "Big"
    return "PremiumSmall" if weight_kg <= Decimal("5") else "PremiumBig"


def select_tariff(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
    *,
    price_rub: Decimal,
    price_cny: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> tuple[PricingLogisticsTariff, WeightEval, list[str]]:
    active = [t for t in tariffs if t.is_active]
    if not active:
        raise AppError("物流资费库暂无启用渠道，请先在资费库中添加或启用", status_code=422, code="NO_ACTIVE_TARIFF")

    extra_warnings: list[str] = []
    if req.tariff_id:
        explicit = next((t for t in tariffs if t.id == req.tariff_id), None)
        if not explicit:
            raise AppError("指定的物流渠道不存在", status_code=404, code="TARIFF_NOT_FOUND")
        if not explicit.is_active:
            extra_warnings.append("当前指定渠道已停用，建议切换至启用渠道")
        w_eval = evaluate_weight_and_limits(
            explicit,
            actual_weight_kg=req.actual_weight_kg,
            price_rub=price_rub,
            price_cny=price_cny,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        return explicit, w_eval, extra_warnings + w_eval.warnings

    pool = active
    if req.provider_name and req.provider_name != "Auto":
        by_provider = [t for t in active if t.provider_name == req.provider_name]
        if by_provider:
            pool = by_provider
        else:
            extra_warnings.append(f"承运商 {req.provider_name} 暂无启用渠道，已自动切换可用渠道")

    use_cny_bounds = any(t.max_goods_value_cny is not None for t in pool)
    tier_key = req.tier_key
    if not tier_key or tier_key == "Auto":
        matched_tier = None
        for cand_tier in AUTO_TIER_ORDER:
            tier_rows = [t for t in pool if t.tier_key == cand_tier]
            for tr in tier_rows:
                w_test = evaluate_weight_and_limits(
                    tr,
                    actual_weight_kg=req.actual_weight_kg,
                    price_rub=price_rub,
                    price_cny=price_cny,
                    volume_cm3=volume_cm3,
                    side_sum_cm=side_sum_cm,
                    longest_side_cm=longest_side_cm,
                    partial_dims=False,
                )
                if not w_test.warnings:
                    matched_tier = cand_tier
                    break
            if matched_tier:
                break
        tier_key = matched_tier or _fallback_tier(
            req.actual_weight_kg,
            price_rub,
            price_cny,
            use_cny_bounds,
            side_sum_cm,
            longest_side_cm,
        )

    candidates = [t for t in pool if t.tier_key == tier_key]
    if not candidates:
        candidates = [t for t in active if t.tier_key == tier_key]
    if not candidates:
        candidates = pool

    if req.transport_type and req.transport_type != "Auto":
        exact_trans = [t for t in candidates if t.transport_type == req.transport_type]
        if exact_trans:
            candidates = exact_trans
        else:
            fallback_trans = "Economy" if req.transport_type == "Standard" else "Standard"
            alt = [t for t in candidates if t.transport_type == fallback_trans]
            if alt:
                candidates = alt
            extra_warnings.append(f"该分层暂无 {req.transport_type} 运输方式，已切换备选渠道")

    scored: list[tuple[int, Decimal, PricingLogisticsTariff, WeightEval]] = []
    for t in candidates:
        w_eval = evaluate_weight_and_limits(
            t,
            actual_weight_kg=req.actual_weight_kg,
            price_rub=price_rub,
            price_cny=price_cny,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        ship_cny = compute_shipping_cny(t, w_eval.chargeable_weight_kg)
        scored.append((len(w_eval.warnings), ship_cny, t, w_eval))

    scored.sort(key=lambda item: (item[0], item[1], item[2].code))
    _, _, chosen, chosen_eval = scored[0]
    return chosen, chosen_eval, extra_warnings + chosen_eval.warnings


@dataclass
class UnitEvalResult:
    tariff: PricingLogisticsTariff
    weight_eval: WeightEval
    warnings: list[str]
    price_rub: Decimal
    price_cny: Decimal
    shipping_cny: Decimal
    shipping_rub: Decimal
    vat_rub: Decimal
    vat_cny: Decimal
    commission_rub: Decimal
    return_reserve_rub: Decimal
    acquiring_rub: Decimal
    electronic_service_rub: Decimal
    contract_conclusion_rub: Decimal
    withdrawal_rub: Decimal
    platform_fees_rub: Decimal
    platform_fees_cny: Decimal
    total_fixed_cost_cny: Decimal
    ad_cost_rub: Decimal
    ad_cost_cny: Decimal
    pre_ad_profit_rub: Decimal
    pre_ad_profit_cny: Decimal
    pre_ad_margin_pct: Decimal
    net_profit_rub: Decimal
    net_profit_cny: Decimal
    net_margin_pct: Decimal
    break_even_roi: Decimal | None


def evaluate_at_price(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
    *,
    price_rub: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> UnitEvalResult:
    ex = Decimal(req.exchange_rate)
    price_cny = price_rub / ex
    tariff, w_eval, warnings = select_tariff(
        tariffs,
        req,
        price_rub=price_rub,
        price_cny=price_cny,
        volume_cm3=volume_cm3,
        side_sum_cm=side_sum_cm,
        longest_side_cm=longest_side_cm,
        partial_dims=partial_dims,
    )
    shipping_cny = compute_shipping_cny(tariff, w_eval.chargeable_weight_kg)
    shipping_rub = shipping_cny * ex

    use_vat = req.include_import_vat if req.include_import_vat is not None else default_include_import_vat()
    vat_pct = Decimal(req.import_vat_pct) if use_vat else Decimal("0")
    vat_rub = (price_rub * vat_pct / (Decimal("100") + vat_pct)) if vat_pct > 0 else Decimal("0")
    vat_cny = vat_rub / ex

    commission_rub = price_rub * Decimal(req.commission_pct) / Decimal("100")
    return_reserve_rub = price_rub * Decimal(req.return_rate_pct) / Decimal("100")
    acquiring_rub = price_rub * Decimal(req.acquiring_pct) / Decimal("100")

    raw_es = price_rub * Decimal(req.electronic_service_pct) / Decimal("100")
    es_min = Decimal(req.electronic_service_min_rub)
    es_max = max(es_min, Decimal(req.electronic_service_max_rub))
    electronic_service_rub = min(max(raw_es, es_min), es_max)

    contract_conclusion_rub = price_rub * Decimal(req.contract_conclusion_pct) / Decimal("100")
    platform_core_rub = (
        commission_rub
        + return_reserve_rub
        + acquiring_rub
        + electronic_service_rub
        + contract_conclusion_rub
    )
    withdrawal_rub = (
        max(price_rub - vat_rub - platform_core_rub, Decimal("0"))
        * Decimal(req.withdrawal_pct)
        / Decimal("100")
    )
    platform_fees_rub = platform_core_rub + withdrawal_rub
    platform_fees_cny = platform_fees_rub / ex

    purchase_cny = Decimal(req.purchase_cost_cny)
    sticker_cny = Decimal(req.sticker_fee_cny)
    total_fixed_cost_cny = purchase_cny + sticker_cny + shipping_cny + platform_fees_cny + vat_cny

    pre_ad_profit_cny = price_cny - total_fixed_cost_cny
    pre_ad_profit_rub = pre_ad_profit_cny * ex

    ad_cost_rub = price_rub * Decimal(req.ad_pct) / Decimal("100")
    ad_cost_cny = ad_cost_rub / ex

    net_profit_cny = pre_ad_profit_cny - ad_cost_cny
    net_profit_rub = net_profit_cny * ex

    pre_ad_margin_pct = (pre_ad_profit_cny * Decimal("100") / price_cny) if price_cny > 0 else Decimal("0")
    net_margin_pct = (net_profit_cny * Decimal("100") / price_cny) if price_cny > 0 else Decimal("0")
    break_even_roi = (price_cny / pre_ad_profit_cny) if pre_ad_profit_cny > 0 else None

    return UnitEvalResult(
        tariff=tariff,
        weight_eval=w_eval,
        warnings=warnings,
        price_rub=price_rub,
        price_cny=price_cny,
        shipping_cny=shipping_cny,
        shipping_rub=shipping_rub,
        vat_rub=vat_rub,
        vat_cny=vat_cny,
        commission_rub=commission_rub,
        return_reserve_rub=return_reserve_rub,
        acquiring_rub=acquiring_rub,
        electronic_service_rub=electronic_service_rub,
        contract_conclusion_rub=contract_conclusion_rub,
        withdrawal_rub=withdrawal_rub,
        platform_fees_rub=platform_fees_rub,
        platform_fees_cny=platform_fees_cny,
        total_fixed_cost_cny=total_fixed_cost_cny,
        ad_cost_rub=ad_cost_rub,
        ad_cost_cny=ad_cost_cny,
        pre_ad_profit_rub=pre_ad_profit_rub,
        pre_ad_profit_cny=pre_ad_profit_cny,
        pre_ad_margin_pct=pre_ad_margin_pct,
        net_profit_rub=net_profit_rub,
        net_profit_cny=net_profit_cny,
        net_margin_pct=net_margin_pct,
        break_even_roi=break_even_roi,
    )


def _bisect_segment(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
    *,
    low: Decimal,
    high: Decimal,
    target_margin_pct: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> Decimal | None:
    if high < low:
        return None
    high_eval = evaluate_at_price(
        tariffs,
        req,
        price_rub=high,
        volume_cm3=volume_cm3,
        side_sum_cm=side_sum_cm,
        longest_side_cm=longest_side_cm,
        partial_dims=partial_dims,
    )
    if high_eval.net_margin_pct < target_margin_pct:
        return None

    low_eval = evaluate_at_price(
        tariffs,
        req,
        price_rub=low,
        volume_cm3=volume_cm3,
        side_sum_cm=side_sum_cm,
        longest_side_cm=longest_side_cm,
        partial_dims=partial_dims,
    )
    if low_eval.net_margin_pct >= target_margin_pct:
        return q_money(low)

    lo = low
    hi = high
    for _ in range(56):
        mid = (lo + hi) / Decimal("2")
        mid_eval = evaluate_at_price(
            tariffs,
            req,
            price_rub=mid,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        if mid_eval.net_margin_pct >= target_margin_pct:
            hi = mid
        else:
            lo = mid

    solved = hi.quantize(TWO_PLACES, rounding=ROUND_CEILING)
    if solved > high:
        solved = high
    check = evaluate_at_price(
        tariffs,
        req,
        price_rub=solved,
        volume_cm3=volume_cm3,
        side_sum_cm=side_sum_cm,
        longest_side_cm=longest_side_cm,
        partial_dims=partial_dims,
    )
    if check.net_margin_pct < target_margin_pct and solved + Decimal("0.01") <= high:
        solved = solved + Decimal("0.01")
    return solved


def solve_price_for_target_margin(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
    *,
    target_margin_pct: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> Decimal | None:
    """Solve minimum RUB selling price reaching target_margin_pct, segmenting goods-value tiers."""
    ex = Decimal(req.exchange_rate)
    uses_cny = any(t.max_goods_value_cny is not None for t in tariffs if t.is_active)

    if req.tariff_id or (req.tier_key and req.tier_key != "Auto"):
        segments = [(Decimal("1"), Decimal("500000"))]
    elif uses_cny:
        t1 = max(Decimal("1"), (Decimal("135") * ex).quantize(TWO_PLACES))
        t2 = max(t1 + Decimal("1"), (Decimal("635") * ex).quantize(TWO_PLACES))
        t3 = max(t2 + Decimal("1"), (Decimal("22525") * ex).quantize(TWO_PLACES))
        segments = [
            (Decimal("1"), t1),
            (t1 + Decimal("0.01"), t2),
            (t2 + Decimal("0.01"), max(t3, Decimal("500000"))),
        ]
    else:
        segments = [
            (Decimal("1"), Decimal("1500")),
            (Decimal("1501"), Decimal("7000")),
            (Decimal("7001"), Decimal("500000")),
        ]

    for seg_lo, seg_hi in segments:
        cand = _bisect_segment(
            tariffs,
            req,
            low=seg_lo,
            high=seg_hi,
            target_margin_pct=target_margin_pct,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        if cand is not None:
            return cand
    return None


def _build_candidates(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
    *,
    selected_id: str,
    price_rub: Decimal,
    price_cny: Decimal,
    volume_cm3: Decimal | None,
    side_sum_cm: Decimal | None,
    longest_side_cm: Decimal | None,
    partial_dims: bool,
) -> list[CandidateChannelItem]:
    pool = [t for t in tariffs if t.is_active]
    if req.provider_name and req.provider_name != "Auto":
        by_p = [t for t in pool if t.provider_name == req.provider_name]
        if by_p:
            pool = by_p

    rows: list[tuple[int, Decimal, PricingLogisticsTariff, WeightEval]] = []
    for t in pool:
        w_eval = evaluate_weight_and_limits(
            t,
            actual_weight_kg=req.actual_weight_kg,
            price_rub=price_rub,
            price_cny=price_cny,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        ship_cny = compute_shipping_cny(t, w_eval.chargeable_weight_kg)
        rows.append((len(w_eval.warnings), ship_cny, t, w_eval))

    rows.sort(key=lambda item: (item[0], item[1], item[2].code))
    picked = rows[:6]
    if not any(t.id == selected_id for _, _, t, _ in picked):
        sel_row = next((r for r in rows if r[2].id == selected_id), None)
        if sel_row:
            picked = [sel_row] + picked[:5]

    return [
        CandidateChannelItem(
            tariff_id=t.id,
            provider_name=t.provider_name,
            tier_key=t.tier_key,
            tier_label=t.tier_label,
            name=t.name,
            transport_type=t.transport_type,
            delivery_days=t.delivery_days,
            shipping_cny=dec_str(ship_cny) or "0.00",
            chargeable_weight_kg=_fmt_kg(w_eval.chargeable_weight_kg),
            weight_basis=w_eval.weight_basis,
            warnings=w_eval.warnings,
            is_selected=(t.id == selected_id),
        )
        for _, ship_cny, t, w_eval in picked
    ]


def calculate_pricing(
    tariffs: list[PricingLogisticsTariff],
    req: PricingCalculateRequest,
) -> dict:
    """Pure Decimal pricing calculation supporting GLS CNY-tier matching and 22% price-inclusive VAT."""
    with localcontext() as ctx:
        ctx.prec = 64
        use_vat = req.include_import_vat if req.include_import_vat is not None else default_include_import_vat()
        if req.include_import_vat is None:
            req = req.model_copy(update={"include_import_vat": use_vat})
        ex = Decimal(req.exchange_rate)
        volume_cm3, side_sum_cm, longest_side_cm, partial_dims = _extract_dims(req)

        if req.input_mode == "reverse":
            target_pct = req.target_net_margin_pct if req.target_net_margin_pct is not None else Decimal("15")
            solved_rub = solve_price_for_target_margin(
                tariffs,
                req,
                target_margin_pct=Decimal(target_pct),
                volume_cm3=volume_cm3,
                side_sum_cm=side_sum_cm,
                longest_side_cm=longest_side_cm,
                partial_dims=partial_dims,
            )
            if solved_rub is None:
                raise AppError(
                    "当前费率、税费与成本组合下无法达到目标净利率，请降低目标净利率或调整参数",
                    status_code=422,
                    code="UNREACHABLE_TARGET_MARGIN",
                )
            price_rub = solved_rub
        else:
            if req.selling_price is None:
                raise AppError("正向测算模式下请填写售价", status_code=422, code="MISSING_SELLING_PRICE")
            price_rub = (
                Decimal(req.selling_price) * ex
                if req.price_currency == "CNY"
                else Decimal(req.selling_price)
            )
            if price_rub <= 0:
                raise AppError("售价折算后必须大于 0", status_code=422, code="INVALID_SELLING_PRICE")

        res = evaluate_at_price(
            tariffs,
            req,
            price_rub=price_rub,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )

        break_even_rub = solve_price_for_target_margin(
            tariffs,
            req,
            target_margin_pct=Decimal("0"),
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        break_even_cny = (break_even_rub / ex) if break_even_rub is not None else None

        promo_pct = Decimal(req.promo_discount_pct)
        disc_price_rub = max(price_rub * (Decimal("100") - promo_pct) / Decimal("100"), Decimal("0.01"))
        disc_eval = evaluate_at_price(
            tariffs,
            req,
            price_rub=disc_price_rub,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )
        if break_even_rub is not None and price_rub > 0:
            raw_safe = (Decimal("1") - break_even_rub / price_rub) * Decimal("100")
            max_safe_discount = max(raw_safe, Decimal("0"))
        else:
            max_safe_discount = Decimal("0")

        is_below_floor = disc_eval.net_profit_cny < 0 or (
            break_even_rub is not None and disc_price_rub < break_even_rub
        )

        warnings = list(dict.fromkeys(res.warnings))
        if res.net_profit_cny < 0:
            warnings.append("当前售价扣除预留广告费后处于亏损状态")
        if promo_pct > 0 and is_below_floor:
            warnings.append(
                f"当前 {_fmt_pct(promo_pct)}% 促销折扣已击穿保本底价（安全上限 {_fmt_pct(max_safe_discount)}%）"
            )
        if res.price_cny >= Decimal("1600"):
            warnings.append("售价已达 ¥1,600（约 200€）海关线，将转为海关按货值+5%全额关税征收")

        cliff_tips: list[str] = []
        uses_cny = any(t.max_goods_value_cny is not None for t in tariffs if t.is_active)
        if (
            uses_cny
            and not req.tariff_id
            and res.price_cny > Decimal("135")
            and res.price_cny <= Decimal("185")
            and req.actual_weight_kg <= Decimal("0.5")
        ):
            at_135 = evaluate_at_price(
                tariffs,
                req,
                price_rub=Decimal("135") * ex,
                volume_cm3=volume_cm3,
                side_sum_cm=side_sum_cm,
                longest_side_cm=longest_side_cm,
                partial_dims=partial_dims,
            )
            if at_135.net_profit_cny > res.net_profit_cny:
                cliff_tips.append(
                    f"档位悬崖提示：当前 ¥{dec_str(res.price_cny)} 跨入 Small 档（运费 ¥{dec_str(res.shipping_cny)}）；"
                    f"若压价至 ¥135（{dec_str(Decimal('135') * ex)} ₽）卡进 Extra Small，运费降至 ¥{dec_str(at_135.shipping_cny)}，"
                    f"净利反增至 ¥{dec_str(at_135.net_profit_cny)}（{_fmt_pct(at_135.net_margin_pct)}%）。"
                )
        elif (
            uses_cny
            and not req.tariff_id
            and res.price_cny <= Decimal("135")
            and req.actual_weight_kg > Decimal("0.5")
            and req.actual_weight_kg <= Decimal("0.65")
        ):
            cliff_tips.append(
                f"包装减重提示：当前实重 {_fmt_kg(req.actual_weight_kg)} kg 刚好超出 500g 落入 Budget 档，"
                f"若减重至 0.5 kg 以内进 Extra Small，单票固定费可从 ¥22.25 降至 ¥2.90。"
            )

        risk: PricingRiskLevel = (
            "loss"
            if res.net_profit_cny < 0
            else ("thin" if warnings or res.net_margin_pct < Decimal("10") else "healthy")
        )

        def pct_of(amount_rub: Decimal) -> str:
            return _fmt_pct(amount_rub * Decimal("100") / price_rub) if price_rub > 0 else "0.00"

        purchase_rub = Decimal(req.purchase_cost_cny) * ex
        sticker_rub = Decimal(req.sticker_fee_cny) * ex
        breakdown = [
            PricingCostLine(
                key="purchase",
                label="商品采购成本",
                amount_rub=dec_str(purchase_rub) or "0.00",
                amount_cny=dec_str(Decimal(req.purchase_cost_cny)) or "0.00",
                pct_of_price=pct_of(purchase_rub),
            ),
            PricingCostLine(
                key="sticker",
                label="贴单与包材杂费",
                amount_rub=dec_str(sticker_rub) or "0.00",
                amount_cny=dec_str(Decimal(req.sticker_fee_cny)) or "0.00",
                pct_of_price=pct_of(sticker_rub),
            ),
            PricingCostLine(
                key="shipping",
                label=f"国际物流（{res.tariff.name}）",
                amount_rub=dec_str(res.shipping_rub) or "0.00",
                amount_cny=dec_str(res.shipping_cny) or "0.00",
                pct_of_price=pct_of(res.shipping_rub),
            ),
        ]
        if use_vat and Decimal(req.import_vat_pct) > 0:
            vat_label_pct = f"{Decimal(req.import_vat_pct):.2f}".rstrip("0").rstrip(".")
            breakdown.append(
                PricingCostLine(
                    key="vat",
                    label=f"{vat_label_pct}% 进口 VAT（价内税）",
                    amount_rub=dec_str(res.vat_rub) or "0.00",
                    amount_cny=dec_str(res.vat_cny) or "0.00",
                    pct_of_price=pct_of(res.vat_rub),
                )
            )
        breakdown.extend(
            [
                PricingCostLine(
                    key="commission",
                    label="平台销售佣金",
                    amount_rub=dec_str(res.commission_rub) or "0.00",
                    amount_cny=dec_str(res.commission_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.commission_rub),
                ),
                PricingCostLine(
                    key="return_reserve",
                    label="退货损耗预留",
                    amount_rub=dec_str(res.return_reserve_rub) or "0.00",
                    amount_cny=dec_str(res.return_reserve_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.return_reserve_rub),
                ),
                PricingCostLine(
                    key="acquiring",
                    label="平台收单费",
                    amount_rub=dec_str(res.acquiring_rub) or "0.00",
                    amount_cny=dec_str(res.acquiring_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.acquiring_rub),
                ),
                PricingCostLine(
                    key="electronic_service",
                    label="电子服务费",
                    amount_rub=dec_str(res.electronic_service_rub) or "0.00",
                    amount_cny=dec_str(res.electronic_service_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.electronic_service_rub),
                ),
                PricingCostLine(
                    key="contract_conclusion",
                    label="合同订立费",
                    amount_rub=dec_str(res.contract_conclusion_rub) or "0.00",
                    amount_cny=dec_str(res.contract_conclusion_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.contract_conclusion_rub),
                ),
                PricingCostLine(
                    key="withdrawal",
                    label="提现换汇损耗",
                    amount_rub=dec_str(res.withdrawal_rub) or "0.00",
                    amount_cny=dec_str(res.withdrawal_rub / ex) or "0.00",
                    pct_of_price=pct_of(res.withdrawal_rub),
                ),
                PricingCostLine(
                    key="advertising",
                    label="广告推广预留",
                    amount_rub=dec_str(res.ad_cost_rub) or "0.00",
                    amount_cny=dec_str(res.ad_cost_cny) or "0.00",
                    pct_of_price=pct_of(res.ad_cost_rub),
                ),
                PricingCostLine(
                    key="net_profit",
                    label="预计单笔净利",
                    amount_rub=dec_str(res.net_profit_rub) or "0.00",
                    amount_cny=dec_str(res.net_profit_cny) or "0.00",
                    pct_of_price=pct_of(res.net_profit_rub),
                ),
            ]
        )

        candidates = _build_candidates(
            tariffs,
            req,
            selected_id=res.tariff.id,
            price_rub=price_rub,
            price_cny=res.price_cny,
            volume_cm3=volume_cm3,
            side_sum_cm=side_sum_cm,
            longest_side_cm=longest_side_cm,
            partial_dims=partial_dims,
        )

        promo_analysis = PromoAnalysis(
            promo_discount_pct=_fmt_pct(promo_pct),
            discounted_price_rub=dec_str(disc_price_rub) or "0.00",
            discounted_price_cny=dec_str(disc_price_rub / ex) or "0.00",
            discounted_net_profit_rub=dec_str(disc_eval.net_profit_rub) or "0.00",
            discounted_net_profit_cny=dec_str(disc_eval.net_profit_cny) or "0.00",
            discounted_net_margin_pct=_fmt_pct(disc_eval.net_margin_pct),
            max_safe_discount_pct=_fmt_pct(max_safe_discount),
            is_below_floor=is_below_floor,
        )

        return {
            "input_mode": req.input_mode,
            "selling_price_rub": dec_str(res.price_rub) or "0.00",
            "selling_price_cny": dec_str(res.price_cny) or "0.00",
            "exchange_rate": f"{ex:.4f}".rstrip("0").rstrip("."),
            "tariff": res.tariff,
            "candidate_channels": candidates,
            "actual_weight_kg": _fmt_kg(res.weight_eval.actual_weight_kg),
            "volume_cm3": (
                f"{res.weight_eval.volume_cm3.quantize(TWO_PLACES, rounding=ROUND_HALF_UP):.2f}"
                if res.weight_eval.volume_cm3 is not None
                else None
            ),
            "side_sum_cm": _fmt_cm(res.weight_eval.side_sum_cm) if res.weight_eval.side_sum_cm is not None else None,
            "longest_side_cm": (
                _fmt_cm(res.weight_eval.longest_side_cm) if res.weight_eval.longest_side_cm is not None else None
            ),
            "volumetric_weight_kg": (
                _fmt_kg(res.weight_eval.volumetric_weight_kg)
                if res.weight_eval.volumetric_weight_kg is not None
                else None
            ),
            "chargeable_weight_kg": _fmt_kg(res.weight_eval.chargeable_weight_kg),
            "weight_basis": res.weight_eval.weight_basis,
            "volumetric_rule_applied": res.weight_eval.volumetric_rule_applied,
            "shipping_cny": dec_str(res.shipping_cny) or "0.00",
            "shipping_rub": dec_str(res.shipping_rub) or "0.00",
            "purchase_cost_cny": dec_str(Decimal(req.purchase_cost_cny)) or "0.00",
            "sticker_fee_cny": dec_str(Decimal(req.sticker_fee_cny)) or "0.00",
            "platform_fees_rub": dec_str(res.platform_fees_rub) or "0.00",
            "platform_fees_cny": dec_str(res.platform_fees_cny) or "0.00",
            "include_import_vat": use_vat,
            "import_vat_pct": _fmt_pct(Decimal(req.import_vat_pct) if use_vat else Decimal("0")),
            "vat_rub": dec_str(res.vat_rub) or "0.00",
            "vat_cny": dec_str(res.vat_cny) or "0.00",
            "total_fixed_cost_cny": dec_str(res.total_fixed_cost_cny) or "0.00",
            "ad_cost_rub": dec_str(res.ad_cost_rub) or "0.00",
            "ad_cost_cny": dec_str(res.ad_cost_cny) or "0.00",
            "pre_ad_profit_rub": dec_str(res.pre_ad_profit_rub) or "0.00",
            "pre_ad_profit_cny": dec_str(res.pre_ad_profit_cny) or "0.00",
            "pre_ad_margin_pct": _fmt_pct(res.pre_ad_margin_pct),
            "net_profit_rub": dec_str(res.net_profit_rub) or "0.00",
            "net_profit_cny": dec_str(res.net_profit_cny) or "0.00",
            "net_margin_pct": _fmt_pct(res.net_margin_pct),
            "break_even_roi": _fmt_pct(res.break_even_roi) if res.break_even_roi is not None else None,
            "break_even_price_rub": dec_str(break_even_rub) if break_even_rub is not None else None,
            "break_even_price_cny": dec_str(break_even_cny) if break_even_cny is not None else None,
            "risk_level": risk,
            "warnings": warnings,
            "cliff_tips": cliff_tips,
            "cost_breakdown": breakdown,
            "promo_analysis": promo_analysis,
        }
