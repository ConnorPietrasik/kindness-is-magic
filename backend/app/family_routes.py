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
from app.models import EmailImage, Family, FamilyClaim, Person, User, WishLockLevel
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
    FamilyThankYouNoteResponse,
    FamilyThankYouNoteUpdate,
    FamilyThankYouPhotoCreate,
    FamilyThankYouPhotoItem,
    FamilyThankYouPhotoUpdate,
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
    return FamilySelfServiceDetail(
        **build_family_detail(fam, db, include_delivery=False, include_claim=False, include_sponsorship_fulfilled=True)
    )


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
    return FamilySelfServiceDetail(
        **build_family_detail(fam, db, include_delivery=False, include_claim=False, include_sponsorship_fulfilled=True)
    )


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
    return FamilySelfServiceDetail(
        **build_family_detail(fam, db, include_delivery=False, include_claim=False, include_sponsorship_fulfilled=True)
    )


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
    return FamilySelfServiceDetail(
        **build_family_detail(fam, db, include_delivery=False, include_claim=False, include_sponsorship_fulfilled=True)
    )


# Family — Thank-you photos


def _require_fulfilled_sponsorship(db: Session, family_id: int) -> None:
    """Thank-you photos unlock once any sponsorship of the family is
    fulfilled (deliberately ignores deleted_at: a fulfilled-then-cancelled
    claim still unlocks)."""
    fulfilled = db.query(FamilyClaim.id).filter(FamilyClaim.family_id == family_id, FamilyClaim.fulfilled_at.isnot(None)).first()
    if fulfilled is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Thank-you photos are available once your sponsorship is fulfilled.",
        )


@router.get("/thank-you-photos")
def list_thank_you_photos(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouPhotoListResponse:
    """The family's thank-you uploads, newest first."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    return build_family_thank_you_photo_list(db, fam.id)


@router.post("/thank-you-photos", status_code=201)
@limiter.limit("10/minute")
def create_thank_you_photo(
    request: Request,
    body: FamilyThankYouPhotoCreate,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouPhotoItem:
    """Upload one thank-you photo. Metadata (EXIF GPS and friends) is
    stripped before the bytes are stored. The family's thank-you note
    lives on the family, not the photo. Donor consent is required;
    public consent is a separate opt-in recorded on the photo.
    """
    # Lock the family row across the cap check and insert so concurrent
    # uploads can't both pass the count and exceed the cap. Existence,
    # fulfillment, consent and cap are judged before the bytes are decoded,
    # so a missing family or a full album answers 404/403/422/400 rather
    # than an image-validation error.
    fam = db.query(Family).filter(Family.id == user.family_id, Family.deleted_at.is_(None)).with_for_update().first()
    if fam is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    if not body.donor_consent:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Please confirm you have permission to share this photo with your sponsor.",
        )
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
    image = EmailImage(
        url_token=secrets.token_urlsafe(URL_TOKEN_BYTES),
        label="Thank-you photo",
        content_type=content_type,
        size_bytes=len(data),
        data=data,
        family_id=fam.id,
        donor_consent=True,
        public_consent=body.public_consent,
        created_by=user.id,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    logger.info("Family user %s uploaded thank-you photo (id=%s, family id=%s, %s bytes)", user.id, image.id, fam.id, image.size_bytes)
    return build_family_thank_you_photo_item(image)


@router.get("/thank-you-note")
def get_thank_you_note(
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouNoteResponse:
    """The family's one thank-you note for their sponsor/donor."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    return FamilyThankYouNoteResponse(note=fam.thank_you_note)


@router.patch("/thank-you-note")
def update_thank_you_note(
    body: FamilyThankYouNoteUpdate,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouNoteResponse:
    """Set (or clear, with a null/blank note) the family's thank-you note.
    An omitted field or a re-send of the current value is a no-op."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    if "note" in body.model_fields_set and body.note != fam.thank_you_note:
        fam.thank_you_note = body.note
        # Stamped on a real change only: the family-thanks queue compares it
        # against the forward to re-surface an edited note.
        fam.thank_you_note_updated_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(fam)
        logger.info("Family user %s updated thank-you note (family id=%s)", user.id, fam.id)
    return FamilyThankYouNoteResponse(note=fam.thank_you_note)


@router.patch("/thank-you-photos/{photo_id}")
def update_thank_you_photo(
    photo_id: int,
    body: FamilyThankYouPhotoUpdate,
    user: User = Depends(require_family),
    db: Session = Depends(get_db),
) -> FamilyThankYouPhotoItem:
    """Change one of the family's own photos' public-use consent."""
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    photo = db.query(EmailImage).filter(EmailImage.id == photo_id, EmailImage.family_id == fam.id).first()
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    if photo.public_consent != body.public_consent:
        photo.public_consent = body.public_consent
        db.commit()
        db.refresh(photo)
        logger.info("Family user %s updated thank-you photo public consent (id=%s, family id=%s)", user.id, photo_id, fam.id)
    return build_family_thank_you_photo_item(photo)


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
    fam = get_active_or_404(db, Family, user.family_id, "Family record not found")
    _require_fulfilled_sponsorship(db, fam.id)
    photo = db.query(EmailImage).filter(EmailImage.id == photo_id, EmailImage.family_id == fam.id).first()
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    db.delete(photo)
    db.commit()
    logger.info("Family user %s deleted thank-you photo (id=%s, family id=%s)", user.id, photo_id, fam.id)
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
