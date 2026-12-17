from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

PricingInputMode = Literal["forward", "reverse"]
PricingCurrency = Literal["RUB", "CNY"]
PricingRiskLevel = Literal["healthy", "thin", "loss"]


class TariffCreateRequest(BaseModel):
    code: str | None = Field(default=None, max_length=80)
    provider_name: str = Field(min_length=1, max_length=64)
    transport_type: str = Field(min_length=1, max_length=32)
    tier_key: str = Field(min_length=1, max_length=32)
    tier_label: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    delivery_days: str = Field(default="", max_length=40)
    base_fee_cny: Decimal = Field(ge=0)
    per_gram_fee_cny: Decimal = Field(ge=0)
    min_weight_kg: Decimal = Field(default=Decimal("0"), ge=0)
    max_weight_kg: Decimal = Field(gt=0)
    min_goods_value_rub: Decimal = Field(default=Decimal("0"), ge=0)
    max_goods_value_rub: Decimal = Field(gt=0)
    min_goods_value_cny: Decimal | None = Field(default=None, ge=0)
    max_goods_value_cny: Decimal | None = Field(default=None, gt=0)
    max_side_sum_cm: Decimal | None = Field(default=None, gt=0)
    max_longest_side_cm: Decimal | None = Field(default=None, gt=0)
    max_volume_weight_kg: Decimal | None = Field(default=None, gt=0)
    volume_divisor: Decimal = Field(default=Decimal("12000"), gt=0)
    volume_threshold_side_sum_cm: Decimal | None = Field(default=None, ge=0)
    weight_rounding_grams: int | None = Field(default=None, ge=1)
    is_default_provider: bool = False
    is_active: bool = True
    note: str | None = None


class TariffUpdateRequest(BaseModel):
    provider_name: str | None = Field(default=None, min_length=1, max_length=64)
    transport_type: str | None = Field(default=None, min_length=1, max_length=32)
    tier_key: str | None = Field(default=None, min_length=1, max_length=32)
    tier_label: str | None = Field(default=None, min_length=1, max_length=64)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    delivery_days: str | None = Field(default=None, max_length=40)
    base_fee_cny: Decimal | None = Field(default=None, ge=0)
    per_gram_fee_cny: Decimal | None = Field(default=None, ge=0)
    min_weight_kg: Decimal | None = Field(default=None, ge=0)
    max_weight_kg: Decimal | None = Field(default=None, gt=0)
    min_goods_value_rub: Decimal | None = Field(default=None, ge=0)
    max_goods_value_rub: Decimal | None = Field(default=None, gt=0)
    min_goods_value_cny: Decimal | None = None
    max_goods_value_cny: Decimal | None = None
    max_side_sum_cm: Decimal | None = None
    max_longest_side_cm: Decimal | None = None
    max_volume_weight_kg: Decimal | None = None
    volume_divisor: Decimal | None = Field(default=None, gt=0)
    volume_threshold_side_sum_cm: Decimal | None = None
    weight_rounding_grams: int | None = None
    is_default_provider: bool | None = None
    is_active: bool | None = None
    note: str | None = None


class TariffResponse(BaseModel):
    id: str
    code: str
    provider_name: str
    transport_type: str
    tier_key: str
    tier_label: str
    name: str
    delivery_days: str
    base_fee_cny: str
    per_gram_fee_cny: str
    min_weight_kg: str
    max_weight_kg: str
    min_goods_value_rub: str
    max_goods_value_rub: str
    min_goods_value_cny: str | None
    max_goods_value_cny: str | None
    max_side_sum_cm: str | None
    max_longest_side_cm: str | None
    max_volume_weight_kg: str | None
    volume_divisor: str
    volume_threshold_side_sum_cm: str | None
    weight_rounding_grams: int | None
    is_default_provider: bool
    is_active: bool
    note: str | None
    updated_at: datetime


class PricingDefaultsResponse(BaseModel):
    store_id: str | None
    exchange_rate: str | None
    exchange_rate_date: date | None
    exchange_rate_purpose: str | None
    exchange_rate_source: str | None
    commission_pct: str
    return_rate_pct: str
    acquiring_pct: str
    electronic_service_pct: str
    electronic_service_min_rub: str
    electronic_service_max_rub: str
    contract_conclusion_pct: str
    withdrawal_pct: str
    ad_pct: str
    promo_discount_pct: str


class PricingSkuOption(BaseModel):
    sku: str
    product_name: str | None
    latest_cost_cny: str | None


class SkuBenchmarkResponse(BaseModel):
    store_id: str
    sku: str
    product_name: str | None
    latest_cost_cny: str | None
    cost_effective_from: date | None
    window_label: str
    window_start: date
    window_end: date
    order_count: int
    accounted_order_count: int
    units_sold: int
    returned_count: int
    return_rate_pct: str | None
    avg_selling_price_rub: str | None
    avg_selling_price_cny: str | None
    avg_platform_fee_cny: str | None
    avg_purchase_cost_cny: str | None
    avg_net_profit_cny: str | None
    actual_margin_pct: str | None
    actual_commission_pct: str | None


class PricingCalculateRequest(BaseModel):
    store_id: str | None = None
    sku: str | None = None
    input_mode: PricingInputMode = "forward"
    price_currency: PricingCurrency = "RUB"
    selling_price: Decimal | None = Field(default=None, gt=0, le=Decimal("1000000"))
    target_net_margin_pct: Decimal | None = Field(default=None, ge=Decimal("-50"), le=Decimal("85"))

    purchase_cost_cny: Decimal = Field(ge=0)
    sticker_fee_cny: Decimal = Field(default=Decimal("0"), ge=0)
    exchange_rate: Decimal = Field(gt=0)

    actual_weight_kg: Decimal = Field(gt=0, le=Decimal("200"))
    length_cm: Decimal | None = Field(default=None, gt=0, le=Decimal("500"))
    width_cm: Decimal | None = Field(default=None, gt=0, le=Decimal("500"))
    height_cm: Decimal | None = Field(default=None, gt=0, le=Decimal("500"))

    tariff_id: str | None = None
    provider_name: str = Field(default="Auto", max_length=64)
    tier_key: str = Field(default="Auto", max_length=32)
    transport_type: str = Field(default="Auto", max_length=32)

    commission_pct: Decimal = Field(default=Decimal("14"), ge=0, le=Decimal("80"))
    return_rate_pct: Decimal = Field(default=Decimal("0"), ge=0, le=Decimal("80"))
    acquiring_pct: Decimal = Field(default=Decimal("1.5"), ge=0, le=Decimal("30"))
    electronic_service_pct: Decimal = Field(default=Decimal("2"), ge=0, le=Decimal("30"))
    electronic_service_min_rub: Decimal = Field(default=Decimal("15"), ge=0)
    electronic_service_max_rub: Decimal = Field(default=Decimal("200"), ge=0)
    contract_conclusion_pct: Decimal = Field(default=Decimal("0.33"), ge=0, le=Decimal("30"))
    withdrawal_pct: Decimal = Field(default=Decimal("1.2"), ge=0, le=Decimal("30"))
    ad_pct: Decimal = Field(default=Decimal("0"), ge=0, le=Decimal("80"))
    promo_discount_pct: Decimal = Field(default=Decimal("0"), ge=0, lt=Decimal("95"))
    include_import_vat: bool | None = None
    import_vat_pct: Decimal = Field(default=Decimal("22"), ge=0, le=Decimal("50"))


class PricingCostLine(BaseModel):
    key: str
    label: str
    amount_rub: str
    amount_cny: str
    pct_of_price: str


class CandidateChannelItem(BaseModel):
    tariff_id: str
    provider_name: str
    tier_key: str
    tier_label: str
    name: str
    transport_type: str
    delivery_days: str
    shipping_cny: str
    chargeable_weight_kg: str
    weight_basis: str
    warnings: list[str]
    is_selected: bool


class PromoAnalysis(BaseModel):
    promo_discount_pct: str
    discounted_price_rub: str
    discounted_price_cny: str
    discounted_net_profit_rub: str
    discounted_net_profit_cny: str
    discounted_net_margin_pct: str
    max_safe_discount_pct: str
    is_below_floor: bool


class PricingCalculateResponse(BaseModel):
    input_mode: PricingInputMode
    selling_price_rub: str
    selling_price_cny: str
    exchange_rate: str

    selected_tariff: TariffResponse
    candidate_channels: list[CandidateChannelItem]

    actual_weight_kg: str
    volume_cm3: str | None
    side_sum_cm: str | None
    longest_side_cm: str | None
    volumetric_weight_kg: str | None
    chargeable_weight_kg: str
    weight_basis: Literal["actual", "volumetric"]
    volumetric_rule_applied: bool

    shipping_cny: str
    shipping_rub: str
    purchase_cost_cny: str
    sticker_fee_cny: str
    platform_fees_rub: str
    platform_fees_cny: str
    include_import_vat: bool
    import_vat_pct: str
    vat_rub: str
    vat_cny: str
    total_fixed_cost_cny: str
    ad_cost_rub: str
    ad_cost_cny: str
    pre_ad_profit_rub: str
    pre_ad_profit_cny: str
    pre_ad_margin_pct: str
    net_profit_rub: str
    net_profit_cny: str
    net_margin_pct: str
    break_even_roi: str | None

    break_even_price_rub: str | None
    break_even_price_cny: str | None
    risk_level: PricingRiskLevel
    warnings: list[str]
    cliff_tips: list[str] = []
    cost_breakdown: list[PricingCostLine]
    promo_analysis: PromoAnalysis
    sku_benchmark: SkuBenchmarkResponse | None = None
    margin_delta_pct: str | None = None


class PricingScenarioCreateRequest(BaseModel):
    store_id: str | None = None
    sku: str | None = Field(default=None, max_length=120)
    product_name: str = Field(min_length=1, max_length=255)
    note: str | None = None
    calculation: PricingCalculateRequest


class PricingScenarioResponse(BaseModel):
    id: str
    store_id: str | None
    store_name: str | None
    sku: str | None
    product_name: str
    tariff_id: str | None
    tariff_name: str | None
    input_mode: str
    price_currency: str
    selling_price_rub: str
    selling_price_cny: str
    purchase_cost_cny: str
    sticker_fee_cny: str
    exchange_rate: str
    actual_weight_kg: str
    length_cm: str | None
    width_cm: str | None
    height_cm: str | None
    commission_pct: str
    return_rate_pct: str
    acquiring_pct: str
    electronic_service_pct: str
    electronic_service_min_rub: str
    electronic_service_max_rub: str
    contract_conclusion_pct: str
    withdrawal_pct: str
    ad_pct: str
    promo_discount_pct: str
    include_import_vat: bool
    import_vat_pct: str
    target_net_margin_pct: str | None
    computed_logistics_cny: str
    computed_net_profit_cny: str
    computed_net_margin_pct: str
    break_even_price_rub: str | None
    risk_level: str
    note: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime
    result_snapshot: PricingCalculateResponse | None = None
