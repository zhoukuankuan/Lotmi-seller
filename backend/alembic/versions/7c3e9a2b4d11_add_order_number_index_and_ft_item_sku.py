"""add_order_number_index_and_ft_item_sku

Revision ID: 7c3e9a2b4d11
Revises: 0af370417a18
Create Date: 2026-12-14 15:05:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "7c3e9a2b4d11"
down_revision: Union[str, None] = "0af370417a18"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index("ix_orders_store_order_number", "orders", ["store_id", "order_number"], unique=False)
    op.add_column("finance_transactions", sa.Column("item_sku", sa.String(length=120), nullable=True))
    op.add_column("finance_transactions", sa.Column("item_quantity", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("finance_transactions", "item_quantity")
    op.drop_column("finance_transactions", "item_sku")
    op.drop_index("ix_orders_store_order_number", table_name="orders")
