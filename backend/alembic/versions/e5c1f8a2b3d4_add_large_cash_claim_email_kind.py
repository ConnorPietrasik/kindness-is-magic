"""add large_cash_claim_notice email kind

Revision ID: e5c1f8a2b3d4
Revises: c9d4e7f2a61b
Create Date: 2026-11-30 12:40:00.000000

"""

from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "e5c1f8a2b3d4"
down_revision: Union[str, None] = "c9d4e7f2a61b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ALTER TYPE ... ADD VALUE cannot run inside a transaction block, and
    # Alembic wraps Postgres migrations in one — run it in an autocommit
    # block.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE email_kind ADD VALUE 'large_cash_claim_notice'")


def downgrade() -> None:
    # Postgres cannot remove enum values — no-op.
    pass
