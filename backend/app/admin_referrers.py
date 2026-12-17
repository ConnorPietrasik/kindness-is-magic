"""Admin CRUD routes for Referrers.

All endpoints are guarded with ``require_admin``.
"""

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from sqlalchemy import func

from app.auth import generate_unique_family_invite_code
from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.models import (
    EmailKind,
    EmailStatus,
    Family,
    FamilyVerificationStatus,
    RefreshToken,
    Referrer,
    ReferrerApprovalStatus,
    SentEmail,
    User,
    Wish,
)
from app.permissions import require_admin
from app.response_builders import (
    build_referrer_detail,
    get_active_or_404,
    get_or_404,
    partial_update,
)
from app.schemas import (
    AdminReferrerUpdate,
    ReferrerCreate,
    ReferrerDetail,
    ReferrerDropdownItem,
    ReferrerListResponse,
)
from app.search_sort import REFERRER_SORT_FIELDS, apply_referrer_list_filters, build_sort_clause

logger = logging.getLogger(__name__)

referrer_admin_router = APIRouter(
    prefix="/api/admin/referrers",
    tags=["admin-referrers"],
)


@referrer_admin_router.get("/dropdown")
def get_referrers_dropdown(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[ReferrerDropdownItem]:
    """Return all active referrers as minimal {id, name} entries."""
    referrers = db.query(Referrer).filter(Referrer.deleted_at.is_(None)).order_by(Referrer.id).all()
    return [ReferrerDropdownItem(id=r.id, name=r.name) for r in referrers]


@referrer_admin_router.get("", response_model_exclude_unset=True)
def list_referrers(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    approval_status: ReferrerApprovalStatus | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerListResponse:
    """List active (non-deleted) referrers."""
    query = db.query(Referrer).filter(Referrer.deleted_at.is_(None))

    query = apply_referrer_list_filters(query, search=search, approval_status=approval_status)

    total = query.count()

    sort_clause = build_sort_clause(sort, REFERRER_SORT_FIELDS, Referrer.id.asc())
    referrers = query.order_by(sort_clause, Referrer.id).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookups — skip DB queries for columns the client doesn't need
    cols = ColumnRequest.parse(columns)

    admin_map: dict[int, str] = {}
    if cols.needs("approved_by_admin_name"):
        admin_ids = {r.approved_by_admin_id for r in referrers if r.approved_by_admin_id is not None}
        if admin_ids:
            admins = db.query(User).filter(User.id.in_(admin_ids), User.deleted_at.is_(None)).all()
            admin_map = {a.id: a.display_name for a in admins}

    family_count_map: dict[int, int] = {}
    if cols.needs("family_count"):
        referrer_ids = {r.id for r in referrers}
        family_counts = (
            db.query(Family.referrer_id, func.count(Family.id))
            .filter(
                Family.referrer_id.in_(referrer_ids),
                Family.deleted_at.is_(None),
                Family.verification_status == FamilyVerificationStatus.verified,
            )
            .group_by(Family.referrer_id)
            .all()
        )
        family_count_map = {rid: count for rid, count in family_counts}

    # Recipient prefill: batch-resolve referrer user emails unconditionally
    # (not a display column — the client's columns param never requests it)
    # and guarantee it in the output via always_include.
    email_map: dict[int, str] = {}
    if referrers:
        ref_ids = {r.id for r in referrers}
        for u in db.query(User).filter(User.referrer_id.in_(ref_ids), User.deleted_at.is_(None)).all():
            email_map[u.referrer_id] = u.email

    items = [
        ReferrerDetail(
            **build_referrer_detail(r, db, family_count=family_count_map.get(r.id, 0), admin_map=admin_map, email=email_map.get(r.id))
        )
        for r in referrers
    ]

    return column_filtered_page(
        items, columns, model=ReferrerDetail, key="referrers", total=total, page=page, page_size=page_size, always_include={"id", "email"}
    )


@referrer_admin_router.get("/deleted", response_model_exclude_unset=True)
def list_deleted_referrers(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    approval_status: ReferrerApprovalStatus | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerListResponse:
    """List soft-deleted referrers.

    Accepts the same search/status/sort params as the live list.
    """
    query = db.query(Referrer).filter(Referrer.deleted_at.isnot(None))
    query = apply_referrer_list_filters(query, search=search, approval_status=approval_status)
    total = query.count()
    sort_clause = build_sort_clause(sort, REFERRER_SORT_FIELDS, Referrer.deleted_at.desc())
    referrers = query.order_by(sort_clause, Referrer.id).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookups
    cols = ColumnRequest.parse(columns)

    admin_map: dict[int, str] = {}
    if cols.needs("approved_by_admin_name"):
        admin_ids = {r.approved_by_admin_id for r in referrers if r.approved_by_admin_id is not None}
        if admin_ids:
            admins = db.query(User).filter(User.id.in_(admin_ids), User.deleted_at.is_(None)).all()
            admin_map = {a.id: a.display_name for a in admins}

    family_count_map: dict[int, int] = {}
    if cols.needs("family_count"):
        referrer_ids = {r.id for r in referrers}
        family_counts = (
            db.query(Family.referrer_id, func.count(Family.id))
            .filter(
                Family.referrer_id.in_(referrer_ids),
                Family.deleted_at.is_(None),
                Family.verification_status == FamilyVerificationStatus.verified,
            )
            .group_by(Family.referrer_id)
            .all()
        )
        family_count_map = {rid: count for rid, count in family_counts}

    items = [
        ReferrerDetail(**build_referrer_detail(r, db, family_count=family_count_map.get(r.id, 0), admin_map=admin_map)) for r in referrers
    ]

    return column_filtered_page(
        items, columns, model=ReferrerDetail, key="referrers", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@referrer_admin_router.get("/{ref_id}")
def get_referrer(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    ref = get_active_or_404(db, Referrer, ref_id, "Referrer not found")
    # Recipient prefill: single lookup of the referrer user's email.
    referrer_user = db.query(User).filter(User.referrer_id == ref.id, User.deleted_at.is_(None)).first()
    return ReferrerDetail(**build_referrer_detail(ref, db, email=referrer_user.email if referrer_user else None))


@referrer_admin_router.post("", status_code=201)
def create_referrer(
    body: ReferrerCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    ref = Referrer(
        name=body.name,
        family_limit=body.family_limit,
        phone_number=body.phone_number,
        pickup_window=body.pickup_window,
        family_invite_code=generate_unique_family_invite_code(db),
        approval_status=ReferrerApprovalStatus.approved,
        approved_by_admin_id=_admin.id,
        approved_at=datetime.now(timezone.utc),
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)
    logger.info("Admin created referrer '%s' (id=%s)", ref.name, ref.id)
    return ReferrerDetail(**build_referrer_detail(ref, db))


@referrer_admin_router.patch("/{ref_id}")
def update_referrer(
    ref_id: int,
    body: AdminReferrerUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    ref = get_or_404(db, Referrer, ref_id, "Referrer not found")
    partial_update(ref, body)
    db.commit()
    db.refresh(ref)
    logger.info("Admin updated referrer (id=%s)", ref_id)
    return ReferrerDetail(**build_referrer_detail(ref, db))


@referrer_admin_router.post("/{ref_id}/restore", status_code=200)
def restore_referrer(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    """Restore a soft-deleted referrer and its linked user account(s).

    User restore is coarse by design (mirrors ``restore_family_cascade``):
    any soft-deleted user pointing at this referrer comes back, even one
    deleted independently while the referrer was deleted. The assignment
    unassignments made by the delete are not reversed (mirrors
    ``restore_user`` — they are one-way).
    """
    ref = get_or_404(db, Referrer, ref_id, "Referrer not found")
    if ref.deleted_at is None:
        raise HTTPException(status_code=400, detail="Referrer hasn't been deleted")
    ref.deleted_at = None
    db.query(User).filter(User.referrer_id == ref_id, User.deleted_at.isnot(None)).update(
        {User.deleted_at: None}, synchronize_session=False
    )
    db.commit()
    db.refresh(ref)
    logger.info("Admin restored referrer '%s' (id=%s)", ref.name, ref_id)
    return ReferrerDetail(**build_referrer_detail(ref, db))


@referrer_admin_router.delete("/{ref_id}", status_code=204)
def delete_referrer(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    """Soft-delete a referrer and disable its linked user account(s).

    Cascade (mirrors ``delete_user``): the referrer's active user
    account(s) are soft-deleted so the referrer can no longer log in,
    their refresh tokens are invalidated so a later restore cannot
    silently re-activate pre-disable sessions, and any delivery-family /
    wish assignments pointing at those users are unassigned so none
    reference a disabled account. Families keep their ``referrer_id``
    (restoring the referrer brings the link back).
    """
    ref = get_active_or_404(db, Referrer, ref_id, "Referrer not found")
    now = datetime.now(timezone.utc)
    ref.deleted_at = now

    # Cascade to the referrer's active user account(s) (a referrer can have
    # several; already-deleted users keep their original deleted_at).
    user_ids = [uid for (uid,) in db.query(User.id).filter(User.referrer_id == ref_id, User.deleted_at.is_(None)).all()]
    unassigned_delivery_families: list[tuple[int, int]] = []
    unassigned_wish_ids = []
    if user_ids:
        db.query(User).filter(User.id.in_(user_ids)).update({User.deleted_at: now}, synchronize_session=False)
        # Invalidate all refresh tokens (force re-login on all devices), so a
        # later restore cannot silently re-activate pre-disable sessions.
        db.query(RefreshToken).filter(RefreshToken.user_id.in_(user_ids)).delete(synchronize_session="fetch")
        # Capture the affected families (and who held each) before clearing —
        # the audit lines below need the from-assignee.
        unassigned_delivery_families = [
            (fam_id, from_user)
            for (fam_id, from_user) in db.query(Family.id, Family.delivery_user_id).filter(Family.delivery_user_id.in_(user_ids)).all()
        ]
        db.query(Family).filter(Family.delivery_user_id.in_(user_ids)).update({Family.delivery_user_id: None}, synchronize_session=False)
        # Capture the affected wish ids first so the bulk unassignment is
        # auditable, then clear them.
        unassigned_wish_ids = [wish_id for (wish_id,) in db.query(Wish.id).filter(Wish.assigned_to_id.in_(user_ids)).all()]
        db.query(Wish).filter(Wish.assigned_to_id.in_(user_ids)).update({Wish.assigned_to_id: None}, synchronize_session=False)

    db.commit()
    logger.info("Admin soft-deleted referrer '%s' (id=%s, users disabled=%d)", ref.name, ref_id, len(user_ids))
    for fam_id, from_user in unassigned_delivery_families:
        logger.info(
            "Family delivery assignment changed",
            extra={
                "event": "family_delivery_assigned",
                "family_id": fam_id,
                "from_delivery_user": from_user,
                "to_delivery_user": None,
                "reason": "referrer_deleted",
            },
        )
    if unassigned_wish_ids:
        logger.info(
            "Wish assignments cleared",
            extra={
                "event": "wishes_unassigned",
                "reason": "referrer_deleted",
                "wish_ids": sorted(unassigned_wish_ids),
                "count": len(unassigned_wish_ids),
            },
        )
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Admin — Referrer Approval
# ---------------------------------------------------------------------------


@referrer_admin_router.post("/{ref_id}/approve", status_code=200)
async def approve_referrer(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    """Approve a pending referrer."""
    ref = get_or_404(db, Referrer, ref_id, "Referrer not found")

    ref.approval_status = ReferrerApprovalStatus.approved
    ref.approved_by_admin_id = _admin.id
    ref.approved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(ref)

    logger.info("Admin approved referrer '%s' (id=%s)", ref.name, ref_id)

    # Send approval email
    await _send_referrer_approved_email(ref, db, user_id=_admin.id)

    return ReferrerDetail(**build_referrer_detail(ref, db))


@referrer_admin_router.post("/{ref_id}/reject", status_code=200)
async def reject_referrer(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    """Reject a pending (or previously approved) referrer.

    The referrer's user account(s) stay intact — rejection alone blocks
    login and refresh — but their refresh tokens are invalidated, so a
    later approval cannot silently re-activate pre-rejection sessions.
    """
    ref = get_or_404(db, Referrer, ref_id, "Referrer not found")

    ref.approval_status = ReferrerApprovalStatus.rejected
    # Invalidate all refresh tokens (force re-login on all devices), so a
    # later approval cannot silently re-activate pre-rejection sessions.
    user_ids = [uid for (uid,) in db.query(User.id).filter(User.referrer_id == ref_id, User.deleted_at.is_(None)).all()]
    if user_ids:
        db.query(RefreshToken).filter(RefreshToken.user_id.in_(user_ids)).delete(synchronize_session="fetch")
    db.commit()
    db.refresh(ref)

    logger.info("Admin rejected referrer '%s' (id=%s, users invalidated=%d)", ref.name, ref_id, len(user_ids))

    # Send rejection email
    await _send_referrer_rejected_email(ref, db, user_id=_admin.id)

    return ReferrerDetail(**build_referrer_detail(ref, db))


@referrer_admin_router.post("/{ref_id}/reset-sent-emails", status_code=200)
def reset_sent_emails(
    ref_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerDetail:
    """Mark the referrer's sent invite emails as ``reset``.

    This clears the per-referrer lifetime invite cap and the 7-day
    per-recipient dedup, so the referrer can send up to their limit again
    (including to previously invited addresses). The history rows are kept —
    they simply no longer count toward the limits.
    """
    ref = get_or_404(db, Referrer, ref_id, "Referrer not found")
    referrer_user = db.query(User).filter(User.referrer_id == ref.id, User.deleted_at.is_(None)).first()
    reset_count = 0
    if referrer_user:
        reset_count = (
            db.query(SentEmail)
            .filter(
                SentEmail.user_id == referrer_user.id,
                SentEmail.kind == EmailKind.family_invite,
                SentEmail.status == EmailStatus.sent,
            )
            .update({SentEmail.status: EmailStatus.reset}, synchronize_session=False)
        )
    db.commit()
    db.refresh(ref)
    logger.info("Admin reset %d sent invite emails for referrer (id=%s)", reset_count, ref_id)
    return ReferrerDetail(**build_referrer_detail(ref, db))


async def _send_referrer_approved_email(ref: Referrer, db: Session, user_id: int) -> None:
    """Send approval notification email to the referrer."""
    from app.mail import build_referrer_approved_email, send_email

    referrer_user = db.query(User).filter(User.referrer_id == ref.id, User.deleted_at.is_(None)).first()
    if not referrer_user:
        return

    html_body = build_referrer_approved_email(ref.name)
    await send_email(
        to=referrer_user.email,
        subject="Your Kindness Is Magic account has been approved ✨",
        html_body=html_body,
        db=db,
        kind=EmailKind.referrer_approved,
        user_id=user_id,
    )


async def _send_referrer_rejected_email(ref: Referrer, db: Session, user_id: int) -> None:
    """Send rejection notification email to the referrer."""
    from app.mail import build_referrer_rejected_email, send_email

    referrer_user = db.query(User).filter(User.referrer_id == ref.id, User.deleted_at.is_(None)).first()
    if not referrer_user:
        return

    html_body = build_referrer_rejected_email(ref.name)
    await send_email(
        to=referrer_user.email,
        subject="Update on your Kindness Is Magic account",
        html_body=html_body,
        db=db,
        kind=EmailKind.referrer_rejected,
        user_id=user_id,
    )
