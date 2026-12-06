"""wish.purchased_at / received_at become pure dates

Revision ID: e9b2c4d7a108
Revises: d4e2f7a9c3b5
Create Date: 2026-12-06 00:56:47.000000

Existing timestamps are narrowed to the app's Pacific calendar day
(fixed UTC-8, config.PACIFIC_UTC_OFFSET_HOURS) — the same convention the
date-range filters use. Time-of-day information is not preserved.

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e9b2c4d7a108"
down_revision: Union[str, None] = "d4e2f7a9c3b5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# timestamptz -> DATE at the Pacific calendar day (fixed UTC-8).
_TO_PACIFIC_DAY = "(%s AT TIME ZONE 'UTC' - interval '8 hours')::date"
# DATE -> timestamptz as midnight Pacific (time-of-day is lost).
_FROM_PACIFIC_DAY = "(%s::timestamp + interval '8 hours') AT TIME ZONE 'UTC'"


def upgrade() -> None:
    for column in ("purchased_at", "received_at"):
        op.alter_column(
            "wish",
            column,
            type_=sa.Date(),
            existing_type=sa.DateTime(timezone=True),
            postgresql_using=_TO_PACIFIC_DAY % column,
        )


def downgrade() -> None:
    for column in ("purchased_at", "received_at"):
        op.alter_column(
            "wish",
            column,
            type_=sa.DateTime(timezone=True),
            existing_type=sa.Date(),
            postgresql_using=_FROM_PACIFIC_DAY % column,
        )
