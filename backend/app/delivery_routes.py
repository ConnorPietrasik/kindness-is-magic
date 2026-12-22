"""Delivery self-service routes.

All endpoints are guarded with ``require_delivery_capable``.
"""

import logging

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import Family, FamilyVerificationStatus, User
from app.permissions import require_delivery_capable
from app.response_builders import batch_load_gift_counts, batch_load_person_counts

logger = logging.getLogger(__name__)

delivery_router = APIRouter(
    prefix="/api/delivery",
    tags=["delivery"],
)


@delivery_router.get("/families")
def list_families(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_delivery_capable),
) -> list[dict]:
    """List families assigned to the current user.

    Returns summary info: display_id, family_name, address, phone_number,
    contact_name, delivery_method, delivery_date, delivery_time, person_count,
    gift_count.
    Only verified, non-deleted
    families are included, grouped by referrer (families with no referrer
    first), then family id — the order the delivery slips print in.
    """
    families = (
        db.query(Family)
        .filter(
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
            Family.delivery_user_id == current_user.id,
        )
        .order_by(func.coalesce(Family.referrer_id, 0), Family.id)
        .all()
    )

    # Batch person and gift counts (scoped to the assigned families)
    count_map = batch_load_person_counts(db, [f.id for f in families])
    gift_count_map = batch_load_gift_counts(db, [f.id for f in families])

    # Compute display IDs (flat view)
    pos_map = compute_display_ids(db, "family", families, scope=None)

    result = []
    for f in families:
        result.append(
            {
                "id": f.id,
                "display_id": pos_map.get(f.id, "0"),
                "family_name": f.family_name,
                "address": f.address,
                "phone_number": f.phone_number,
                "contact_name": f.contact_name,
                "delivery_method": f.delivery_method,
                "delivery_date": f.delivery_date,
                "delivery_time": f.delivery_time,
                "person_count": count_map.get(f.id, 0),
                "gift_count": gift_count_map.get(f.id, 0),
            }
        )

    logger.info("Delivery listed families (total=%d)", len(result))
    return result
