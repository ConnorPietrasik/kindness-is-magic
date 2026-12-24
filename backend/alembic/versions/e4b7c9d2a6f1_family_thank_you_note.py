"""move the family thank-you note from email_images to the family row

The thank-you note is one value per family (editable anytime, included
with any thank-you photos), not a per-photo field. Each family's most
recent non-null photo note becomes its family note; ``email_images.note``
is then dropped. Consent flags stay on the image row (see a9c4e7f2b3d1).

Revision ID: e4b7c9d2a6f1
Revises: a9c4e7f2b3d1
Create Date: 2026-12-23 12:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = "e4b7c9d2a6f1"
down_revision: Union[str, None] = "a9c4e7f2b3d1"
branch_labels: Union[str, Sequence[str, None]] = None
depends_on: Union[str, Sequence[str, None]] = None


def upgrade() -> None:
    op.add_column("family", sa.Column("thank_you_note", sa.String(length=1500), nullable=True))
    # Most recent non-null photo note per family wins.
    op.execute(
        """
        UPDATE family f SET thank_you_note = (
            SELECT e.note FROM email_images e
            WHERE e.family_id = f.id AND e.note IS NOT NULL
            ORDER BY e.created_at DESC, e.id DESC LIMIT 1
        )
        WHERE EXISTS (
            SELECT 1 FROM email_images e WHERE e.family_id = f.id AND e.note IS NOT NULL
        )
        """
    )
    op.drop_column("email_images", "note")


def downgrade() -> None:
    # 1500, not the original 500, so a family note over 500 chars survives.
    # The family note is restored onto each of the family's photos; per-photo
    # notes beyond the most recent one are not recoverable.
    op.add_column("email_images", sa.Column("note", sa.String(length=1500), nullable=True))
    op.execute(
        """
        UPDATE email_images e SET note = f.thank_you_note
        FROM family f WHERE f.id = e.family_id AND f.thank_you_note IS NOT NULL
        """
    )
    op.drop_column("family", "thank_you_note")
