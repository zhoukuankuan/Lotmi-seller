"""add_pricing_gls_cny_and_vat

Revision ID: a8d3c19e4b21
Revises: 528f70328cfe
Create Date: 2026-12-16 17:08:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a8d3c19e4b21"
down_revision: str | None = "528f70328cfe"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("pricing_logistics_tariffs", schema=None) as batch_op:
        batch_op.add_column(sa.Column("min_goods_value_cny", sa.Numeric(precision=18, scale=4), nullable=True))
        batch_op.add_column(sa.Column("max_goods_value_cny", sa.Numeric(precision=18, scale=4), nullable=True))

    with op.batch_alter_table("pricing_scenarios", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("include_import_vat", sa.Boolean(), server_default=sa.text("1"), nullable=False)
        )
        batch_op.add_column(
            sa.Column("import_vat_pct", sa.Numeric(precision=18, scale=4), server_default=sa.text("22"), nullable=False)
        )


def downgrade() -> None:
    with op.batch_alter_table("pricing_scenarios", schema=None) as batch_op:
        batch_op.drop_column("import_vat_pct")
        batch_op.drop_column("include_import_vat")

    with op.batch_alter_table("pricing_logistics_tariffs", schema=None) as batch_op:
        batch_op.drop_column("max_goods_value_cny")
        batch_op.drop_column("min_goods_value_cny")
