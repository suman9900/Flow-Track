"""admin invite and password reset codes

Revision ID: f2b6d9a03c71
Revises: e5a9c7b1d204
Create Date: 2026-12-13 21:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "f2b6d9a03c71"
down_revision: Union[str, None] = "e5a9c7b1d204"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "auth_codes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("purpose", sa.String(length=20), nullable=False),
        sa.Column("code_hash", sa.String(length=128), nullable=False),
        sa.Column("target_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("used_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["target_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["used_by_user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_auth_codes_purpose", "auth_codes", ["purpose"], unique=False)
    op.create_index("ix_auth_codes_code_hash", "auth_codes", ["code_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_auth_codes_code_hash", table_name="auth_codes")
    op.drop_index("ix_auth_codes_purpose", table_name="auth_codes")
    op.drop_table("auth_codes")
