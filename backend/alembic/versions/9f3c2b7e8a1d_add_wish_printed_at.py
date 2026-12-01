"""add wish printed_at

Revision ID: 9f3c2b7e8a1d
Revises: e5c1f8a2b3d4
Create Date: 2026-11-30 13:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "9f3c2b7e8a1d"
down_revision: Union[str, None] = "e5c1f8a2b3d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("wish", sa.Column("printed_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("wish", "printed_at")
