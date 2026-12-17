"""add email_images (the admin picture library)

Admin-composed emails (the freeform send, replies to received email, and
campaigns) can carry a picture by referencing a library row from their
message. The bytes live in Postgres so backups and multi-worker deploys cover
them without a new volume.

Revision ID: b2e5d8a1c947
Revises: a7c2e9f4b108
Create Date: 2026-12-17 10:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "b2e5d8a1c947"
down_revision: Union[str, None] = "a7c2e9f4b108"
branch_labels: Union[str, Sequence[str, None]] = None
depends_on: Union[str, Sequence[str, None]] = None


def upgrade() -> None:
    op.create_table(
        "email_images",
        sa.Column("id", sa.Integer(), nullable=False),
        # Unguessable public key — the serving endpoint is unauthenticated and
        # the URL must not be enumerable.
        sa.Column("url_token", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("content_type", sa.String(length=50), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("uq_email_images_url_token", "email_images", ["url_token"], unique=True)
    op.create_index(op.f("ix_email_images_id"), "email_images", ["id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_email_images_id"), table_name="email_images")
    op.drop_index("uq_email_images_url_token", table_name="email_images")
    op.drop_table("email_images")
