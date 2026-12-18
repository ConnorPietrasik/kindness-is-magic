"""Shared helpers for building API response dicts.

Houses the response builders (detail/list items, family info), the
partial-update machinery, and the domain operations the builders and routes
share (soft-delete/restore cascades, wish sync/attach, person creation,
404 lookups). Display-ID computation lives in ``app.display_ids``, column
filtering in ``app.column_filter``, and sort/search field registries in
``app.search_sort``.
"""

from dataclasses import dataclass
from typing import Type, TypeVar

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import DeclarativeBase, Session, joinedload

from datetime import datetime, timedelta, timezone

from app.column_filter import ColumnRequest
from app.config import CASH_CLAIM_PAYMENT_HOURS, MAX_FAMILY_PERSONS
from app.display_ids import compute_display_ids, compute_position_maps, wish_display_id
from app.models import (
    ClaimPaymentStatus,
    CommitmentType,
    Deadline,
    DonorThank,
    EmailCampaign,
    EmailCampaignRecipient,
    EmailCampaignRecipientStatus,
    EmailImage,
    Family,
    FamilyVerificationStatus,
    FamilyClaim,
    Person,
    PersonRole,
    Referrer,
    RefreshToken,
    User,
    Wish,
    WishType,
    ZeffyPaymentRecord,
)
from app.schemas import (
    _CLEAR,
    AdminZeffyPayment,
    DeadlineItem,
    DeadlineListResponse,
    DeliverySlipItem,
    EmailCampaignDetail,
    EmailCampaignRecipientSummary,
    EmailCampaignSummary,
    EmailImageItem,
    EmailImageListResponse,
    FamilyClaimSummary,
    FamilyInfo,
    PackingSlipItem,
    PackingSlipPersonItem,
    ThankYouDonor,
    WishCardFamily,
    WishCardPerson,
    WishCardWish,
    WishCreate,
    WishSponsorship,
    WishSummary,
)

T = TypeVar("T", bound=DeclarativeBase)

# Person-wish types in card order on the wish-card sheets (an
# adult person has only the "adult" wish).
_WISH_CARD_TYPE_ORDER: dict[WishType, int] = {WishType.practical: 0, WishType.fun: 1, WishType.adult: 2}


# ---------------------------------------------------------------------------
# Batch family info helpers
# ---------------------------------------------------------------------------


def _batch_family_aggregates(db: Session, family_ids: list[int]) -> dict[int, tuple]:
    """Batch-load person_count, min_age, max_age for a list of families.

    Returns ``{family_id: (person_count, min_age, max_age)}``.
    """
    if not family_ids:
        return {}
    rows = (
        db.query(
            Person.family_id,
            func.count(Person.id).label("pc"),
            func.min(Person.age).label("ma"),
            func.max(Person.age).label("xa"),
        )
        .filter(Person.family_id.in_(family_ids), Person.deleted_at.is_(None))
        .group_by(Person.family_id)
        .all()
    )
    return {fid: (pc, ma, xa) for fid, pc, ma, xa in rows}


def batch_build_family_info(db: Session, families: list[Family]) -> dict[int, FamilyInfo]:
    """Build family info for a batch of families in a single pass.

    Returns ``{family_id: FamilyInfo}``.
    """
    if not families:
        return {}

    family_ids = [f.id for f in families]
    fam_map: dict[int, Family] = {f.id: f for f in families}

    # Batch display IDs
    display_id_map = compute_display_ids(db, "family", families, scope=None)

    # Batch aggregates (person_count, min_age, max_age)
    agg_map = _batch_family_aggregates(db, family_ids)

    return {
        fid: FamilyInfo(
            id=fid,
            display_id=display_id_map.get(fid, "0"),
            bio=fam_map[fid].bio,
            person_count=agg_map.get(fid, (0, None, None))[0],
            min_age=agg_map.get(fid, (0, None, None))[1],
            max_age=agg_map.get(fid, (0, None, None))[2],
            deleted=fam_map[fid].deleted_at is not None,
        )
        for fid in family_ids
    }


def build_family_info(fam: Family, db: Session) -> FamilyInfo:
    """Build the family info used in claim/public responses.

    For single families. Use ``batch_build_family_info()`` for lists.
    """
    result = batch_build_family_info(db, [fam])
    return result.get(fam.id, FamilyInfo(id=fam.id, display_id="0", bio=fam.bio, person_count=0))


def build_claim_summary(claim: FamilyClaim, family: FamilyInfo, email_error: str | None = None) -> FamilyClaimSummary:
    """Build a FamilyClaimSummary from a claim and its family info."""
    return FamilyClaimSummary(
        id=claim.id,
        family=family,
        commitment_type=claim.commitment_type,
        payment_status=claim.payment_status,
        notes=claim.notes,
        created_at=claim.created_at,
        fulfilled_at=claim.fulfilled_at,
        paid_at=claim.paid_at,
        payment_expires_at=claim_payment_expires_at(claim),
        zeffy_payment_id=claim.zeffy_payment_id,
        includes_groceries=claim.includes_groceries,
        email_error=email_error,
    )


def build_zeffy_payment_item(record: ZeffyPaymentRecord, claim_ids: list[int]) -> AdminZeffyPayment:
    """One mirrored payment row for the reconciliation list.

    ``matched`` is derived from the live claims storing the payment id —
    ``claim_ids`` is passed in by the list endpoint's batched claim lookup
    (a matched payment lists them; an unmatched one has none).
    """
    return AdminZeffyPayment(
        id=record.payment_id,
        created_at=record.created_at,
        amount_cents=record.amount_cents,
        currency=record.currency,
        buyer_name=record.buyer_name,
        buyer_email=record.buyer_email,
        receipt_url=record.receipt_url,
        claim_ids=sorted(claim_ids),
        matched=bool(claim_ids),
        seen_at=record.seen_at,
        refund_status=record.refund_status,
    )


def build_thank_you_donor(candidate: dict, thanks: DonorThank | None, thanked_by_name: str | None) -> ThankYouDonor:
    """One thank-you list row from the endpoint's merged candidate dict.

    ``source`` is derived from the two sides' counts; ``thanked_at``/actor
    come from the donor's ``DonorThank`` row (None while unthanked).
    """
    has_claims = candidate["claim_count"] > 0
    has_general = candidate["general_payment_count"] > 0
    return ThankYouDonor(
        email=candidate["email"],
        display_name=candidate["display_name"],
        source="both" if (has_claims and has_general) else ("claims" if has_claims else "general"),
        claim_count=candidate["claim_count"],
        claim_family_names=candidate["claim_family_names"],
        latest_fulfilled_at=candidate["latest_fulfilled_at"],
        general_payment_count=candidate["general_payment_count"],
        general_total_cents=candidate["general_total_cents"],
        latest_donation_at=candidate["latest_donation_at"],
        latest_activity_at=candidate["latest_activity_at"],
        thanked_at=thanks.thanked_at if thanks is not None else None,
        thanked_by_name=thanked_by_name,
    )


# ---------------------------------------------------------------------------
# Cash claim payment state (derived)
# ---------------------------------------------------------------------------


def claim_payment_expires_at(claim: FamilyClaim) -> datetime | None:
    """Derived payment expiry for a pending cash claim: ``created_at + CASH_CLAIM_PAYMENT_HOURS``.

    None for gift claims, paid claims, and soft-deleted rows. May be in the
    past while the claim is still pending (the hourly sweep hasn't run yet) —
    clients render such items as expired.
    """
    if claim.deleted_at is None and claim.commitment_type == CommitmentType.cash and claim.payment_status == ClaimPaymentStatus.pending:
        return claim.created_at + timedelta(hours=CASH_CLAIM_PAYMENT_HOURS)
    return None


def claim_status_for(claim: FamilyClaim, now: datetime | None = None) -> str:
    """Display status of a non-deleted claim: "fulfilled" / "pending" / "active".

    * ``"fulfilled"`` — ``fulfilled_at`` is set.
    * ``"pending"`` — cash, unpaid, and the payment window has not lapsed
      (same derivation the admin surface and public list use).
    * ``"active"`` — everything else (gifts, paid cash, sweep-lag pendings).
    """
    if claim.fulfilled_at is not None:
        return "fulfilled"
    expires_at = claim_payment_expires_at(claim)
    if expires_at is not None:
        now = now or datetime.now(timezone.utc)
        if expires_at > now:
            return "pending"
    return "active"


# ---------------------------------------------------------------------------
# Repository helpers
# ---------------------------------------------------------------------------


def get_or_404(db: Session, model: Type[T], id: int | None, detail: str = "Not found") -> T:
    """Fetch a record by id or raise 404."""
    if id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)
    obj = db.get(model, id)
    if obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)
    return obj


def get_active_or_404(db: Session, model: Type[T], id: int, detail: str = "Not found") -> T:
    """Like get_or_404 but also rejects soft-deleted records."""
    obj = get_or_404(db, model, id, detail)
    if getattr(obj, "deleted_at", None) is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)
    return obj


# ---------------------------------------------------------------------------
# Deadline builders
# ---------------------------------------------------------------------------


def build_deadline_item(deadline: Deadline) -> DeadlineItem:
    """Build a deadline list item (the public and admin lists share the shape)."""
    return DeadlineItem.model_validate(deadline)


def build_deadline_list(db: Session) -> DeadlineListResponse:
    """All deadline rows, ordered by type, then due_date ASC (NULLs last), then id.

    Shared by the public (``/api/deadlines``) and admin (``/api/admin/deadlines``)
    list endpoints.
    """
    rows = db.query(Deadline).order_by(Deadline.type, Deadline.due_date.asc().nulls_last(), Deadline.id).all()
    return DeadlineListResponse(deadlines=[build_deadline_item(d) for d in rows])


# ---------------------------------------------------------------------------
# Email campaign builders (admin batch email)
# ---------------------------------------------------------------------------


def campaign_status_counts(db: Session, campaign_ids: list[int]) -> dict[int, dict[EmailCampaignRecipientStatus, int]]:
    """Recipient status counts per campaign, in one GROUP BY.

    pending/canceled counts are derived (the campaign row stores only the
    sent/failed counters). Campaigns with no rows in the result have no
    pending/canceled recipients.
    """
    if not campaign_ids:
        return {}
    rows = (
        db.query(EmailCampaignRecipient.campaign_id, EmailCampaignRecipient.status, func.count(EmailCampaignRecipient.id))
        .filter(EmailCampaignRecipient.campaign_id.in_(campaign_ids))
        .group_by(EmailCampaignRecipient.campaign_id, EmailCampaignRecipient.status)
        .all()
    )
    counts: dict[int, dict[EmailCampaignRecipientStatus, int]] = {cid: {} for cid in campaign_ids}
    for campaign_id, status_, count in rows:
        counts[campaign_id][status_] = count
    return counts


def build_campaign_summary(
    db: Session,
    campaign: EmailCampaign,
    *,
    sender_name: str | None = None,
    counts: dict[EmailCampaignRecipientStatus, int] | None = None,
) -> EmailCampaignSummary:
    """Campaign summary row (list + detail views).

    ``counts`` lets a list endpoint pass its batched status counts instead
    of running one GROUP BY per row; omit it for a single-campaign detail.
    """
    if counts is None:
        counts = campaign_status_counts(db, [campaign.id]).get(campaign.id, {})
    return EmailCampaignSummary(
        id=campaign.id,
        subject=campaign.subject,
        roles=list(campaign.roles or []),
        segments=list(campaign.segments or []),
        status=campaign.status,
        total_recipients=campaign.total_recipients,
        sent_count=campaign.sent_count,
        failed_count=campaign.failed_count,
        pending_count=counts.get(EmailCampaignRecipientStatus.pending, 0),
        canceled_count=counts.get(EmailCampaignRecipientStatus.canceled, 0),
        created_at=campaign.created_at,
        completed_at=campaign.completed_at,
        scheduled_for=campaign.scheduled_for,
        sender_name=sender_name,
    )


def build_campaign_detail(
    db: Session,
    campaign: EmailCampaign,
    *,
    sender_name: str | None = None,
) -> EmailCampaignDetail:
    """Full campaign view — the summary plus the stored message body and
    manual addresses (draft edit prefill)."""
    summary = build_campaign_summary(db, campaign, sender_name=sender_name)
    return EmailCampaignDetail(**summary.model_dump(), message=campaign.message, extra_emails=list(campaign.extra_emails or []))


def build_campaign_recipient_item(
    recipient: EmailCampaignRecipient,
    *,
    user_display_name: str | None = None,
) -> EmailCampaignRecipientSummary:
    """One recipient row of a campaign (delivery progress audit)."""
    return EmailCampaignRecipientSummary(
        id=recipient.id,
        email=recipient.email,
        source=recipient.source,
        status=recipient.status,
        failure_reason=recipient.failure_reason,
        sent_at=recipient.sent_at,
        user_display_name=user_display_name,
    )


# ---------------------------------------------------------------------------
# Email image library builders (admin picture library)
# ---------------------------------------------------------------------------


def build_email_image_item(image: EmailImage, *, created_by_name: str | None = None) -> EmailImageItem:
    """One library row — never the bytes (``data`` is deferred for exactly this)."""
    return EmailImageItem(
        id=image.id,
        url_token=image.url_token,
        label=image.label,
        content_type=image.content_type,
        size_bytes=image.size_bytes,
        created_at=image.created_at,
        created_by_name=created_by_name,
    )


def build_email_image_list(db: Session) -> EmailImageListResponse:
    """The library, newest first.

    One query for the rows and one for the uploaders (no N+1); ``data`` is
    deferred on the model, so the picture bytes stay out of this query.
    """
    images = db.query(EmailImage).order_by(EmailImage.created_at.desc(), EmailImage.id.desc()).all()
    user_ids = {image.created_by for image in images if image.created_by is not None}
    users = db.query(User).filter(User.id.in_(user_ids), User.deleted_at.is_(None)).all() if user_ids else []
    name_map = {user.id: user.display_name for user in users}
    return EmailImageListResponse(
        images=[
            build_email_image_item(image, created_by_name=name_map.get(image.created_by) if image.created_by else None) for image in images
        ]
    )


# ---------------------------------------------------------------------------
# Detail builders (computed fields)
# ---------------------------------------------------------------------------


def build_referrer_detail(
    ref: Referrer,
    db: Session,
    *,
    family_count: int | None = None,
    admin_map: dict[int, str] | None = None,
    email: str | None = None,
) -> dict:
    """Build a dict suitable for ReferrerDetail, including family_count.

    Only *verified*, non-deleted families count toward the family count.
    Pass ``family_count`` to skip the query when it is already known.
    Pass ``admin_map`` (id → display_name) to resolve the approving admin
    name without a per-referrer query when building a list response.
    Pass a pre-resolved ``email`` (the referrer user's email, for the
    admin's send-email prefill) — None when not resolved; the builder
    never queries for it itself.
    """
    if family_count is None:
        family_count = (
            db.query(Family)
            .filter(
                Family.referrer_id == ref.id,
                Family.deleted_at.is_(None),
                Family.verification_status == FamilyVerificationStatus.verified,
            )
            .count()
        )

    # Resolve approved_by_admin name
    approved_by_name: str | None = None
    if ref.approved_by_admin_id is not None:
        if admin_map is not None:
            approved_by_name = admin_map.get(ref.approved_by_admin_id)
        else:
            admin = db.get(User, ref.approved_by_admin_id)
            if admin and admin.deleted_at is None:
                approved_by_name = admin.display_name

    return {
        "id": ref.id,
        "name": ref.name,
        "family_limit": ref.family_limit,
        "phone_number": ref.phone_number,
        "pickup_window": ref.pickup_window,
        "family_invite_code": ref.family_invite_code,
        "family_count": family_count,
        "email": email,
        "approval_status": ref.approval_status,
        "approved_by_admin_name": approved_by_name,
        "approved_at": ref.approved_at,
        "created_at": ref.created_at,
        "deleted_at": ref.deleted_at,
    }


def build_person_detail(per: Person, db: Session, *, include_tracking: bool = True) -> dict:
    """Build a dict suitable for PersonDetail, including eager-loaded wishes and display_id.

    Only non-deleted wishes are included. Each nested wish's ``display_id``
    is derived from this person's (family-scoped) display_id.

    ``include_tracking`` is passed through to :func:`build_wish_summary`
    (referrer/family person views pass ``False`` for content-only wishes).
    """
    wishes = db.query(Wish).filter(Wish.person_id == per.id, Wish.deleted_at.is_(None)).all()

    # Compute display_id scoped to the person's family
    display_id_map = compute_display_ids(db, "person", [per], scope=per.family_id)
    display_id = display_id_map.get(per.id, "0")

    return {
        "id": per.id,
        "family_id": per.family_id,
        "display_id": display_id,
        "given_name": per.given_name,
        "role": per.role,
        "age": per.age,
        "note": per.note,
        "created_at": per.created_at,
        "deleted_at": per.deleted_at,
        "wishes": [build_wish_summary(w, display_id, include_tracking=include_tracking) for w in wishes],
    }


def build_person_list_item(p: Person, *, display_id: str | None, wishes: list[Wish], include_tracking: bool = True) -> dict:
    """Build a dict suitable for ``PersonDetail`` (list views).

    Pass the pre-computed ``display_id`` and the person's wishes
    (typically from :func:`batch_load_person_wishes`); use ``[]`` for the
    soft-deleted list where wishes are not loaded. Each nested wish's
    ``display_id`` is derived from the person's display_id.

    ``include_tracking`` is passed through to :func:`build_wish_summary`
    (referrer/family person views pass ``False`` for content-only wishes).
    """
    owner_display_id = display_id if display_id is not None else "0"
    return {
        "id": p.id,
        "display_id": display_id,
        "family_id": p.family_id,
        "given_name": p.given_name,
        "role": p.role,
        "age": p.age,
        "note": p.note,
        "created_at": p.created_at,
        "deleted_at": p.deleted_at,
        "wishes": [build_wish_summary(w, owner_display_id, include_tracking=include_tracking) for w in wishes],
    }


def sync_person_wishes(
    db: Session,
    person_id: int,
    new_wishes: list[WishCreate],
    *,
    now: datetime | None = None,
) -> None:
    """Sync a person's active wishes to match *new_wishes*.

    * Wishes whose ``type`` already exists are updated in place (preserving ID / purchase tracking).
    * Wishes whose ``type`` is new are created (soft-deleted remnants of that type are hard-deleted first).
    * Active wishes whose ``type`` is no longer present are soft-deleted.

    Does **not** commit — caller owns the transaction.
    """
    if now is None:
        now = datetime.now(timezone.utc)

    active_wishes = db.query(Wish).filter(Wish.person_id == person_id, Wish.deleted_at.is_(None)).all()
    active_by_type: dict[WishType, Wish] = {w.type: w for w in active_wishes}
    new_types = {wd.type for wd in new_wishes}

    for wish_data in new_wishes:
        existing = active_by_type.get(wish_data.type)
        if existing:
            existing.description = wish_data.description
            existing.size = wish_data.size
            existing.color = wish_data.color
        else:
            # Hard-delete any soft-deleted wish of this type first (partial unique index)
            old_deleted = (
                db.query(Wish)
                .filter(
                    Wish.person_id == person_id,
                    Wish.type == wish_data.type,
                    Wish.deleted_at.isnot(None),
                )
                .first()
            )
            if old_deleted:
                db.delete(old_deleted)

            db.add(
                Wish(
                    person_id=person_id,
                    type=wish_data.type,
                    description=wish_data.description,
                    size=wish_data.size,
                    color=wish_data.color,
                )
            )

    # Soft-delete active wishes whose type is no longer in the new set
    for wtype, w in active_by_type.items():
        if wtype not in new_types:
            w.deleted_at = now


def soft_delete_person_wishes(db: Session, person_id: int, now: datetime) -> None:
    """Soft-delete all wishes belonging to a person.

    Does **not** commit — caller owns the transaction.
    """
    db.query(Wish).filter(Wish.person_id == person_id).update({Wish.deleted_at: now}, synchronize_session=False)


def restore_person_wishes(db: Session, person_id: int) -> None:
    """Restore (un-delete) all soft-deleted wishes for a person.

    Does **not** commit — caller owns the transaction.
    """
    db.query(Wish).filter(Wish.person_id == person_id).update({Wish.deleted_at: None}, synchronize_session=False)


def _family_person_ids(db: Session, family_id: int) -> list[int]:
    """All person IDs in a family, whether soft-deleted or not."""
    return [pid for (pid,) in db.query(Person.id).filter(Person.family_id == family_id).all()]


def soft_delete_family_cascade(db: Session, family_id: int, now: datetime) -> None:
    """Soft-delete a family's people, their wishes, the family wish, and its user account(s).

    Disabling the family's user(s) (mirrors ``delete_referrer``) means the
    family can no longer log in, and invalidating their refresh tokens means
    a later restore cannot silently re-activate pre-disable sessions.

    Does **not** commit — caller owns the transaction. The caller sets
    ``deleted_at`` on the loaded Family object.
    """
    person_ids = _family_person_ids(db, family_id)
    db.query(Person).filter(Person.family_id == family_id).update({Person.deleted_at: now}, synchronize_session=False)
    if person_ids:
        db.query(Wish).filter(Wish.person_id.in_(person_ids)).update({Wish.deleted_at: now}, synchronize_session=False)
    db.query(Wish).filter(Wish.family_id == family_id, Wish.type == WishType.family).update(
        {Wish.deleted_at: now}, synchronize_session=False
    )
    # Disable the family's active user account(s) so the family can no longer
    # log in (already-deleted users keep their original deleted_at).
    user_ids = [uid for (uid,) in db.query(User.id).filter(User.family_id == family_id, User.deleted_at.is_(None)).all()]
    if user_ids:
        db.query(User).filter(User.id.in_(user_ids)).update({User.deleted_at: now}, synchronize_session=False)
        # Invalidate all refresh tokens (force re-login on all devices), so a
        # later restore cannot silently re-activate pre-disable sessions.
        db.query(RefreshToken).filter(RefreshToken.user_id.in_(user_ids)).delete(synchronize_session="fetch")


def restore_family_cascade(db: Session, family_id: int) -> None:
    """Restore a family's soft-deleted people, wishes, family wish, and user account(s).

    Coarse by design (same as the people restore): brings back everything
    under the family, including rows deleted independently while the family
    was active. The user restore mirrors ``restore_referrer``: any soft-deleted
    user pointing at this family comes back, even one disabled by the family
    delete itself. Does **not** commit — caller owns the transaction. The
    caller clears ``deleted_at`` on the loaded Family object.
    """
    person_ids = _family_person_ids(db, family_id)
    db.query(Person).filter(Person.family_id == family_id).update({Person.deleted_at: None}, synchronize_session=False)
    if person_ids:
        db.query(Wish).filter(Wish.person_id.in_(person_ids)).update({Wish.deleted_at: None}, synchronize_session=False)
    db.query(Wish).filter(Wish.family_id == family_id, Wish.type == WishType.family).update(
        {Wish.deleted_at: None}, synchronize_session=False
    )
    db.query(User).filter(User.family_id == family_id, User.deleted_at.isnot(None)).update(
        {User.deleted_at: None}, synchronize_session=False
    )


def batch_load_person_counts(db: Session, family_ids: list[int], *, include_deleted: bool = False) -> dict[int, int]:
    """Load the person count for a batch of family IDs.

    By default counts active (non-deleted) persons only. With
    *include_deleted* the full roster counts regardless of deletion state —
    for the admin /deleted family list, whose cascade delete soft-deletes
    the family's people.

    Returns ``{family_id: count}`` (families with no matching persons are
    omitted; use ``.get(fid, 0)``).
    """
    if not family_ids:
        return {}
    filters = [Person.family_id.in_(family_ids)]
    if not include_deleted:
        filters.append(Person.deleted_at.is_(None))
    rows = db.query(Person.family_id, func.count(Person.id)).filter(*filters).group_by(Person.family_id).all()
    return {fid: cnt for fid, cnt in rows}


def batch_load_person_wishes(db: Session, person_ids: list[int]) -> dict[int, list[Wish]]:
    """Load all active wishes for a batch of person IDs in a single query.

    Returns ``{person_id: [Wish, ...]}``.
    """
    if not person_ids:
        return {}
    wishes = db.query(Wish).filter(Wish.person_id.in_(person_ids), Wish.deleted_at.is_(None)).all()
    result: dict[int, list[Wish]] = {pid: [] for pid in person_ids}
    for w in wishes:
        result[w.person_id].append(w)
    return result


def batch_load_family_wishes(db: Session, family_ids: list[int], *, include_deleted: bool = False) -> dict[int, str]:
    """Load the family wish description for a batch of family IDs.

    By default loads the active family wish; with *include_deleted* the
    (cascade-)soft-deleted one too — for the admin /deleted family list.

    Returns ``{family_id: description}`` (families without a matching family
    wish are omitted).
    """
    if not family_ids:
        return {}
    filters = [Wish.family_id.in_(family_ids), Wish.type == WishType.family]
    if not include_deleted:
        filters.append(Wish.deleted_at.is_(None))
    rows = db.query(Wish.family_id, Wish.description).filter(*filters).all()
    return {fid: desc for fid, desc in rows}


def attach_family_wish(db: Session, fam: Family, description: str) -> Wish:
    """Attach (or update) the family's single active ``family`` wish.

    Every family is created with its family wish in the same transaction, and
    at most one active family wish exists per family (partial unique index).
    If an active wish already exists its description is updated in place
    (preserving ID / purchase tracking); otherwise any soft-deleted remnant
    is hard-deleted first and a new wish is created.

    Does **not** commit — caller owns the transaction.
    """
    # Flush first so a just-added family has its ID for the lookups below.
    db.flush()
    wish = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family, Wish.deleted_at.is_(None)).first()
    if wish is None:
        # Hard-delete any soft-deleted remnant first (partial unique index)
        old_deleted = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family, Wish.deleted_at.isnot(None)).first()
        if old_deleted:
            db.delete(old_deleted)
        wish = Wish(family_id=fam.id, type=WishType.family, description=description)
        db.add(wish)
    else:
        wish.description = description
    return wish


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------


def check_family_person_cap(db: Session, family_id: int) -> None:
    """Raise 400 if the family has reached the person cap.

    Only active (non-deleted) persons are counted.  Admin routes bypass
    this check — call it only from self-service / referrer endpoints.
    """
    current_count = db.query(Person).filter(Person.family_id == family_id, Person.deleted_at.is_(None)).count()
    if current_count >= MAX_FAMILY_PERSONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Family person limit of {MAX_FAMILY_PERSONS} reached",
        )


# ---------------------------------------------------------------------------
# Person creation
# ---------------------------------------------------------------------------


def create_person_with_wishes(
    db: Session,
    family_id: int,
    given_name: str,
    age: int,
    wishes: list[WishCreate],
    *,
    role: PersonRole,
    note: str | None = None,
) -> Person:
    """Create a Person and their initial Wish records in a single call.

    Flushes the session so that ``person.id`` is populated.  Does **not**
    commit — caller owns the transaction.
    """
    per = Person(
        family_id=family_id,
        given_name=given_name,
        role=role,
        age=age,
        note=note,
    )
    db.add(per)
    db.flush()

    for wish_data in wishes:
        db.add(
            Wish(
                person_id=per.id,
                type=wish_data.type,
                description=wish_data.description,
                size=wish_data.size,
                color=wish_data.color,
            )
        )

    return per


# Purchase- and print-tracking fields on a wish — who is shopping,
# when/where it was bought, receipt status, org notes, and wish-card print
# state. Admin-only on person responses: referrer and family views get
# content-only wishes (donors get the content-only ``DonorWishSummary``
# instead; the purchaser view and internal print sheets use other builders
# and keep them).
WISH_TRACKING_FIELDS = ("assigned_to_id", "purchased_at", "purchased_where", "received_at", "purchaser_note", "printed_at")


def build_wish_summary(wish: Wish, owner_display_id: str, *, include_tracking: bool = True) -> dict:
    """Build a dict suitable for ``WishSummary`` with an explicit ``display_id``.

    ``WishSummary.model_validate(wish)`` on a Wish ORM object silently
    defaults ``display_id`` to None (missing attribute → field default);
    that is correct for the public/donor routes, so internal builders that
    know the owner's display id must set the field explicitly.

    Pass ``include_tracking=False`` for referrer/family person views — the
    tracking fields (:data:`WISH_TRACKING_FIELDS`) are stripped from the
    dict and serialize as ``null`` (``WishSummary`` declares them optional,
    so re-validation re-populates the defaults).
    """
    data = WishSummary.model_validate(wish).model_dump()
    data["display_id"] = wish_display_id(owner_display_id, wish.type)
    if not include_tracking:
        for field in WISH_TRACKING_FIELDS:
            data.pop(field, None)
    return data


def build_wish_detail(wish: Wish, person: Person | None, db: Session, *, display_id: str | None = None) -> dict:
    """Build a dict suitable for WishDetail, including person context.

    *person* is ``None`` for family wishes (the wish is bound to a family,
    not a person).

    ``display_id`` is the wish's presentational id in the flat view format:
    the owner's flat display id (person wish → the person's, family wish →
    the family's) plus the wish's type suffix (see
    :func:`wish_display_id`).  Pass a pre-computed ``display_id`` (from a
    batched position map) to skip the per-wish lookups.
    """
    if display_id is None:
        if person is not None:
            owner_map = compute_display_ids(db, "person", [person], scope=None)
            owner_display_id = owner_map.get(person.id, "0")
        else:
            owner_map = compute_display_ids(db, "family", [wish.family], scope=None)
            owner_display_id = owner_map.get(wish.family_id, "0")
        display_id = wish_display_id(owner_display_id, wish.type)
    return {
        "id": wish.id,
        "type": wish.type,
        "description": wish.description,
        "size": wish.size,
        "color": wish.color,
        "assigned_to_id": wish.assigned_to_id,
        "purchased_at": wish.purchased_at,
        "purchased_where": wish.purchased_where,
        "received_at": wish.received_at,
        "purchaser_note": wish.purchaser_note,
        "printed_at": wish.printed_at,
        "person_id": wish.person_id,
        "person_given_name": person.given_name if person is not None else None,
        "person_family_name": person.family.family_name if person is not None and person.family else None,
        "display_id": display_id,
    }


def build_wish_list_item(
    wish: Wish,
    person: Person | None,
    *,
    display_id: str | None = None,
    assigned_users: dict[int, User] | None = None,
    referrer_map: dict[int, Referrer] | None = None,
    sponsored_claims: dict[int, FamilyClaim] | None = None,
) -> dict:
    """Build a dict suitable for WishListSummary (flat admin list view).

    *person* is ``None`` for family wishes, which resolve their family
    directly from ``wish.family_id``; person-wishes resolve it through the
    person. The owner family's fields (name, contact, phone, address,
    verification status, bio, referrer notes, cash-only flag, wish
    approval status) come from that family; the referrer's fields (name,
    phone, pickup window) come from its referrer.

    Pass *display_id* as the pre-computed wish display id (the owner's flat
    display id + type suffix); it stays None when the caller did not
    compute it (the ``display_id`` column was not requested).

    Pass *assigned_users* as a pre-loaded {user_id: User} map to avoid N+1
    queries.  If omitted the caller is responsible for populating the
    relationship via joinedload.

    Pass *referrer_map* as a pre-loaded {referrer_id: Referrer} map covering
    the page's owner families (soft-deleted referrers excluded, so they
    display as None); omit or pass {} when the referrer columns are not
    requested.

    Pass *sponsored_claims* as a pre-loaded {owner_family_id: FamilyClaim}
    map covering the page's owner families that have an active
    (non-deleted) claim — the ``family_sponsored`` column reports that
    claim (id + commitment type) for those families' wishes, and None
    otherwise (including when the map was not loaded, i.e. the column was
    not requested): the owner family id (the person's family, or the wish's
    own family) is never missing on an active wish.
    """
    assigned_to_name: str | None = None
    if wish.assigned_to_id is not None:
        user = assigned_users.get(wish.assigned_to_id) if assigned_users is not None else wish.assigned_to
        if user is not None and user.deleted_at is None:
            assigned_to_name = user.display_name

    owner_family = person.family if person is not None else wish.family
    referrer = None
    if owner_family is not None and owner_family.referrer_id is not None and referrer_map is not None:
        referrer = referrer_map.get(owner_family.referrer_id)

    owner_family_id = person.family_id if person is not None else wish.family_id
    claim = sponsored_claims.get(owner_family_id) if owner_family_id is not None and sponsored_claims is not None else None
    family_sponsored: WishSponsorship | None = (
        WishSponsorship(claim_id=claim.id, commitment_type=claim.commitment_type) if claim is not None else None
    )

    return {
        "id": wish.id,
        "display_id": display_id,
        "type": wish.type,
        "description": wish.description,
        "size": wish.size,
        "color": wish.color,
        "person_id": wish.person_id,
        "person_given_name": person.given_name if person is not None else None,
        "person_role": person.role if person is not None else None,
        "person_age": person.age if person is not None else None,
        "person_note": person.note if person is not None else None,
        "family_id": wish.family_id if person is None else person.family_id,
        "family_name": owner_family.family_name if owner_family is not None else None,
        "family_contact_name": owner_family.contact_name if owner_family is not None else None,
        "family_phone_number": owner_family.phone_number if owner_family is not None else None,
        "family_address": owner_family.address if owner_family is not None else None,
        "family_verification_status": owner_family.verification_status if owner_family is not None else None,
        "family_bio": owner_family.bio if owner_family is not None else None,
        "family_referrer_notes": owner_family.referrer_notes if owner_family is not None else None,
        "family_cash_only": owner_family.cash_only if owner_family is not None else None,
        "family_sponsored": family_sponsored,
        "family_wish_approval_status": owner_family.wish_approval_status if owner_family is not None else None,
        "referrer_name": referrer.name if referrer is not None else None,
        "referrer_phone_number": referrer.phone_number if referrer is not None else None,
        "referrer_pickup_window": referrer.pickup_window if referrer is not None else None,
        "assigned_to_id": wish.assigned_to_id,
        "assigned_to_name": assigned_to_name,
        "purchased_at": wish.purchased_at,
        "purchased_where": wish.purchased_where,
        "received_at": wish.received_at,
        "purchaser_note": wish.purchaser_note,
        "printed_at": wish.printed_at,
        "created_at": wish.created_at,
    }


def build_family_detail(
    fam: Family,
    db: Session,
    *,
    person_count: int | None = None,
    display_id: str | None = None,
    flat_display_id: bool = False,
    include_referrer_notes: bool = False,
    include_contact_email: bool = False,
    include_delivery_method: bool = False,
    include_delivery: bool = True,
    include_claim: bool = True,
    claim_map: dict[int, FamilyClaim] | None = None,
    donor_map: dict[int, str] | None = None,
    family_wish: str | None = None,
) -> dict:
    """Build a dict suitable for FamilyDetail, including person_count, display_id, and referrer_name.

    Pass ``person_count`` to skip the query when it is already known.
    Pass ``display_id`` to skip the compute_display_ids query (for list views
    that already batch-compute IDs).
    Pass ``flat_display_id=True`` to compute the family's flat (admin)
    display ID (``{referrer_id}-{position}``) instead of the default
    referrer-scoped position (``{position}``).
    Pass ``include_referrer_notes=True`` to include the referrer_notes field
    (for referrer and admin views; omit for family self-service).
    Pass ``include_contact_email=True`` to resolve the family contact
    user's email (admin-only send-email prefill; only the admin detail
    endpoint opts in). The ``contact_email`` key is always present in the
    result — None when not resolved or when no linked user exists.
    Pass ``include_delivery_method=True`` to populate the family's free-text
    delivery method (admin views only). The key is always present; it is None
    when the caller doesn't opt in, so referrer responses that share
    FamilyDetail never carry the value.
    Pass ``include_delivery=False`` to skip the delivery-user lookup
    (for family self-service views that don't expose delivery info).
    Pass ``include_claim=False`` to skip claim lookups.
    Pass pre-loaded ``claim_map`` (family_id → FamilyClaim) and ``donor_map``
    (user_id → display_name) to avoid per-family claim queries.
    Pass ``family_wish`` to skip the wish-row lookup (for callers that
    already have the description, e.g. right after attaching it).
    """
    if family_wish is None:
        family_wish = (
            db.query(Wish.description).filter(Wish.family_id == fam.id, Wish.type == WishType.family, Wish.deleted_at.is_(None)).scalar()
        ) or ""
    if person_count is None:
        person_count = db.query(Person).filter(Person.family_id == fam.id, Person.deleted_at.is_(None)).count()

    # Compute display_id (skip if already provided)
    if display_id is None:
        scope = None if flat_display_id else fam.referrer_id
        display_id_map = compute_display_ids(db, "family", [fam], scope=scope)
        display_id = display_id_map.get(fam.id, "0")

    # Resolve referrer name
    referrer_name: str | None = None
    if fam.referrer_id is not None:
        ref = db.get(Referrer, fam.referrer_id)
        if ref is not None and ref.deleted_at is None:
            referrer_name = ref.name

    # Resolve family contact email (admin-only prefill; skip otherwise)
    contact_email: str | None = None
    if include_contact_email:
        contact_user = db.query(User).filter(User.family_id == fam.id, User.deleted_at.is_(None)).first()
        if contact_user:
            contact_email = contact_user.email

    # Resolve delivery user name (skip for self-service views)
    delivery_user_name: str | None = None
    if include_delivery and fam.delivery_user_id is not None:
        del_user = db.get(User, fam.delivery_user_id)
        if del_user is not None and del_user.deleted_at is None:
            delivery_user_name = del_user.display_name

    # Resolve active claim info
    claim_status: str | None = None
    claim_commitment_type: str | None = None
    claim_donor_name: str | None = None
    claim_id: int | None = None
    if include_claim:
        active_claim = (
            claim_map.get(fam.id)
            if claim_map is not None
            else (
                db.query(FamilyClaim)
                .filter(
                    FamilyClaim.family_id == fam.id,
                    FamilyClaim.deleted_at.is_(None),
                )
                .first()
            )
        )
        if active_claim:
            claim_status = claim_status_for(active_claim)
            claim_commitment_type = active_claim.commitment_type.value
            claim_id = active_claim.id
            donor = donor_map.get(active_claim.donor_user_id) if donor_map is not None else (db.get(User, active_claim.donor_user_id))
            if donor and (donor.deleted_at if isinstance(donor, User) else False) is None:
                claim_donor_name = donor.display_name if isinstance(donor, User) else donor

    result: dict = {
        "id": fam.id,
        "referrer_id": fam.referrer_id,
        "referrer_name": referrer_name,
        "delivery_user_id": fam.delivery_user_id if include_delivery else None,
        "delivery_user_name": delivery_user_name,
        "display_id": display_id,
        "family_name": fam.family_name,
        "bio": fam.bio,
        "address": fam.address,
        "phone_number": fam.phone_number,
        "family_wish": family_wish,
        "contact_name": fam.contact_name,
        "contact_email": contact_email,
        "verification_status": fam.verification_status,
        "deleted_at": fam.deleted_at,
        "person_count": person_count,
        "wish_approval_status": fam.wish_approval_status,
        "wish_review_requested_at": fam.wish_review_requested_at,
        "wish_rejection_reason": fam.wish_rejection_reason,
        "cash_only": fam.cash_only,
        "delivery_method": fam.delivery_method if include_delivery_method else None,
        "claim_status": claim_status,
        "claim_commitment_type": claim_commitment_type,
        "claim_donor_name": claim_donor_name,
        "claim_id": claim_id,
    }

    if include_referrer_notes:
        result["referrer_notes"] = fam.referrer_notes

    return result


@dataclass
class FamilyListContext:
    """Batch-loaded lookup maps for building a page of family list items."""

    count_map: dict[int, int]
    pos_map: dict[int, str]
    referrer_map: dict[int, str]
    contact_email_map: dict[int, str]
    delivery_user_map: dict[int, str]
    claim_map: dict[int, FamilyClaim]
    donor_map: dict[int, str]
    family_wish_map: dict[int, str]


def load_family_list_context(
    db: Session,
    families: list[Family],
    cols: "ColumnRequest | None" = None,
    *,
    scope: int | None,
    include_claim: bool = False,
    show_status_labels: bool = False,
    include_contact_email: bool = False,
    include_deleted_children: bool = False,
) -> FamilyListContext:
    """Batch-load the lookup maps needed to build a family list page.

    Only runs queries for the maps that ``cols`` indicates the client needs
    (``cols=None`` loads all maps, for endpoints without a ``columns`` param).
    ``person_count`` and ``family_wish`` are optional on FamilyDetail, so
    skipping their lookups when not requested is safe.
    ``scope`` restricts display-ID numbering to a single referrer
    (``None`` = flat admin numbering).  ``include_claim`` loads claim and
    donor names (admin views); ``show_status_labels`` gives pending/rejected
    families ``"PENDING"``/``"REJECTED"`` display IDs.
    ``include_contact_email`` loads the family contact user's email per
    family (admin send-email prefill). Gated on the kwarg *alone*, not on
    ``cols.needs(...)`` — the field is not a display column, so the client's
    ``columns`` param never contains it and the lookup would be skipped
    forever. Only the admin active list opts in; other callers (referrer
    self-service, admin deleted list) must leave it off.

    ``include_deleted_children`` makes the person_count and family_wish maps
    include soft-deleted rows (the admin /deleted family list, whose cascade
    delete soft-deletes the family's people and wish — otherwise every
    deleted row would display 0 / no wish).
    """
    if cols is None:
        cols = ColumnRequest.parse(None)

    family_ids = [f.id for f in families]

    count_map = batch_load_person_counts(db, family_ids, include_deleted=include_deleted_children) if cols.needs("person_count") else {}

    family_wish_map = (
        batch_load_family_wishes(db, family_ids, include_deleted=include_deleted_children) if cols.needs("family_wish") else {}
    )

    pos_map: dict[int, str] = {}
    if cols.needs("display_id"):
        pos_map = compute_display_ids(db, "family", families, scope, show_status_labels=show_status_labels)

    referrer_map: dict[int, str] = {}
    if cols.needs("referrer_name"):
        referrer_ids = {f.referrer_id for f in families if f.referrer_id is not None}
        if referrer_ids:
            for ref in db.query(Referrer).filter(Referrer.id.in_(referrer_ids), Referrer.deleted_at.is_(None)).all():
                referrer_map[ref.id] = ref.name

    contact_email_map: dict[int, str] = {}
    if include_contact_email and family_ids:
        for u in db.query(User).filter(User.family_id.in_(family_ids), User.deleted_at.is_(None)).all():
            contact_email_map[u.family_id] = u.email

    delivery_user_map: dict[int, str] = {}
    if cols.needs("delivery_user_name"):
        delivery_user_ids = {f.delivery_user_id for f in families if f.delivery_user_id is not None}
        if delivery_user_ids:
            for u in db.query(User).filter(User.id.in_(delivery_user_ids), User.deleted_at.is_(None)).all():
                delivery_user_map[u.id] = u.display_name

    claim_map: dict[int, FamilyClaim] = {}
    donor_map: dict[int, str] = {}
    if include_claim and cols.needs("claim_status", "claim_commitment_type", "claim_donor_name", "claim_id"):
        if family_ids:
            claims = (
                db.query(FamilyClaim)
                .filter(
                    FamilyClaim.family_id.in_(family_ids),
                    FamilyClaim.deleted_at.is_(None),
                )
                .all()
            )
            claim_map = {c.family_id: c for c in claims}
            donor_ids = {c.donor_user_id for c in claims}
            if donor_ids:
                for u in db.query(User).filter(User.id.in_(donor_ids), User.deleted_at.is_(None)).all():
                    donor_map[u.id] = u.display_name

    return FamilyListContext(
        count_map=count_map,
        pos_map=pos_map,
        referrer_map=referrer_map,
        contact_email_map=contact_email_map,
        delivery_user_map=delivery_user_map,
        claim_map=claim_map,
        donor_map=donor_map,
        family_wish_map=family_wish_map,
    )


def build_family_list_item(
    fam: Family, ctx: FamilyListContext, *, display_id: str | None = None, include_delivery_method: bool = False
) -> dict:
    """Build a dict suitable for ``FamilyDetail`` (list views).

    All ``FamilyDetail`` fields are always present (matching a full
    ``model_dump()``, including ``None`` claim fields when no claim is
    loaded) so column filtering and ``response_model_exclude_unset`` behave
    the same as when items were built as ``FamilyDetail`` instances directly.
    Pass ``display_id`` to override the context's computed display IDs
    (e.g. ``"DELETED"`` on the soft-deleted list).
    Pass ``include_delivery_method=True`` to populate the family's free-text
    delivery method — admin list views only. Unlike the other fields it has no
    lookup behind it, so the gate is a plain flag: the key stays present and is
    ``None`` when the caller doesn't opt in, keeping the referrer list (which
    shares this builder) from carrying the value.
    """
    claim = ctx.claim_map.get(fam.id)
    return {
        "id": fam.id,
        "display_id": display_id if display_id is not None else ctx.pos_map.get(fam.id),
        "family_name": fam.family_name,
        "family_wish": ctx.family_wish_map.get(fam.id, ""),
        "contact_name": fam.contact_name,
        "contact_email": ctx.contact_email_map.get(fam.id),
        "referrer_id": fam.referrer_id,
        "referrer_name": ctx.referrer_map.get(fam.referrer_id) if fam.referrer_id else None,
        "delivery_user_id": fam.delivery_user_id,
        "delivery_user_name": ctx.delivery_user_map.get(fam.delivery_user_id) if fam.delivery_user_id else None,
        "bio": fam.bio,
        "address": fam.address,
        "phone_number": fam.phone_number,
        "verification_status": fam.verification_status,
        "deleted_at": fam.deleted_at,
        "person_count": ctx.count_map.get(fam.id, 0),
        "wish_approval_status": fam.wish_approval_status,
        "wish_review_requested_at": fam.wish_review_requested_at,
        "wish_rejection_reason": fam.wish_rejection_reason,
        "cash_only": fam.cash_only,
        "referrer_notes": fam.referrer_notes,
        "delivery_method": fam.delivery_method if include_delivery_method else None,
        "claim_status": claim_status_for(claim) if claim is not None else None,
        "claim_commitment_type": claim.commitment_type.value if claim is not None else None,
        "claim_donor_name": ctx.donor_map.get(claim.donor_user_id) if claim is not None else None,
        "claim_id": claim.id if claim is not None else None,
    }


def build_family_review_summary(
    fam: Family,
    db: Session,
    *,
    person_count: int | None = None,
    referrer_map: dict[int, str] | None = None,
    display_id: str | None = None,
) -> dict:
    """Build a dict suitable for FamilyReviewList (review queue items).

    Includes referrer_name resolution.  Pass ``person_count`` to skip the
    query when it is already known.  Pass ``referrer_map`` (id → name) to
    avoid per-family referrer lookups when building a list response.  Pass
    ``display_id`` (from ``compute_display_ids``) for the presentational ID.
    """
    if person_count is None:
        person_count = db.query(Person).filter(Person.family_id == fam.id, Person.deleted_at.is_(None)).count()

    referrer_name: str | None = None
    if fam.referrer_id is not None:
        if referrer_map is not None:
            referrer_name = referrer_map.get(fam.referrer_id)
        else:
            ref = db.get(Referrer, fam.referrer_id)
            if ref is not None and ref.deleted_at is None:
                referrer_name = ref.name

    return {
        "id": fam.id,
        "display_id": display_id if display_id is not None else "0",
        "family_name": fam.family_name,
        "contact_name": fam.contact_name,
        "referrer_id": fam.referrer_id,
        "referrer_name": referrer_name,
        "person_count": person_count,
        "wish_review_requested_at": fam.wish_review_requested_at,
        "wish_rejection_reason": fam.wish_rejection_reason,
    }


def build_user_detail(
    user: User,
    db: Session,
    *,
    referrer_map: dict[int, str] | None = None,
    family_map: dict[int, str] | None = None,
) -> dict:
    """Build a dict suitable for UserDetail, including joined referrer/family names.

    Pass pre-loaded ``referrer_map`` / ``family_map`` (id → name) to avoid
    per-user queries when building a list response.
    """
    referrer_name = None
    if user.referrer_id is not None:
        if referrer_map is not None:
            referrer_name = referrer_map.get(user.referrer_id)
        else:
            ref = db.get(Referrer, user.referrer_id)
            if ref and ref.deleted_at is None:
                referrer_name = ref.name

    family_name = None
    if user.family_id is not None:
        if family_map is not None:
            family_name = family_map.get(user.family_id)
        else:
            fam = db.get(Family, user.family_id)
            if fam and fam.deleted_at is None:
                family_name = fam.family_name

    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role,
        "referrer_id": user.referrer_id,
        "family_id": user.family_id,
        "deleted_at": user.deleted_at,
        "created_at": user.created_at,
        "referrer_name": referrer_name,
        "family_name": family_name,
    }


# ---------------------------------------------------------------------------
# Packing slips
# ---------------------------------------------------------------------------


def build_packing_slips(db: Session, families: list[Family]) -> list[PackingSlipItem]:
    """Build packing-slip data for a batch of families.

    One batched pass per data type — no per-family queries:

    * Family display IDs use the unscoped flat format.
    * Person display IDs are within-family positions; position maps are
      scope-independent (ROW_NUMBER partitions by family), so a single pass
      over the whole batch yields the same positions as a per-family call,
      without a query round-trip per family.
    * Family wishes come from the families' wish rows.

    Slips come back in the grouped default order — owner referrer (families
    with no referrer first), then family id — the same order the wish-card
    sheet and the family/wish lists use, so a printed stack reads referrer by
    referrer. The caller's order never reaches the sheet (the ``family_ids``
    selection path is regrouped too), and families without active people get
    an empty ``people`` list.
    """
    if not families:
        return []

    ordered_families = sorted(families, key=lambda f: (f.referrer_id or 0, f.id))
    family_ids = [f.id for f in ordered_families]

    fam_display_map = compute_display_ids(db, "family", ordered_families, scope=None)
    family_wish_map = batch_load_family_wishes(db, family_ids)

    people = (
        db.query(Person).filter(Person.family_id.in_(family_ids), Person.deleted_at.is_(None)).order_by(Person.family_id, Person.id).all()
    )
    wishes_by_person = batch_load_person_wishes(db, [p.id for p in people])

    people_by_family: dict[int, list[Person]] = {fid: [] for fid in family_ids}
    for p in people:
        people_by_family.setdefault(p.family_id, []).append(p)

    person_display_map: dict[int, str] = {}
    if people:
        fam_pos_map, _, per_pos_map = compute_position_maps(db, "person", people, scope=None)
        person_display_map = {p.id: str(per_pos_map[p.id]) for p in people if p.id in per_pos_map and p.family_id in fam_pos_map}

    result: list[PackingSlipItem] = []
    for fam in ordered_families:
        fam_people = people_by_family.get(fam.id, [])
        result.append(
            PackingSlipItem(
                id=fam.id,
                display_id=fam_display_map.get(fam.id, "0"),
                family_wish=family_wish_map.get(fam.id, ""),
                people=[
                    PackingSlipPersonItem(
                        display_id=person_display_map.get(p.id, "0"),
                        given_name=p.given_name,
                        role=p.role,
                        age=p.age,
                        note=p.note,
                        wishes=[build_wish_summary(w, person_display_map.get(p.id, "0")) for w in wishes_by_person.get(p.id, [])],
                    )
                    for p in fam_people
                ],
            )
        )
    return result


# ---------------------------------------------------------------------------
# Wish cards (purchaser + admin assigned-gift sheets)
# ---------------------------------------------------------------------------


def resolve_wish_card_wishes(db: Session, wish_ids: str) -> list[Wish]:
    """Resolve the ``wish_ids`` wish-card parameter to a wish list.

    Comma-separated DB IDs. 422 on non-numeric input, 404 if any ID is
    deleted or does not exist (the whole request fails — none are skipped).
    An empty or whitespace-only param yields an empty list. Survivors are
    returned in the order requested, eager-loaded with ``person`` (and the
    person's ``family``) and ``family`` for ``build_wish_card_sheet``.
    """
    try:
        requested_ids = [int(x.strip()) for x in wish_ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(status_code=422, detail="wish_ids must be a comma-separated list of numbers")

    if not requested_ids:
        return []

    wishes_by_id = {
        w.id: w
        for w in (
            db.query(Wish)
            .options(joinedload(Wish.person).joinedload(Person.family), joinedload(Wish.family))
            .filter(Wish.id.in_(requested_ids))
            .all()
        )
    }
    for rid in requested_ids:
        wish = wishes_by_id.get(rid)
        if wish is None or wish.deleted_at is not None:
            raise HTTPException(status_code=404, detail=f"Wish {rid} not found or deleted")

    return [wishes_by_id[rid] for rid in requested_ids]


def build_wish_card_sheet(db: Session, wishes: list[Wish]) -> list[WishCardFamily]:
    """Build wish-card data from a batch of wishes assigned to one user.

    Groups the wishes by their owner family, in the grouped default list
    order (referrer-or-0, then family id); within a family:
    the family wish first, then people in person-id order, each person's
    wishes in type display order (practical, fun, adult) and id.

    Display IDs use the unscoped flat format (what the public wish cards
    print). Owner families or people outside the active enumeration
    (soft-deleted, unverified) degrade to ``"0"`` — the wish itself still
    appears, since it is active and assigned.

    *wishes* must be eager-loaded with ``person`` (and the person's
    ``family``) and ``family`` — the builder issues no per-wish lookups,
    only the batched display-ID passes.
    """
    if not wishes:
        return []

    # Group by owner family: person's family for person wishes, the wish's
    # own family for family wishes.
    families: dict[int, Family] = {}
    family_wishes: dict[int, list[Wish]] = {}
    person_wishes: dict[int, dict[int, list[Wish]]] = {}  # family_id -> person_id -> wishes
    for w in wishes:
        person = w.person
        fam = person.family if person is not None else w.family
        fid = fam.id if fam is not None else (w.family_id or 0)
        if fam is not None:
            families[fid] = fam
        if w.type == WishType.family:
            family_wishes.setdefault(fid, []).append(w)
        elif person is not None:
            person_wishes.setdefault(fid, {}).setdefault(person.id, []).append(w)

    # Same family-level order as the list endpoint's grouped default:
    # referrer (unassigned first), then family id.
    ordered_fam_ids = sorted(
        set(family_wishes) | set(person_wishes),
        key=lambda fid: ((families[fid].referrer_id or 0) if fid in families else 0, fid),
    )

    fam_display_map = compute_display_ids(db, "family", list(families.values()), scope=None) if families else {}

    # One person per group — the grouping loop only files wishes under a
    # non-None person, so each group's first wish carries the group's person.
    page_persons = [ws[0].person for by_person in person_wishes.values() for ws in by_person.values()]
    person_display_map = compute_display_ids(db, "person", page_persons, scope=None) if page_persons else {}

    def _card_wish(w: Wish, owner_display_id: str) -> WishCardWish:
        # Wish-card wish (content + optional purchase-tracking fields) carrying
        # its own display ID (owner's flat ID + type suffix, e.g. 3-2-1A /
        # 3-2-F) — the card prints it.
        summary = WishCardWish.model_validate(w)
        summary.display_id = wish_display_id(owner_display_id, w.type)
        return summary

    result: list[WishCardFamily] = []
    for fid in ordered_fam_ids:
        fam_display = fam_display_map.get(fid, "0")
        fam_wish = family_wishes.get(fid)
        people = []
        for pid in sorted(person_wishes.get(fid, {})):
            ws = sorted(person_wishes[fid][pid], key=lambda w: (_WISH_CARD_TYPE_ORDER.get(w.type, 3), w.id))
            person = ws[0].person
            per_display = person_display_map.get(pid, "0")
            people.append(
                WishCardPerson(
                    display_id=per_display,
                    given_name=person.given_name,
                    role=person.role,
                    age=person.age,
                    wishes=[_card_wish(w, per_display) for w in ws],
                )
            )
        result.append(
            WishCardFamily(
                display_id=fam_display,
                family_wish=_card_wish(fam_wish[0], fam_display) if fam_wish else None,
                people=people,
            )
        )
    return result


# ---------------------------------------------------------------------------
# Delivery slips
# ---------------------------------------------------------------------------


def build_delivery_slips(db: Session, families: list[Family]) -> list[DeliverySlipItem]:
    """Build delivery-slip data for a batch of families.

    One batched pass — no per-family queries:

    * Family display IDs use the unscoped flat format, so the slip matches
      the box/packing-slip labels.

    Slips come back in the grouped default order — owner referrer (families
    with no referrer first), then family id — the same order the packing slips
    use. The caller's order never reaches the sheet (the ``family_ids``
    selection path is regrouped too).
    """
    if not families:
        return []

    ordered_families = sorted(families, key=lambda f: (f.referrer_id or 0, f.id))

    fam_display_map = compute_display_ids(db, "family", ordered_families, scope=None)

    return [
        DeliverySlipItem(
            id=fam.id,
            display_id=fam_display_map.get(fam.id, "0"),
            family_name=fam.family_name,
            address=fam.address,
            contact_name=fam.contact_name,
            phone_number=fam.phone_number,
            delivery_method=fam.delivery_method,
        )
        for fam in ordered_families
    ]


# ---------------------------------------------------------------------------
# Partial update
# ---------------------------------------------------------------------------


def _resolve_sentinels(obj, update_data: dict) -> dict:
    """Resolve sentinel values in update data before they are applied.

    * ``_CLEAR`` (emitted by the ``clearable_*`` schema factories for
      ``0``/``''`` on clearable fields) passes through unchanged.
    * ``""`` on any other nullable column → ``_CLEAR`` (clear to NULL).
    * ``None`` is left as-is (means "don't change").

    Returns a new dict with resolved values. Callers can inspect the result
    to see the effective values before committing.
    """
    columns = obj.__table__.columns
    resolved: dict[str, object] = {}
    for field, value in update_data.items():
        if value is None:
            resolved[field] = None
        elif value is _CLEAR:
            resolved[field] = _CLEAR
        elif isinstance(value, str) and value == "" and field in columns and columns[field].nullable:
            resolved[field] = _CLEAR  # "" on nullable field means "clear"
        else:
            resolved[field] = value
    return resolved


def partial_update(obj, schema_model, *, exclude: set[str] | None = None):
    """Apply all explicitly-set fields from a Pydantic model to a SQLAlchemy object.

    Fields omitted by the client are excluded (via ``exclude_unset``).
    Fields sent as ``null`` are ignored (no change).
    Fields sent as ``0`` (FKs) or ``""`` (other nullable columns) clear the
    value (set to ``None``) — ``clearable_*`` schema fields arrive as the
    ``_CLEAR`` sentinel, everything else is resolved by ``_resolve_sentinels``.

    Pass ``exclude`` to skip specific fields (e.g. ``{'wishes'}``).
    """
    update_data = schema_model.model_dump(exclude_unset=True, exclude=exclude or set())
    resolved = _resolve_sentinels(obj, update_data)
    for field, value in resolved.items():
        if value is None:
            continue  # null means "don't change"
        if value is _CLEAR:
            setattr(obj, field, None)
        else:
            setattr(obj, field, value)


def apply_purchase_fields(
    wish: Wish,
    *,
    purchased_at,
    purchased_where: str | None | object,
    purchaser_note,
    received_at=None,
) -> None:
    """Apply the purchase fields shared by the mark-purchased flows.

    Applies ``purchased_at``, ``purchaser_note`` and ``received_at`` with
    the partial-update convention (None = no-op, ``_CLEAR`` = clear to
    NULL — the mark endpoints resolve an omitted ``purchased_at`` to today
    before calling), and overwrites ``purchased_where`` (``_CLEAR`` or
    None clears it).
    """
    if purchased_at is _CLEAR:
        wish.purchased_at = None
    elif purchased_at is not None:
        wish.purchased_at = purchased_at
    wish.purchased_where = None if purchased_where is _CLEAR else purchased_where
    if purchaser_note is _CLEAR:
        wish.purchaser_note = None
    elif purchaser_note is not None:
        wish.purchaser_note = purchaser_note
    if received_at is _CLEAR:
        wish.received_at = None
    elif received_at is not None:
        wish.received_at = received_at
