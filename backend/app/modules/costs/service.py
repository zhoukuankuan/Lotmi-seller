from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import SkuCostVersion


def find_effective_cost(
    db: Session,
    store_id: str,
    sku: str,
    target_date: date | None,
) -> tuple[Decimal | None, SkuCostVersion | None]:
    """Return latest active unit_cost_cny with effective_from <= target_date. Never fakes 0."""
    if target_date is None:
        return None, None
    row = db.scalar(
        select(SkuCostVersion)
        .where(
            SkuCostVersion.store_id == store_id,
            SkuCostVersion.sku == sku,
            SkuCostVersion.is_active.is_(True),
            SkuCostVersion.effective_from <= target_date,
        )
        .order_by(SkuCostVersion.effective_from.desc(), SkuCostVersion.created_at.desc())
        .limit(1)
    )
    if not row:
        return None, None
    return Decimal(row.unit_cost_cny), row
