"""Referrer self-service routes: own info, family CRUD, family people collection.

Self endpoints use ``require_referrer``. Family-scoped endpoints use
``require_family_owner`` which authenticates the referrer and verifies
ownership of the target family in a single dependency.

Donor anonymity: family responses here always pass ``include_claim=False``
— referrers never see sponsor/claim data (including the donor's name).
"""

import logging
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import (
    EmailKind,
    EmailStatus,
    Family,
    FamilyVerificationStatus,
    Person,
    Referrer,
    ReferrerApprovalStatus,
    SentEmail,
    User,
    WishLockLevel,
)
from app.permissions import FamilyOwner, check_wish_edit_lock, require_family_owner, require_referrer
from app.response_builders import (
    attach_family_wish,
    batch_load_family_wishes,
    batch_load_person_counts,
    batch_load_person_wishes,
    build_family_detail,
    build_family_list_item,
    build_family_review_summary,
    build_person_detail,
    build_person_list_item,
    build_referrer_detail,
    check_family_person_cap,
    create_person_with_wishes,
    get_or_404,
    load_family_list_context,
    partial_update,
    soft_delete_family_cascade,
)
from app.schemas import (
    _CLEAR,
    FamilyCreateByReferrer,
    FamilyDetail,
    FamilyListResponse,
    FamilyReviewList,
    FamilyReviewRequest,
    PendingFamilySummary,
    PersonCreateInFamily,
    PersonDetail,
    PersonListResponse,
    ReferrerDetail,
    ReferrerFamilyUpdate,
    ReferrerUpdate,
    ReferrerInviteEmailItem,
    SendFamilyInviteRequest,
    SendFamilyInviteResponse,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/referrer", tags=["referrer"])

# ---------------------------------------------------------------------------
# Referrer — Self
# ---------------------------------------------------------------------------


@router.get("/me")
def get_self(
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> ReferrerDetail:
    ref = get_or_404(db, Referrer, user.referrer_id, "Referrer record not found")
    detail = build_referrer_detail(ref, db)
    # Only /me populates invite_count (sent-invite email count)
    detail["invite_count"] = (
        db.query(SentEmail)
        .filter(
            SentEmail.user_id == user.id,
            SentEmail.kind == EmailKind.family_invite,
            SentEmail.status == EmailStatus.sent,
        )
        .count()
    )
    return ReferrerDetail(**detail)


@router.patch("/me")
def update_self(
    body: ReferrerUpdate,
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> ReferrerDetail:
    ref = get_or_404(db, Referrer, user.referrer_id, "Referrer record not found")
    partial_update(ref, body)
    db.commit()
    db.refresh(ref)
    logger.info("Referrer updated own profile (id=%s)", ref.id)
    return ReferrerDetail(**build_referrer_detail(ref, db))


# ---------------------------------------------------------------------------
# Referrer — Families
# ---------------------------------------------------------------------------


@router.get("/families")
def list_families(
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> FamilyListResponse:
    # A referrer without a referrer record owns no families. (Guard: with a
    # NULL referrer_id, `Family.referrer_id == user.referrer_id` renders as
    # `referrer_id IS NULL` and would match every unassigned family.)
    if user.referrer_id is None:
        return FamilyListResponse(families=[])

    families = (
        db.query(Family)
        .filter(
            Family.referrer_id == user.referrer_id,
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
        )
        .order_by(Family.id)
        .all()
    )

    # include_claim stays False (default) — referrers must not see sponsor/claim data
    ctx = load_family_list_context(db, families, scope=user.referrer_id)

    return FamilyListResponse(families=[FamilyDetail(**build_family_list_item(f, ctx)) for f in families])


@router.get("/families/{fam_id}")
def get_family(
    fam_id: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    return FamilyDetail(**build_family_detail(owner.family, db, include_referrer_notes=True, include_claim=False))


@router.post("/families", status_code=201)
def create_family(
    body: FamilyCreateByReferrer,
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    referrer_id = user.referrer_id

    # Check family_limit not exceeded (only verified, non-deleted families count)
    current_count = (
        db.query(Family)
        .filter(
            Family.referrer_id == referrer_id,
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
        )
        .count()
    )

    ref = get_or_404(db, Referrer, referrer_id, "Referrer record not found")

    if current_count >= ref.family_limit:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You've reached your family limit of {ref.family_limit}.",
        )

    fam = Family(
        referrer_id=referrer_id,
        family_name=body.family_name,
        contact_name=body.contact_name,
        bio=body.bio,
        address=body.address,
        phone_number=body.phone_number,
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    # Family wish is a wish row, created in the same transaction
    attach_family_wish(db, fam, body.family_wish)
    db.commit()
    db.refresh(fam)
    logger.info("Referrer created family '%s' (id=%s)", fam.family_name, fam.id)
    return FamilyDetail(**build_family_detail(fam, db, include_referrer_notes=True, include_claim=False))


@router.patch("/families/{fam_id}")
def update_family(
    fam_id: int,
    body: ReferrerFamilyUpdate,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    # Notes are internal metadata and bypass the wish edit lock.
    # Lock check applies only to standard family edits.
    standard_data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if k != "referrer_notes"}
    if standard_data:
        check_wish_edit_lock(owner.user, owner.family)
        partial_update(owner.family, body, exclude={"referrer_notes", "family_wish"})

    # The family wish lives on its wish row
    if body.family_wish is not None:
        attach_family_wish(db, owner.family, body.family_wish)

    # Apply notes separately (always allowed, even on locked families)
    notes_value = body.referrer_notes
    if notes_value is not None:
        owner.family.referrer_notes = None if notes_value is _CLEAR else notes_value

    db.commit()
    db.refresh(owner.family)
    logger.info("Referrer updated family (id=%s)", fam_id)
    return FamilyDetail(**build_family_detail(owner.family, db, include_referrer_notes=True, include_claim=False))


@router.delete("/families/{fam_id}", status_code=204)
def delete_family(
    fam_id: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> Response:
    check_wish_edit_lock(owner.user, owner.family)
    fam = owner.family
    # Soft-delete the family's people and all its wishes to avoid orphans,
    # and disable the family's user account(s) so they can no longer log in
    # (mirrors the referrer delete).
    now = datetime.now(timezone.utc)
    soft_delete_family_cascade(db, fam_id, now)
    fam.deleted_at = now
    db.commit()
    logger.info("Referrer soft-deleted family '%s' (id=%s)", fam.family_name, fam_id)
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Referrer — Pending Families (verification queue)
# ---------------------------------------------------------------------------


@router.get("/pending-families")
def list_pending_families(
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> list[PendingFamilySummary]:
    """List families awaiting this referrer's verification."""
    if user.referrer_id is None:  # No referrer record → no families (see list_families)
        return []

    families = (
        db.query(Family)
        .filter(
            Family.referrer_id == user.referrer_id,
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.pending,
        )
        .all()
    )

    # Batch person counts (scoped to the pending families)
    count_map = batch_load_person_counts(db, [f.id for f in families])

    # Family wishes are wish rows — batch-load descriptions for the page
    family_wish_map = batch_load_family_wishes(db, [f.id for f in families])

    return [
        PendingFamilySummary(
            id=f.id,
            display_id="PENDING",
            family_name=f.family_name,
            family_wish=family_wish_map.get(f.id, ""),
            contact_name=f.contact_name,
            verification_status=f.verification_status,
            person_count=count_map.get(f.id, 0),
            created_at=f.created_at,
        )
        for f in families
    ]


@router.post("/families/{fam_id}/verify", status_code=200)
async def verify_family(
    fam_id: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    """Verify a pending family (confirm it is one the referrer referred)."""
    fam = owner.family

    if fam.verification_status != FamilyVerificationStatus.pending:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This family has already been reviewed.",
        )

    # Check family_limit before verifying
    current_count = (
        db.query(Family)
        .filter(
            Family.referrer_id == owner.user.referrer_id,
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
        )
        .count()
    )

    ref = get_or_404(db, Referrer, owner.user.referrer_id, "Referrer record not found")
    if current_count >= ref.family_limit:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You've reached your family limit of {ref.family_limit}.",
        )

    fam.verification_status = FamilyVerificationStatus.verified
    db.commit()
    db.refresh(fam)
    logger.info("Referrer verified family '%s' (id=%s)", fam.family_name, fam_id)

    # Send verification notification email to the family
    await _send_family_verified_email(
        fam=fam,
        db=db,
        referrer_user_id=owner.user.id,
        referrer_display_name=owner.user.display_name,
    )

    return FamilyDetail(**build_family_detail(fam, db, include_referrer_notes=True, include_claim=False))


@router.post("/families/{fam_id}/reject", status_code=200)
async def reject_family(
    fam_id: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    """Reject a pending family."""
    fam = owner.family

    if fam.verification_status != FamilyVerificationStatus.pending:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This family has already been reviewed.",
        )

    fam.verification_status = FamilyVerificationStatus.rejected
    db.commit()
    db.refresh(fam)
    logger.info("Referrer rejected family '%s' (id=%s)", fam.family_name, fam_id)

    # Send rejection notification email to the family
    await _send_family_rejected_email(
        fam=fam,
        db=db,
        referrer_user_id=owner.user.id,
        referrer_display_name=owner.user.display_name,
    )

    return FamilyDetail(**build_family_detail(fam, db, include_referrer_notes=True, include_claim=False))


# ---------------------------------------------------------------------------
# Referrer — Wish Approval Review
# ---------------------------------------------------------------------------


@router.get("/review-queue")
def list_review_queue(
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> list[FamilyReviewList]:
    """List families awaiting this referrer's wish review."""
    if user.referrer_id is None:  # No referrer record → no families (see list_families)
        return []

    families = (
        db.query(Family)
        .filter(
            Family.referrer_id == user.referrer_id,
            Family.deleted_at.is_(None),
            Family.wish_lock_level == WishLockLevel.family,
            Family.wish_review_requested_at.isnot(None),
        )
        .order_by(Family.wish_review_requested_at.asc())
        .all()
    )

    # Batch person counts (scoped to the queue's families)
    count_map = batch_load_person_counts(db, [f.id for f in families])

    # All families in this queue belong to the current referrer — single lookup
    referrer_map: dict[int, str] = {}
    if user.referrer_id is not None:
        ref = db.get(Referrer, user.referrer_id)
        if ref is not None and ref.deleted_at is None:
            referrer_map[user.referrer_id] = ref.name

    # Scoped view — display_id is the family position within this referrer
    display_map = compute_display_ids(db, "family", families, scope=user.referrer_id)

    return [
        FamilyReviewList(
            **build_family_review_summary(
                f, db, person_count=count_map.get(f.id, 0), referrer_map=referrer_map, display_id=display_map.get(f.id, "0")
            )
        )
        for f in families
    ]


@router.post("/families/{fam_id}/approve-wishes")
def referrer_approve_wishes(
    fam_id: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    """Referrer approves (or re-submits) wishes for admin review.

    * At ``lock=family``: promotes to ``lock=referrer`` (initial submission).
    * At ``lock=referrer``: clears rejection_reason and sets requested_at
      (re-submission after admin rejection).
    """
    fam = owner.family
    now = datetime.now(timezone.utc)

    if fam.wish_lock_level == WishLockLevel.family:
        # Initial approval — promote to referrer lock
        fam.wish_lock_level = WishLockLevel.referrer
        fam.wish_review_requested_at = now
        fam.wish_rejection_reason = None
    elif fam.wish_lock_level == WishLockLevel.referrer:
        # Re-submission after admin rejection
        fam.wish_rejection_reason = None
        fam.wish_review_requested_at = now
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This wish list has already been approved and is now locked. Contact an admin if you need changes.",
        )

    db.commit()
    db.refresh(fam)
    logger.info("Referrer approved wishes for family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(**build_family_detail(fam, db, include_referrer_notes=True, include_claim=False))


@router.post("/families/{fam_id}/reject-wishes")
def referrer_reject_wishes(
    fam_id: int,
    body: FamilyReviewRequest,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> FamilyDetail:
    """Referrer rejects wishes, sending them back to the family for revision."""
    fam = owner.family

    if fam.wish_lock_level != WishLockLevel.family:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This wish list has already been submitted and can no longer be rejected. Contact an admin if you need changes.",
        )
    if fam.wish_review_requested_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending review request to reject.",
        )

    fam.wish_review_requested_at = None
    fam.wish_rejection_reason = body.reason

    db.commit()
    db.refresh(fam)
    logger.info("Referrer rejected wishes for family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(**build_family_detail(fam, db, include_referrer_notes=True, include_claim=False))


async def _send_family_rejected_email(
    fam: Family,
    db: Session,
    referrer_user_id: int,
    referrer_display_name: str,
) -> None:
    """Send a notification email to the family contact when rejected."""
    from app.mail import build_family_rejected_email, send_email

    family_user = db.query(User).filter(User.family_id == fam.id, User.deleted_at.is_(None)).first()
    if not family_user:
        return

    html_body = build_family_rejected_email(fam.family_name, referrer_display_name)
    await send_email(
        to=family_user.email,
        subject="Your family was not confirmed — Kindness Is Magic",
        html_body=html_body,
        db=db,
        kind=EmailKind.family_rejected,
        user_id=referrer_user_id,
    )


async def _send_family_verified_email(
    fam: Family,
    db: Session,
    referrer_user_id: int,
    referrer_display_name: str,
) -> None:
    """Send a notification email to the family contact when verified."""
    from app.mail import build_family_verified_email, send_email

    family_user = db.query(User).filter(User.family_id == fam.id, User.deleted_at.is_(None)).first()
    if not family_user:
        return

    html_body = build_family_verified_email(fam.family_name, referrer_display_name)
    await send_email(
        to=family_user.email,
        subject="Your family has been confirmed — Kindness Is Magic ✨",
        html_body=html_body,
        db=db,
        kind=EmailKind.family_verified,
        user_id=referrer_user_id,
    )


# ---------------------------------------------------------------------------
# Referrer — People within a family
# ---------------------------------------------------------------------------


@router.get("/families/{fid}/people")
def list_family_people(
    fid: int,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> PersonListResponse:
    people = db.query(Person).filter(Person.family_id == fid, Person.deleted_at.is_(None)).order_by(Person.id).all()
    pos_map = compute_display_ids(db, "person", people, scope=fid)
    wish_map = batch_load_person_wishes(db, [p.id for p in people])
    return PersonListResponse(
        people=[
            PersonDetail(**build_person_list_item(p, display_id=pos_map[p.id], wishes=wish_map.get(p.id, []), include_tracking=False))
            for p in people
        ]
    )


@router.post("/families/{fid}/people", status_code=201)
def create_family_person(
    fid: int,
    body: PersonCreateInFamily,
    owner: FamilyOwner = Depends(require_family_owner),
    db: Session = Depends(get_db),
) -> PersonDetail:
    check_wish_edit_lock(owner.user, owner.family)
    check_family_person_cap(db, fid)
    per = create_person_with_wishes(
        db,
        family_id=fid,
        given_name=body.given_name,
        age=body.age,
        wishes=body.wishes,
        role=body.role,
        note=body.note,
    )
    db.commit()
    db.refresh(per)
    logger.info("Referrer created person '%s' (id=%s) in family %s", per.given_name, per.id, fid)
    # Referrers never see purchase- or print-tracking fields on a family's wishes
    return PersonDetail(**build_person_detail(per, db, include_tracking=False))


# ---------------------------------------------------------------------------
# Referrer — Send Family Invite Email
# ---------------------------------------------------------------------------


@router.post("/send-family-invite", response_model=SendFamilyInviteResponse)
async def send_family_invite(
    body: SendFamilyInviteRequest,
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> SendFamilyInviteResponse:
    """Send a family invite email to the given address.

    The email includes the referrer's family invite code and a link to the
    family self-registration page.

    Rate limits:
    * A recipient can receive at most one invite email every 7 days (global,
      across all referrers) to protect SMTP reputation.
    * A referrer can send at most ``family_limit`` invite emails in total
      (lifetime cap, counted across all time).
    """
    from app.mail import build_family_invite_email, send_email

    ref = get_or_404(db, Referrer, user.referrer_id, "Referrer record not found")

    # Only approved referrers can send family invite emails
    if ref.approval_status != ReferrerApprovalStatus.approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can send invites once your account is approved.",
        )

    recipient = body.email.lower()
    now = datetime.now(timezone.utc)

    # --- Global per-recipient dedup (7-day window) ---
    # Only actually-sent family invites count (other email kinds, failed and
    # admin-reset rows are ignored).
    seven_days_ago = now - timedelta(days=7)
    existing = (
        db.query(SentEmail)
        .filter(
            SentEmail.recipient_email == recipient,
            SentEmail.kind == EmailKind.family_invite,
            SentEmail.status == EmailStatus.sent,
            SentEmail.sent_at >= seven_days_ago,
        )
        .first()
    )
    if existing:
        logger.info(
            "Family invite blocked (already sent in last 7 days by referrer %s)",
            existing.user_id,
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="An invite has already been sent to this email. Try again in 7 days.",
        )

    # --- Per-referrer lifetime cap (all time) ---
    lifetime_count = (
        db.query(SentEmail)
        .filter(
            SentEmail.user_id == user.id,
            SentEmail.kind == EmailKind.family_invite,
            SentEmail.status == EmailStatus.sent,
        )
        .count()
    )
    if lifetime_count >= ref.family_limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"You've reached the limit of {ref.family_limit} family invite emails. You can still share your invite code and the signup link directly with families, but only up to {ref.family_limit} families can be accepted under your referral.",
        )

    html_body = build_family_invite_email(
        code=ref.family_invite_code,
        referrer_name=ref.name,
        email=recipient,
    )
    # send_email records the SentEmail log row (sent or failed) itself
    result = await send_email(
        to=body.email,
        subject="You're invited to join Kindness Is Magic",
        html_body=html_body,
        db=db,
        kind=EmailKind.family_invite,
        user_id=user.id,
    )

    # Return the appropriate status
    if result["reason"] == "unsubscribed":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This email address has unsubscribed.",
        )
    if not result["sent"]:
        # smtp_error or other infrastructure failure
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to send email. Please try again later.",
        )

    logger.info("Referrer %s sent family invite", user.id)

    return SendFamilyInviteResponse()


@router.get("/invite-emails", response_model=list[ReferrerInviteEmailItem])
def list_invite_emails(
    user: User = Depends(require_referrer),
    db: Session = Depends(get_db),
) -> list[ReferrerInviteEmailItem]:
    """This referrer's family invite email history (all statuses, newest first).

    Unpaginated — the result is bounded by the referrer's ``family_limit``
    plus failed/reset attempts.
    """
    emails = (
        db.query(SentEmail)
        .filter(
            SentEmail.user_id == user.id,
            SentEmail.kind == EmailKind.family_invite,
        )
        .order_by(SentEmail.sent_at.desc(), SentEmail.id.desc())
        .all()
    )
    return [ReferrerInviteEmailItem.model_validate(e) for e in emails]
