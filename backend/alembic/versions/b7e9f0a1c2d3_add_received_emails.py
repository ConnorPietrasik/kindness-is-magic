"""add received_emails and email_inbox_state (inbound email mirror)

Revision ID: b7e9f0a1c2d3
Revises: e9b2c4d7a108
Create Date: 2026-12-08 22:30:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "b7e9f0a1c2d3"
down_revision: Union[str, None] = "e9b2c4d7a108"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "email_inbox_state",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("last_uid", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "received_emails",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("imap_uid", sa.BigInteger(), nullable=False),
        sa.Column("message_id", sa.String(length=998), nullable=False),
        sa.Column("from_email", sa.String(length=320), nullable=False),
        sa.Column("from_name", sa.String(length=200), nullable=True),
        sa.Column("to_email", sa.String(length=120), nullable=False),
        sa.Column("subject", sa.String(length=998), nullable=True),
        sa.Column("text_body", sa.Text(), nullable=True),
        sa.Column("html_body", sa.Text(), nullable=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("replied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("replied_sent_email_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["replied_sent_email_id"], ["sent_emails.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_received_emails_id"), "received_emails", ["id"], unique=False)
    # Names match the model's __table_args__ so create_all-built schemas
    # (tests) report the same index names as migrated ones.
    op.create_index("uq_received_emails_message_id", "received_emails", ["message_id"], unique=True)
    op.create_index("ix_received_emails_received_at", "received_emails", ["received_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_received_emails_received_at", table_name="received_emails")
    op.drop_index("uq_received_emails_message_id", table_name="received_emails")
    op.drop_index(op.f("ix_received_emails_id"), table_name="received_emails")
    op.drop_table("received_emails")
    op.drop_table("email_inbox_state")
