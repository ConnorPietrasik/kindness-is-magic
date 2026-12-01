"""add wish.shoppable admin marker

Revision ID: a3f8c2d5b7e1
Revises: 9f3c2b7e8a1d
Create Date: 2026-12-01 21:45:22.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "a3f8c2d5b7e1"
down_revision: Union[str, None] = "9f3c2b7e8a1d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("wish", sa.Column("shoppable", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    # Backfill the cash-only invariant: every active wish of a cash-only family
    # (direct family wishes and person wishes through the person's family) is
    # already cleared to shop. Soft-deleted wishes are left alone.
    op.execute(
        """
        UPDATE wish SET shoppable = true
        WHERE deleted_at IS NULL
          AND (
            family_id IN (SELECT id FROM family WHERE cash_only)
            OR person_id IN (SELECT id FROM person WHERE family_id IN (SELECT id FROM family WHERE cash_only))
          )
        """
    )


def downgrade() -> None:
    op.drop_column("wish", "shoppable")
