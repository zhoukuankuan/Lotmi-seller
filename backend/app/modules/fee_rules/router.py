from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.auth.deps import Actor, get_current_actor, require_roles
from app.modules.auth.models import UserRole
from app.modules.orders.models import Order
from app.modules.orders.profit_engine import compute_order_profit

from .models import FeeRule, FeeType
from .schemas import FeeRuleCreateRequest, FeeRuleResponse, FeeRuleUpdateRequest
from .service import ensure_default_fee_rules

router = APIRouter(prefix="/api/fee-rules", tags=["fee-rules"])


def _serialize(r: FeeRule) -> FeeRuleResponse:
    return FeeRuleResponse(
        id=r.id,
        store_id=r.store_id,
        name=r.name,
        fee_type=r.fee_type,
        calc_mode=r.calc_mode,
        rate_value=f"{r.rate_value:.4f}".rstrip("0").rstrip("."),
        min_per_unit=f"{r.min_per_unit:.2f}" if r.min_per_unit is not None else None,
        max_per_unit=f"{r.max_per_unit:.2f}" if r.max_per_unit is not None else None,
        currency=r.currency,
        effective_from=r.effective_from,
        effective_to=r.effective_to,
        is_active=r.is_active,
        note=r.note,
        updated_at=r.updated_at,
    )


@router.get("", response_model=list[FeeRuleResponse])
def list_fee_rules(
    store_id: str | None = Query(default=None),
    fee_type: FeeType | None = Query(default=None),
    _actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> list[FeeRuleResponse]:
    ensure_default_fee_rules(db)
    stmt = select(FeeRule)
    if store_id:
        stmt = stmt.where(FeeRule.store_id == store_id)
    if fee_type:
        stmt = stmt.where(FeeRule.fee_type == fee_type)
    rows = db.scalars(stmt.order_by(FeeRule.store_id.asc(), FeeRule.fee_type.asc(), FeeRule.effective_from.desc())).all()
    return [_serialize(r) for r in rows]


@router.post("", response_model=FeeRuleResponse, status_code=201)
def create_fee_rule(
    body: FeeRuleCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.finance)),
    db: Session = Depends(get_db),
) -> FeeRuleResponse:
    rule = FeeRule(
        store_id=body.store_id or None,
        name=body.name.strip(),
        fee_type=body.fee_type,
        calc_mode=body.calc_mode,
        rate_value=body.rate_value,
        min_per_unit=body.min_per_unit,
        max_per_unit=body.max_per_unit,
        currency=body.currency.upper(),
        effective_from=body.effective_from,
        effective_to=body.effective_to,
        is_active=True,
        note=body.note,
    )
    db.add(rule)
    db.flush()
    stmt = select(Order)
    if rule.store_id:
        stmt = stmt.where(Order.store_id == rule.store_id)
    for o in db.scalars(stmt).all():
        compute_order_profit(db, o)
    record_audit(
        db,
        actor=actor,
        action="fee_rule.create",
        resource_type="fee_rule",
        resource_id=rule.id,
        detail={"name": rule.name, "fee_type": rule.fee_type.value, "store_id": rule.store_id},
    )
    db.commit()
    db.refresh(rule)
    return _serialize(rule)


@router.patch("/{rule_id}", response_model=FeeRuleResponse)
def update_fee_rule(
    rule_id: str,
    body: FeeRuleUpdateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.finance)),
    db: Session = Depends(get_db),
) -> FeeRuleResponse:
    rule = db.get(FeeRule, rule_id)
    if not rule:
        raise AppError("费率规则不存在", status_code=404, code="FEE_RULE_NOT_FOUND")
    for field in ("name", "calc_mode", "rate_value", "min_per_unit", "max_per_unit", "effective_from", "effective_to", "is_active", "note"):
        val = getattr(body, field)
        if val is not None:
            setattr(rule, field, val.strip() if isinstance(val, str) else val)
    db.flush()
    stmt = select(Order)
    if rule.store_id:
        stmt = stmt.where(Order.store_id == rule.store_id)
    for o in db.scalars(stmt).all():
        compute_order_profit(db, o)
    record_audit(
        db,
        actor=actor,
        action="fee_rule.update",
        resource_type="fee_rule",
        resource_id=rule.id,
        detail={"name": rule.name, "is_active": rule.is_active},
    )
    db.commit()
    db.refresh(rule)
    return _serialize(rule)
