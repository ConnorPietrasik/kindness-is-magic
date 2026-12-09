"""add sent_emails.include_unsubscribe_link

Revision ID: c8f0a2d6e4b1
Revises: b7e9f0a1c2d3
Create Date: 2026-12-09 10:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "c8f0a2d6e4b1"
down_revision: Union[str, None] = "b7e9f0a1c2d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Existing rows predate the flag and get the default; the footer-less
    # template sends logged before this change (password resets, internal
    # notices) are backfilled as true — a cosmetic inaccuracy for those
    # historical previews only.
    op.add_column(
        "sent_emails",
        sa.Column("include_unsubscribe_link", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )


def downgrade() -> None:
    op.drop_column("sent_emails", "include_unsubscribe_link")
