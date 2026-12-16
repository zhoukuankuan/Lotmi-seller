"""add_pricing

Revision ID: 528f70328cfe
Revises: 9b2d4e1f7a30
Create Date: 2026-12-16 14:57:46.915312
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "528f70328cfe"
down_revision: str | None = "9b2d4e1f7a30"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pricing_logistics_tariffs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("code", sa.String(length=80), nullable=False),
        sa.Column("provider_name", sa.String(length=64), nullable=False),
        sa.Column("transport_type", sa.String(length=32), nullable=False),
        sa.Column("tier_key", sa.String(length=32), nullable=False),
        sa.Column("tier_label", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("delivery_days", sa.String(length=40), nullable=False),
        sa.Column("base_fee_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("per_gram_fee_cny", sa.Numeric(precision=18, scale=8), nullable=False),
        sa.Column("min_weight_kg", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("max_weight_kg", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("min_goods_value_rub", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("max_goods_value_rub", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("max_side_sum_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("max_longest_side_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("max_volume_weight_kg", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("volume_divisor", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("volume_threshold_side_sum_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("weight_rounding_grams", sa.Integer(), nullable=True),
        sa.Column("is_default_provider", sa.Boolean(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("pricing_logistics_tariffs", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pricing_logistics_tariffs_code"), ["code"], unique=True)
        batch_op.create_index(batch_op.f("ix_pricing_logistics_tariffs_provider_name"), ["provider_name"], unique=False)
        batch_op.create_index(batch_op.f("ix_pricing_logistics_tariffs_tier_key"), ["tier_key"], unique=False)

    op.create_table(
        "pricing_scenarios",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("store_id", sa.String(length=36), nullable=True),
        sa.Column("sku", sa.String(length=120), nullable=True),
        sa.Column("product_name", sa.String(length=255), nullable=False),
        sa.Column("tariff_id", sa.String(length=36), nullable=True),
        sa.Column("input_mode", sa.String(length=16), nullable=False),
        sa.Column("price_currency", sa.String(length=8), nullable=False),
        sa.Column("selling_price_rub", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("selling_price_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("purchase_cost_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("sticker_fee_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("exchange_rate", sa.Numeric(precision=18, scale=8), nullable=False),
        sa.Column("actual_weight_kg", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("length_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("width_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("height_cm", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("commission_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("return_rate_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("acquiring_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("electronic_service_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("electronic_service_min_rub", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("electronic_service_max_rub", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("contract_conclusion_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("withdrawal_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("ad_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("promo_discount_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("target_net_margin_pct", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("computed_logistics_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("computed_net_profit_cny", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("computed_net_margin_pct", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("break_even_price_rub", sa.Numeric(precision=18, scale=4), nullable=True),
        sa.Column("risk_level", sa.String(length=16), nullable=False),
        sa.Column("result_snapshot_json", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"]),
        sa.ForeignKeyConstraint(["tariff_id"], ["pricing_logistics_tariffs.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("pricing_scenarios", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pricing_scenarios_sku"), ["sku"], unique=False)
        batch_op.create_index(batch_op.f("ix_pricing_scenarios_store_id"), ["store_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("pricing_scenarios", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pricing_scenarios_store_id"))
        batch_op.drop_index(batch_op.f("ix_pricing_scenarios_sku"))
    op.drop_table("pricing_scenarios")

    with op.batch_alter_table("pricing_logistics_tariffs", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pricing_logistics_tariffs_tier_key"))
        batch_op.drop_index(batch_op.f("ix_pricing_logistics_tariffs_provider_name"))
        batch_op.drop_index(batch_op.f("ix_pricing_logistics_tariffs_code"))
    op.drop_table("pricing_logistics_tariffs")
