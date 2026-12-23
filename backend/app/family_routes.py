"""Family self-service routes: own info, people collection, thank-you photos.

All endpoints are guarded with ``require_family``.

Donor anonymity: responses use ``FamilySelfServiceDetail`` (no claim fields)
and always pass ``include_claim=False`` — families never see sponsor data.
The thank-you photos ride that rule too: a family uploads them generically
("share with your sponsor") and only admins tie them to a donor.
"""

import logging
import secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.config import EMAIL_IMAGE_MAX_BYTES, MAX_FAMILY_THANK_YOU_PHOTOS
from app.database import get_db
from app.display_ids import compute_display_ids
from app.email_images import URL_TOKEN_BYTES, decode_upload, strip_image_metadata
from app.models import EMAIL_IMAGE_LABEL_MAX_LENGTH, EmailImage, Family, Person, User, WishLockLevel
from app.permissions import check_wish_edit_lock, require_family
from app.rate_limit import limiter
from app.response_builders import (
    attach_family_wish,
    batch_load_person_wishes,
    build_family_detail,
    build_family_thank_you_photo_item,
    build_family_thank_you_photo_list,
    build_person_detail,
    build_person_list_item,
    check_family_person_cap,
    create_person_with_wishes,
    get_active_or_404,
    partial_update,
)
from app.schemas import (
    FamilySelfServiceDetail,
    FamilyThankYouPhotoCreate,
    FamilyThankYouPhotoItem,
    FamilyThankYouPhotoListResponse,
    FamilyUpdate,
    PersonCreateInFamily,
    PersonDetail,
    PersonListResponse,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/family", tags=["family"])


# Family — Self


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


# Family — Review workflow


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


# Family — Thank-you photos


@router.get("/thank-you-photos")
def list_thank_you_photos(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouPhotoListResponse:
    """The family's thank-you uploads, newest first."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    return build_family_thank_you_photo_list(db, fam.id)


@router.post("/thank-you-photos", status_code=201)
@limiter.limit("10/minute")
def create_thank_you_photo(
    request: Request,
    body: FamilyThankYouPhotoCreate,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouPhotoItem:
    """Upload one thank-you photo; the optional note rides into the admin's
    thank-you draft. Metadata (EXIF GPS and friends) is stripped before the
    bytes are stored; the library label is the note when there is one, else a
    generic label (the admin library identifies the family by its own chip).
    """
    # Lock the family row across the cap check and insert so concurrent
    # uploads can't both pass the count and exceed the cap. Existence and
    # cap are judged before the bytes are decoded, so a missing family or a
    # full album answers 404/400 rather than an image-validation error.
    fam = db.query(Family).filter(Family.id == user.family_id, Family.deleted_at.is_(None)).with_for_update().first()
    if fam is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Family record not found")
    current = db.query(EmailImage).filter(EmailImage.family_id == fam.id).count()
    if current >= MAX_FAMILY_THANK_YOU_PHOTOS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can share up to {MAX_FAMILY_THANK_YOU_PHOTOS} thank-you photos",
        )
    data, content_type = decode_upload(body.data_base64)
    data = strip_image_metadata(data)
    # Re-encoding can grow the bytes (JPEG quality 90), so the cap applies
    # to what gets stored, not just what was sent.
    if len(data) > EMAIL_IMAGE_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"That image is too large — the limit is {EMAIL_IMAGE_MAX_BYTES // (1024 * 1024)} MB.",
        )
    label = (body.note or "Thank-you photo")[:EMAIL_IMAGE_LABEL_MAX_LENGTH]
    image = EmailImage(
        url_token=secrets.token_urlsafe(URL_TOKEN_BYTES),
        label=label,
        note=body.note,
        content_type=content_type,
        size_bytes=len(data),
        data=data,
        family_id=fam.id,
        created_by=user.id,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    logger.info("Family user %s uploaded thank-you photo (id=%s, family id=%s, %s bytes)", user.id, image.id, fam.id, image.size_bytes)
    return build_family_thank_you_photo_item(image)


@router.delete("/thank-you-photos/{photo_id}", status_code=204)
def delete_thank_you_photo(
    photo_id: int,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> Response:
    """Hard-delete one of the family's own photos (404 for anyone else's).

    Takedown, not amnesia: a mail client that already fetched the bytes keeps
    its own copy — same posture as the admin library delete.
    """
    photo = db.query(EmailImage).filter(EmailImage.id == photo_id, EmailImage.family_id == user.family_id).first()
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    db.delete(photo)
    db.commit()
    logger.info("Family user %s deleted thank-you photo (id=%s, family id=%s)", user.id, photo_id, user.family_id)
    return Response(status_code=204)


# Family — People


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
    return PersonDetail(**build_person_detail(per, db, flat_display_id=False, include_tracking=False))
