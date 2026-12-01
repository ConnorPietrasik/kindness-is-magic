"""Shared individual-person endpoints used by both referrers and family users.

Ownership is enforced via ``require_person_owner()`` which checks:
- Admin: always allowed
- Referrer: person.family.referrer_id == user.referrer_id
- Family: person.family_id == user.family_id
"""

import logging
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Family, Person, UserRole
from app.permissions import PersonOwner, check_wish_edit_lock, require_person_owner
from app.response_builders import (
    build_person_detail,
    get_active_or_404,
    partial_update,
    soft_delete_person_wishes,
    sync_person_wishes,
)
from app.schemas import (
    PersonDetail,
    PersonUpdate,
    validate_wishes_for_age,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/people", tags=["people"])


# ---------------------------------------------------------------------------
# Shared Person endpoints (multi-role ownership)
# ---------------------------------------------------------------------------


@router.get("/{per_id}")
def get_person(
    per_id: int,
    owner: PersonOwner = Depends(require_person_owner),
    db: Session = Depends(get_db),
) -> PersonDetail:
    # Reuse the Person already loaded by require_person_owner (with Family joined).
    # For admins, person is None so we load it fresh.
    per = owner.person
    if per is None:
        per = get_active_or_404(db, Person, per_id, "Person not found")
    # Admins see everything; referrer and family responses carry
    # content-only wishes (purchase- and print-tracking is admin-only).
    include_tracking = owner.user.role == UserRole.admin
    return PersonDetail(**build_person_detail(per, db, include_tracking=include_tracking))


@router.patch("/{per_id}")
def update_person(
    per_id: int,
    body: PersonUpdate,
    owner: PersonOwner = Depends(require_person_owner),
    db: Session = Depends(get_db),
) -> PersonDetail:
    per = owner.person
    if per is None:
        per = get_active_or_404(db, Person, per_id, "Person not found")

    # Resolve family for lock check
    family = per.family if per.family else db.get(Family, per.family_id)
    if family is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Family not found")
    check_wish_edit_lock(owner.user, family)

    # Validate wishes against age if both are provided
    if body.wishes is not None:
        effective_age = body.age if body.age is not None else per.age
        validate_wishes_for_age(body.wishes, effective_age)

    # Apply person field updates (exclude 'wishes' — handled separately below)
    partial_update(per, body, exclude={"wishes"})

    # Handle wishes update if provided
    if body.wishes is not None:
        sync_person_wishes(db, per.id, body.wishes)
        db.flush()

    db.commit()
    db.refresh(per)
    logger.info("Person updated (id=%s)", per_id)
    # Admins see everything; referrer and family responses carry
    # content-only wishes (purchase- and print-tracking is admin-only).
    include_tracking = owner.user.role == UserRole.admin
    return PersonDetail(**build_person_detail(per, db, include_tracking=include_tracking))


@router.delete("/{per_id}", status_code=204)
def delete_person(
    per_id: int,
    owner: PersonOwner = Depends(require_person_owner),
    db: Session = Depends(get_db),
) -> Response:
    per = owner.person
    if per is None:
        per = get_active_or_404(db, Person, per_id, "Person not found")

    # Resolve family for lock check
    family = per.family if per.family else db.get(Family, per.family_id)
    if family is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Family not found")
    check_wish_edit_lock(owner.user, family)

    now = datetime.now(timezone.utc)
    per.deleted_at = now
    soft_delete_person_wishes(db, per_id, now)
    db.commit()
    logger.info("Person soft-deleted (id=%s)", per_id)
    return Response(status_code=204)
