"""delivery_method to enum

How a family's gifts reach them, now constrained to pickup / delivery /
other (was free text). Existing values map: "Pick-up"/"Pickup" -> pickup,
"Delivery" -> delivery, any other non-null text -> other (the detail is
lost). NULL stays NULL.

Revision ID: 8f587ed61d44
Revises: c5f1a9d3e702
Create Date: 2026-12-20 09:00:00.000000

"""

from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "8f587ed61d44"
down_revision: Union[str, None] = "c5f1a9d3e702"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE TYPE delivery_method AS ENUM ('pickup', 'delivery', 'other')")
    op.execute(
        "ALTER TABLE family ALTER COLUMN delivery_method TYPE delivery_method USING "
        "(CASE "
        "WHEN delivery_method IS NULL THEN NULL "
        "WHEN lower(btrim(delivery_method)) IN ('pick-up', 'pickup') THEN 'pickup' "
        "WHEN lower(btrim(delivery_method)) = 'delivery' THEN 'delivery' "
        "ELSE 'other' END)::delivery_method"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE family ALTER COLUMN delivery_method TYPE VARCHAR(60) USING delivery_method::text")
    op.execute("DROP TYPE delivery_method")
