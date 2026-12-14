"""add claim_cancellation_notice email kind

Revision ID: a7c2e9f4b108
Revises: f3d9a1c7b402
Create Date: 2026-12-14 09:15:00.000000

"""

from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "a7c2e9f4b108"
down_revision: Union[str, None] = "f3d9a1c7b402"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ALTER TYPE ... ADD VALUE cannot run inside a transaction block, and
    # Alembic wraps Postgres migrations in one — run it in an autocommit
    # block.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE email_kind ADD VALUE 'claim_cancellation_notice'")


def downgrade() -> None:
    # Postgres cannot remove enum values — no-op.
    pass
