"""add family thank-you forwarding timestamps

``thank_you_forwarded_at`` records when the family's thank-you was
forwarded to its sponsor; ``thank_you_note_updated_at`` records when the
note last changed, so material uploaded after a forward re-surfaces the
family. Both nullable — NULL means never forwarded / never edited.

Revision ID: f7a3d9c1b502
Revises: e4b7c9d2a6f1
Create Date: 2026-12-26 12:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "f7a3d9c1b502"
down_revision: Union[str, None] = "e4b7c9d2a6f1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("family", sa.Column("thank_you_forwarded_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("family", sa.Column("thank_you_note_updated_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("family", "thank_you_note_updated_at")
    op.drop_column("family", "thank_you_forwarded_at")
