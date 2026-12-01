"""Family self-service routes: own info, people collection.

All endpoints are guarded with ``require_family``.

Donor anonymity: responses use ``FamilySelfServiceDetail`` (no claim fields)
and always pass ``include_claim=False`` — families never see sponsor data.
"""

import logging
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import Family, Person, User, WishLockLevel
from app.permissions import check_wish_edit_lock, require_family
from app.response_builders import (
    attach_family_wish,
    batch_load_person_wishes,
    build_family_detail,
    build_person_detail,
    build_person_list_item,
    check_family_person_cap,
    create_person_with_wishes,
    get_active_or_404,
    partial_update,
)
from app.schemas import (
    FamilySelfServiceDetail,
    FamilyUpdate,
    PersonCreateInFamily,
    PersonDetail,
    PersonListResponse,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/family", tags=["family"])


# ---------------------------------------------------------------------------
# Family — Self
# ---------------------------------------------------------------------------


@router.get("/me")
def get_self(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilySelfServiceDetail:
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    return FamilySelfServiceDetail(**build_family_detail(fam, db, include_delivery=False, include_claim=False))


@router.patch("/me")
def update_self(
    body: FamilyUpdate,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilySelfServiceDetail:
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    check_wish_edit_lock(user, fam)

    partial_update(fam, body, exclude={"family_wish"})

    # The family wish lives on its wish row (same lock gate as the rest)
    if body.family_wish is not None:
        attach_family_wish(db, fam, body.family_wish)

    db.commit()
    db.refresh(fam)
    logger.info("Family user updated own profile (family id=%s)", fam.id)
    return FamilySelfServiceDetail(**build_family_detail(fam, db, include_delivery=False, include_claim=False))


# ---------------------------------------------------------------------------
# Family — Review workflow
# ---------------------------------------------------------------------------


@router.post("/me/request-review")
def request_review(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilySelfServiceDetail:
    """Family requests referrer review of their wishes."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")

    if fam.wish_lock_level != WishLockLevel.family:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your wish list has been reviewed and is now locked. Contact your referrer if you need changes.",
        )
    if fam.wish_review_requested_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A review request is already pending.",
        )

    fam.wish_review_requested_at = datetime.now(timezone.utc)
    fam.wish_rejection_reason = None

    db.commit()
    db.refresh(fam)
    logger.info("Family user requested review (family id=%s)", fam.id)
    return FamilySelfServiceDetail(**build_family_detail(fam, db, include_delivery=False, include_claim=False))


@router.post("/me/cancel-review")
def cancel_review(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilySelfServiceDetail:
    """Family cancels a pending review request."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")

    if fam.wish_lock_level != WishLockLevel.family:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your wish list is now locked. Contact your referrer if you need changes.",
        )
    if fam.wish_review_requested_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending review request to cancel.",
        )

    fam.wish_review_requested_at = None

    db.commit()
    db.refresh(fam)
    logger.info("Family user cancelled review request (family id=%s)", fam.id)
    return FamilySelfServiceDetail(**build_family_detail(fam, db, include_delivery=False, include_claim=False))


# ---------------------------------------------------------------------------
# Family — People
# ---------------------------------------------------------------------------


@router.get("/people")
def list_people(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> PersonListResponse:
    people = db.query(Person).filter(Person.family_id == user.family_id, Person.deleted_at.is_(None)).order_by(Person.id).all()
    pos_map = compute_display_ids(db, "person", people, scope=user.family_id)
    wish_map = batch_load_person_wishes(db, [p.id for p in people])
    return PersonListResponse(
        people=[
            PersonDetail(**build_person_list_item(p, display_id=pos_map[p.id], wishes=wish_map.get(p.id, []), include_tracking=False))
            for p in people
        ]
    )


@router.post("/people", status_code=201)
def create_person(
    body: PersonCreateInFamily,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> PersonDetail:
    family_id = user.family_id
    fam = get_active_or_404(db, Family, family_id, "Family record not found")
    check_wish_edit_lock(user, fam)
    check_family_person_cap(db, family_id)

    per = create_person_with_wishes(
        db,
        family_id=family_id,
        given_name=body.given_name,
        age=body.age,
        wishes=body.wishes,
        role=body.role,
        note=body.note,
    )
    db.commit()
    db.refresh(per)
    logger.info(
        "Family user %s created person '%s' (id=%s) in family %s",
        user.id,
        per.given_name,
        per.id,
        family_id,
    )
    # Families never see purchase- or print-tracking fields on their wishes
    return PersonDetail(**build_person_detail(per, db, include_tracking=False))
