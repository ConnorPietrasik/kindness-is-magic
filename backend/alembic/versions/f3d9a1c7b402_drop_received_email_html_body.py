"""drop received_emails.html_body

The mirror only ever stored and served the plain-text part — inbound HTML is
untrusted markup with no sanitizer in the stack, so the column had no reader.

Revision ID: f3d9a1c7b402
Revises: c8f0a2d6e4b1
Create Date: 2026-12-13 11:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "f3d9a1c7b402"
down_revision: Union[str, None] = "c8f0a2d6e4b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("received_emails", "html_body")


def downgrade() -> None:
    # The dropped HTML parts are not restored.
    op.add_column("received_emails", sa.Column("html_body", sa.Text(), nullable=True))
