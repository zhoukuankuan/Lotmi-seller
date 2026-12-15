"""add_is_returned_after_delivery_to_snapshots

Revision ID: 8857a36ef6d8
Revises: 7c3e9a2b4d11
Create Date: 2026-12-14 16:28:35.810520
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '8857a36ef6d8'
down_revision: str | None = '7c3e9a2b4d11'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "order_profit_snapshots",
        sa.Column(
            "is_returned_after_delivery",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.create_index(
        op.f("ix_order_profit_snapshots_is_returned_after_delivery"),
        "order_profit_snapshots",
        ["is_returned_after_delivery"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_order_profit_snapshots_is_returned_after_delivery"),
        table_name="order_profit_snapshots",
    )
    op.drop_column("order_profit_snapshots", "is_returned_after_delivery")
