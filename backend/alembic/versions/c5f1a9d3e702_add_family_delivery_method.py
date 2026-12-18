"""add family.delivery_method

How a family's gifts reach them, as free text ("Pick-up" and "Delivery" are
the common values the UI suggests). Nullable — NULL means not set.

Revision ID: c5f1a9d3e702
Revises: b2e5d8a1c947
Create Date: 2026-12-18 09:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "c5f1a9d3e702"
down_revision: Union[str, None] = "b2e5d8a1c947"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("family", sa.Column("delivery_method", sa.String(length=60), nullable=True))


def downgrade() -> None:
    op.drop_column("family", "delivery_method")
