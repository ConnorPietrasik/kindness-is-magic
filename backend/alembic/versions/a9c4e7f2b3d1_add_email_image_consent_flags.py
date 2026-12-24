"""add email_images donor_consent + public_consent (family thank-you uploads)

Family thank-you uploads carry two consent scopes given at upload time:
``donor_consent`` (required — the photo may be forwarded privately to the
family's sponsor/donor) and ``public_consent`` (optional — the photo may
also be used publicly: website, social media, fundraising materials).
Admin library uploads default to both false; the family upload route
refuses an upload without donor consent.

Revision ID: a9c4e7f2b3d1
Revises: d8f3a1c6e9b2
Create Date: 2026-12-23 11:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "a9c4e7f2b3d1"
down_revision: Union[str, None] = "d8f3a1c6e9b2"
branch_labels: Union[str, Sequence[str, None]] = None
depends_on: Union[str, Sequence[str, None]] = None


def upgrade() -> None:
    op.add_column(
        "email_images",
        sa.Column("donor_consent", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "email_images",
        sa.Column("public_consent", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("email_images", "public_consent")
    op.drop_column("email_images", "donor_consent")
