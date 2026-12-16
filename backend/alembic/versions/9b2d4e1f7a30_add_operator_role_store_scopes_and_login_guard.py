"""add operator role store scopes and login guard

Revision ID: 9b2d4e1f7a30
Revises: 3df8cacb09a4
Create Date: 2026-12-16 12:20:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "9b2d4e1f7a30"
down_revision: str | None = "3df8cacb09a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'operator'")

    op.add_column(
        "users",
        sa.Column("scope_all_stores", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column("users", sa.Column("default_store_id", sa.String(length=36), nullable=True))
    op.add_column(
        "users",
        sa.Column("failed_login_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("users", sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True))

    if bind.dialect.name == "postgresql":
        op.create_foreign_key(
            "fk_users_default_store_id",
            "users",
            "stores",
            ["default_store_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "user_store_scopes",
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("store_id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "store_id"),
    )
    with op.batch_alter_table("user_store_scopes", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_user_store_scopes_store_id"), ["store_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("user_store_scopes", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_user_store_scopes_store_id"))
    op.drop_table("user_store_scopes")

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.drop_constraint("fk_users_default_store_id", "users", type_="foreignkey")

    op.drop_column("users", "last_login_at")
    op.drop_column("users", "locked_until")
    op.drop_column("users", "failed_login_count")
    op.drop_column("users", "default_store_id")
    op.drop_column("users", "scope_all_stores")
