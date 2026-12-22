"""add family delivery schedule

Admin-set delivery date (plain date) and delivery time (morning / afternoon /
evening). Both nullable — NULL means not set.

Revision ID: a1b2c3d4e5f6
Revises: 8f587ed61d44
Create Date: 2026-12-22 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, None] = "8f587ed61d44"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # op.add_column does not emit CREATE TYPE for a new enum — create the
    # type explicitly first (as 8f587ed61d44 does).
    op.execute("CREATE TYPE delivery_time AS ENUM ('morning', 'afternoon', 'evening')")
    op.add_column("family", sa.Column("delivery_date", sa.Date(), nullable=True))
    op.add_column(
        "family",
        sa.Column(
            "delivery_time",
            sa.Enum("morning", "afternoon", "evening", name="delivery_time"),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("family", "delivery_time")
    op.drop_column("family", "delivery_date")
    op.execute("DROP TYPE delivery_time")
