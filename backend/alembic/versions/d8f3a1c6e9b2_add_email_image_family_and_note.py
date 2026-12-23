"""add email_images family_id + note (family thank-you uploads)

Family thank-you photos are email-image rows with ``family_id`` set and an
optional ``note`` (the family's own words for their sponsor, which ride into
the admin's thank-you draft). The serving route, marker resolution, and the
admin library all key off this table, so family uploads ride it unchanged.

Revision ID: d8f3a1c6e9b2
Revises: c3d4e5f6a7b8
Create Date: 2026-12-23 10:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "d8f3a1c6e9b2"
down_revision: Union[str, None] = "c3d4e5f6a7b8"
branch_labels: Union[str, Sequence[str, None]] = None
depends_on: Union[str, Sequence[str, None]] = None


def upgrade() -> None:
    op.add_column("email_images", sa.Column("family_id", sa.Integer(), nullable=True))
    op.add_column("email_images", sa.Column("note", sa.String(length=500), nullable=True))
    op.create_foreign_key("fk_email_images_family_id", "email_images", "family", ["family_id"], ["id"], ondelete="SET NULL")
    op.create_index(op.f("ix_email_images_family_id"), "email_images", ["family_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_email_images_family_id"), table_name="email_images")
    op.drop_constraint("fk_email_images_family_id", "email_images", type_="foreignkey")
    op.drop_column("email_images", "note")
    op.drop_column("email_images", "family_id")
