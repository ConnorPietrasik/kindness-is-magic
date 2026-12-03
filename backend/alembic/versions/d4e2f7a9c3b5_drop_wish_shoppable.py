"""drop wish.shoppable admin marker

Revision ID: d4e2f7a9c3b5
Revises: 4d8e2f6a1c09
Create Date: 2026-12-03 17:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "d4e2f7a9c3b5"
down_revision: Union[str, None] = "4d8e2f6a1c09"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("wish", "shoppable")


def downgrade() -> None:
    # Backfilled values (the old cash-only invariant) are not restored.
    op.add_column("wish", sa.Column("shoppable", sa.Boolean(), server_default=sa.text("false"), nullable=False))
