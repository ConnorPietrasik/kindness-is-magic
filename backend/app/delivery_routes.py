"""Delivery self-service routes.

All endpoints are guarded with ``require_delivery_capable``.
"""

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import Family, FamilyVerificationStatus, User
from app.permissions import require_delivery_capable
from app.response_builders import batch_load_gift_counts, batch_load_person_counts
from app.schemas import _CLEAR, DeliveryHandedOffUpdate

logger = logging.getLogger(__name__)

delivery_router = APIRouter(
    prefix="/api/delivery",
    tags=["delivery"],
)


def _family_summary(fam: Family, pos_map: dict[int, str], count_map: dict[int, int], gift_count_map: dict[int, int]) -> dict:
    return {
        "id": fam.id,
        "display_id": pos_map.get(fam.id, "0"),
        "family_name": fam.family_name,
        "address": fam.address,
        "phone_number": fam.phone_number,
        "contact_name": fam.contact_name,
        "delivery_method": fam.delivery_method,
        "delivery_date": fam.delivery_date,
        "delivery_time": fam.delivery_time,
        "handed_off_at": fam.handed_off_at,
        "person_count": count_map.get(fam.id, 0),
        "gift_count": gift_count_map.get(fam.id, 0),
    }


@delivery_router.get("/families")
def list_families(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_delivery_capable),
) -> list[dict]:
    """List families assigned to the current user.

    Returns summary info: display_id, family_name, address, phone_number,
    contact_name, delivery_method, delivery_date, delivery_time, handed_off_at,
    person_count, gift_count.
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

    result = [_family_summary(f, pos_map, count_map, gift_count_map) for f in families]

    logger.info("Delivery listed families (total=%d)", len(result))
    return result


@delivery_router.patch("/families/{family_id}")
def update_handed_off(
    family_id: int,
    body: DeliveryHandedOffUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_delivery_capable),
) -> dict:
    """Stamp, change, or clear ``handed_off_at`` on an assigned family.

    Omitted/``null`` stamps the current time; an explicit datetime (e.g. a
    backdated pickup) sets that value; ``""`` clears it. Only families
    assigned to the caller are reachable — others are 404.
    """
    fam = (
        db.query(Family)
        .filter(
            Family.id == family_id,
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
            Family.delivery_user_id == current_user.id,
        )
        .first()
    )
    if fam is None:
        raise HTTPException(status_code=404, detail="Family not found")

    previous = fam.handed_off_at
    if body.handed_off_at is _CLEAR:
        new_value = None
    elif body.handed_off_at is None:
        new_value = datetime.now(timezone.utc)
    else:
        new_value = body.handed_off_at
    fam.handed_off_at = new_value
    db.commit()
    db.refresh(fam)

    if previous != new_value:
        logger.info(
            "Family handed off changed",
            extra={
                "event": "family_handed_off_changed",
                "family_id": family_id,
                "from_handed_off_at": previous.isoformat() if previous is not None else None,
                "to_handed_off_at": new_value.isoformat() if new_value is not None else None,
            },
        )

    pos_map = compute_display_ids(db, "family", [fam], scope=None)
    return _family_summary(fam, pos_map, batch_load_person_counts(db, [fam.id]), batch_load_gift_counts(db, [fam.id]))
