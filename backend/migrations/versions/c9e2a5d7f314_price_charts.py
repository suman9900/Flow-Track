"""price charts per model and resolution

Revision ID: c9e2a5d7f314
Revises: b4d81f6c09e2
Create Date: 2026-12-12 22:50:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c9e2a5d7f314"
down_revision: Union[str, None] = "b4d81f6c09e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "price_charts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("model_name", sa.String(length=100), nullable=False),
        sa.Column("media_type", sa.String(length=20), nullable=False),
        sa.Column("resolution", sa.String(length=20), nullable=False),
        sa.Column("tiers_json", sa.JSON(), nullable=False),
        sa.Column("min_seconds", sa.Numeric(precision=8, scale=2), nullable=False),
        sa.Column("max_seconds", sa.Numeric(precision=8, scale=2), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ux_price_charts_model_res_type",
        "price_charts",
        ["model_name", "resolution", "media_type"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("ux_price_charts_model_res_type", table_name="price_charts")
    op.drop_table("price_charts")
