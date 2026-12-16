from datetime import date
from decimal import Decimal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.decimal_utils import q_money

from .models import FeeCalcMode, FeeRule, FeeType

DEFAULT_FEE_RULES = [
    {
        "name": "平台销售佣金暂估",
        "fee_type": FeeType.commission,
        "calc_mode": FeeCalcMode.percent,
        "rate_value": Decimal("14.0"),
        "min_per_unit": None,
        "max_per_unit": None,
        "currency": "RUB",
        "note": "默认全局暂估：商品接口未返回佣金且未出实出流水时，按设定比例暂估",
    },
    {
        "name": "平台收单暂估",
        "fee_type": FeeType.acquiring,
        "calc_mode": FeeCalcMode.percent,
        "rate_value": Decimal("1.5"),
        "min_per_unit": None,
        "max_per_unit": None,
        "currency": "RUB",
        "note": "默认全局暂估：整单未匹配实际收单流水时按设定比例暂估",
    },
    {
        "name": "电子服务费暂估",
        "fee_type": FeeType.electronic_service,
        "calc_mode": FeeCalcMode.percent_with_clamp,
        "rate_value": Decimal("2.0"),
        "min_per_unit": Decimal("15.0"),
        "max_per_unit": Decimal("200.0"),
        "currency": "RUB",
        "note": "跨境电子服务费默认模板，可按店铺覆写",
    },
    {
        "name": "合同订立费暂估",
        "fee_type": FeeType.contract_conclusion,
        "calc_mode": FeeCalcMode.percent,
        "rate_value": Decimal("0.33"),
        "min_per_unit": None,
        "max_per_unit": None,
        "currency": "RUB",
        "note": "合同订立费默认模板，可按店铺覆写",
    },
]


def ensure_default_fee_rules(db: Session) -> int:
    """Seed global default fee rules if none exist yet."""
    existing = db.scalar(select(FeeRule.id).limit(1))
    if existing:
        return 0
    for item in DEFAULT_FEE_RULES:
        db.add(FeeRule(store_id=None, effective_from=date(2024, 1, 1), is_active=True, **item))
    db.commit()
    return len(DEFAULT_FEE_RULES)


def match_fee_rule(
    db: Session,
    store_id: str,
    fee_type: FeeType,
    target_date: date,
) -> FeeRule | None:
    """Store-specific rule takes priority over global default (store_id IS NULL)."""
    rows = db.scalars(
        select(FeeRule)
        .where(
            FeeRule.fee_type == fee_type,
            FeeRule.is_active.is_(True),
            or_(FeeRule.store_id == store_id, FeeRule.store_id.is_(None)),
            FeeRule.effective_from <= target_date,
            or_(FeeRule.effective_to.is_(None), FeeRule.effective_to >= target_date),
        )
        .order_by(FeeRule.effective_from.desc())
    ).all()
    if not rows:
        return None
    store_specific = [r for r in rows if r.store_id == store_id]
    return store_specific[0] if store_specific else rows[0]


def evaluate_fee_rule(rule: FeeRule, gross_amount: Decimal, quantity: int) -> Decimal:
    """Return positive fee magnitude in rule's currency."""
    qty = Decimal(max(1, quantity))
    if rule.calc_mode == FeeCalcMode.percent:
        amt = gross_amount * Decimal(rule.rate_value) / Decimal("100")
        return q_money(amt) or Decimal("0")
    if rule.calc_mode == FeeCalcMode.fixed_per_unit:
        amt = Decimal(rule.rate_value) * qty
        return q_money(amt) or Decimal("0")
    if rule.calc_mode == FeeCalcMode.percent_with_clamp:
        per_unit_base = gross_amount / qty
        per_unit_fee = per_unit_base * Decimal(rule.rate_value) / Decimal("100")
        if rule.min_per_unit is not None and per_unit_fee < Decimal(rule.min_per_unit):
            per_unit_fee = Decimal(rule.min_per_unit)
        if rule.max_per_unit is not None and per_unit_fee > Decimal(rule.max_per_unit):
            per_unit_fee = Decimal(rule.max_per_unit)
        return q_money(per_unit_fee * qty) or Decimal("0")
    return Decimal("0")
