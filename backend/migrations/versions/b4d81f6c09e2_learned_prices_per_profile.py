"""learned prices per generation settings profile

Revision ID: b4d81f6c09e2
Revises: a7c3e91f2b10
Create Date: 2026-12-12 22:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b4d81f6c09e2"
down_revision: Union[str, None] = "a7c3e91f2b10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("generation_events", schema=None) as batch_op:
        batch_op.add_column(sa.Column("price_profile_key", sa.String(length=160), nullable=True))
        batch_op.create_index("ix_generation_events_price_profile_key", ["price_profile_key"], unique=False)

    op.create_table(
        "learned_prices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("profile_key", sa.String(length=160), nullable=False),
        sa.Column("display_label", sa.String(length=160), nullable=False),
        sa.Column("settings_json", sa.JSON(), nullable=True),
        sa.Column("credits_per_output", sa.Numeric(precision=12, scale=4), nullable=False),
        sa.Column("sample_count", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("last_observed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_event_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["last_event_id"], ["generation_events.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_learned_prices_profile_key", "learned_prices", ["profile_key"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_learned_prices_profile_key", table_name="learned_prices")
    op.drop_table("learned_prices")
    with op.batch_alter_table("generation_events", schema=None) as batch_op:
        batch_op.drop_index("ix_generation_events_price_profile_key")
        batch_op.drop_column("price_profile_key")
