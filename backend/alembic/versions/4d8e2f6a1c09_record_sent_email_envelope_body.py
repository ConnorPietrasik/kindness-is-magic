"""record sent email envelope and body

Adds the subject, rendered body, and CC/BCC envelope to the sent-email log
so the admin history view can show what went out (all nullable — only
custom-message rows are populated: the other kinds hold fixed template
bodies, and rows logged before recording began stay NULL).

Revision ID: 4d8e2f6a1c09
Revises: a3f8c2d5b7e1
Create Date: 2026-12-03 02:49:02.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "4d8e2f6a1c09"
down_revision: Union[str, None] = "a3f8c2d5b7e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("sent_emails", sa.Column("subject", sa.String(length=200), nullable=True))
    op.add_column("sent_emails", sa.Column("body_html", sa.Text(), nullable=True))
    op.add_column("sent_emails", sa.Column("cc_emails", sa.JSON(), nullable=True))
    op.add_column("sent_emails", sa.Column("bcc_emails", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("sent_emails", "bcc_emails")
    op.drop_column("sent_emails", "cc_emails")
    op.drop_column("sent_emails", "body_html")
    op.drop_column("sent_emails", "subject")
