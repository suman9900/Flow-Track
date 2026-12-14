"""per-generation observed credits

Revision ID: a7c3e91f2b10
Revises: 5548d4a8c4a0
Create Date: 2026-12-12 22:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "a7c3e91f2b10"
down_revision: Union[str, None] = "5548d4a8c4a0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("generation_events", schema=None) as batch_op:
        batch_op.add_column(sa.Column("observed_credits", sa.Numeric(precision=12, scale=4), nullable=True))
        batch_op.add_column(sa.Column("observed_credits_method", sa.String(length=30), nullable=True))
        batch_op.add_column(sa.Column("balance_before", sa.Numeric(precision=12, scale=4), nullable=True))
        batch_op.add_column(sa.Column("balance_after", sa.Numeric(precision=12, scale=4), nullable=True))
        batch_op.add_column(sa.Column("observed_snapshot_id", sa.Uuid(), nullable=True))
        batch_op.create_foreign_key(
            "fk_generation_events_observed_snapshot_id",
            "balance_snapshots",
            ["observed_snapshot_id"],
            ["id"],
        )


def downgrade() -> None:
    with op.batch_alter_table("generation_events", schema=None) as batch_op:
        batch_op.drop_constraint("fk_generation_events_observed_snapshot_id", type_="foreignkey")
        batch_op.drop_column("observed_snapshot_id")
        batch_op.drop_column("balance_after")
        batch_op.drop_column("balance_before")
        batch_op.drop_column("observed_credits_method")
        batch_op.drop_column("observed_credits")
