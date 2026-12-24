"""Admin routes for the thank-you-emails section (all require_admin).

* ``GET /`` — donors owed a thank-you: sponsors with a fulfilled claim, plus
  general-donation buyers, merged per lowercased email. Both populations are
  derived live (no snapshot table). Only donations on or after
  ``THANK_YOU_DONATION_CUTOFF`` count — the cutoff prunes individual
  donations; donors who gave across it appear with in-window counts only.
* ``POST /thanked`` / ``POST /unthanked`` — the per-donor thanked state
  (``DonorThank`` row), idempotent. The email rides in the body, not the
  path, so donor addresses stay out of the request logs (PII minimization).

Rows also carry ``thank_you_photos``: the family thank-you uploads of the
donor's sponsored families, so the draft composer can forward them to the
donor — plus ``thank_you_notes`` for sponsored families with a note but no
photos. Family names stay on the admin side — a donor-facing draft carries
the family's own note text, never the family name.
"""

import logging
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.column_filter import ColumnRequest, column_filtered_page
from app.display_ids import compute_display_ids
from app.config import MAX_PAGE_SIZE, THANK_YOU_DONATION_CUTOFF
from app.database import get_db
from app.models import DonorThank, EmailImage, Family, FamilyClaim, User, ZeffyPaymentRecord
from app.permissions import require_admin
from app.response_builders import build_thank_you_donor
from app.schemas import (
    ThankYouDonor,
    ThankYouDonorsResponse,
    ThankYouMarkRequest,
    ThankYouNoteRef,
    ThankYouPhotoRef,
    ThankYouThankedResponse,
)
from app.search_sort import parse_sort_field

logger = logging.getLogger(__name__)

thank_you_admin_router = APIRouter(
    prefix="/api/admin/thank-you",
    tags=["admin-thank-you"],
)

# Sortable fields for the Python-sorted donor list (rows are derived aggregates).
THANK_YOU_SORT_FIELDS: frozenset[str] = frozenset(
    {
        "email",
        "display_name",
        "claim_count",
        "general_total_cents",
        "latest_fulfilled_at",
        "latest_donation_at",
        "latest_activity_at",
        "thanked_at",
    }
)

# Sentinel so None datetimes sort to one end with a comparable key.
_EPOCH_MIN = datetime.min.replace(tzinfo=timezone.utc)


def _fulfilled_claim_rows(db: Session):
    """One row per fulfilled active claim on or after the donation cutoff:
    donor (email, display name), family (id, name), fulfillment time — oldest
    first.

    Deliberate exceptions to the soft-delete rule: the donor account and
    the family are read even when soft-deleted — the claim is the
    candidate, its donor email is still owed a thank-you, and the names
    are display data only.
    """
    return (
        db.query(
            User.email,
            User.display_name,
            Family.family_name,
            FamilyClaim.family_id,
            FamilyClaim.fulfilled_at,
        )
        .join(User, User.id == FamilyClaim.donor_user_id)
        .join(Family, Family.id == FamilyClaim.family_id)
        .filter(
            FamilyClaim.deleted_at.is_(None),
            FamilyClaim.fulfilled_at.isnot(None),
            FamilyClaim.fulfilled_at >= THANK_YOU_DONATION_CUTOFF,
        )
        .order_by(FamilyClaim.fulfilled_at, FamilyClaim.id)
        .all()
    )


def _general_donation_rows(db: Session):
    """One row per candidate general-donation payment on or after the
    donation cutoff: lowercased buyer email, buyer name, amount, Zeffy time
    — oldest first.

    Candidate = a buyer email is present, the payment id is stored on no
    live claim (same match semantics as the Zeffy reconciliation — a
    soft-deleted claim does not count), the payment is not fully refunded
    (a partial refund is still a donation), and it is within the cutoff
    window. The mirror's ``buyer_email`` is stored as received, so the
    grouping key is lowercased here.
    """
    live_payment_ids = db.query(FamilyClaim.zeffy_payment_id).filter(
        FamilyClaim.deleted_at.is_(None),
        FamilyClaim.zeffy_payment_id.isnot(None),
    )
    return (
        db.query(
            func.lower(ZeffyPaymentRecord.buyer_email),
            ZeffyPaymentRecord.buyer_name,
            ZeffyPaymentRecord.amount_cents,
            ZeffyPaymentRecord.created_at,
        )
        .filter(
            ZeffyPaymentRecord.buyer_email.isnot(None),
            ZeffyPaymentRecord.refund_status != "full",
            ZeffyPaymentRecord.payment_id.notin_(live_payment_ids),
            ZeffyPaymentRecord.created_at >= THANK_YOU_DONATION_CUTOFF,
        )
        .order_by(ZeffyPaymentRecord.created_at, ZeffyPaymentRecord.id)
        .all()
    )


def _collect_candidates(db: Session) -> dict[str, dict]:
    """Merge the two candidate populations into one dict keyed by lowercased donor
    email. The claim side runs first so the account display name takes precedence
    over the buyer name.
    """
    candidates: dict[str, dict] = {}

    def slot(email: str) -> dict:
        return candidates.setdefault(
            email,
            {
                "email": email,
                "display_name": None,
                "buyer_name": None,
                "claim_count": 0,
                "claim_family_names": [],
                "claim_family_ids": [],
                "latest_fulfilled_at": None,
                "general_payment_count": 0,
                "general_total_cents": 0,
                "latest_donation_at": None,
                "latest_activity_at": None,
            },
        )

    for email, display_name, family_name, family_id, fulfilled_at in _fulfilled_claim_rows(db):
        s = slot(email)
        s["claim_count"] += 1
        s["claim_family_names"].append(family_name)
        s["claim_family_ids"].append(family_id)
        s["latest_fulfilled_at"] = fulfilled_at
        if display_name:
            s["display_name"] = display_name

    for email, buyer_name, amount_cents, created_at in _general_donation_rows(db):
        s = slot(email)
        s["general_payment_count"] += 1
        s["general_total_cents"] += amount_cents
        s["latest_donation_at"] = created_at
        if buyer_name:
            s["buyer_name"] = buyer_name

    for s in candidates.values():
        s["display_name"] = s["display_name"] or s["buyer_name"]
        side_dates = [d for d in (s["latest_fulfilled_at"], s["latest_donation_at"]) if d is not None]
        s["latest_activity_at"] = max(side_dates) if side_dates else None
    return candidates


def _source_matches(candidate: dict, source: str | None) -> bool:
    """The ``source`` filter: a kind narrows to donors having that side;
    ``both`` requires both sides."""
    if source is None:
        return True
    has_claims = candidate["claim_count"] > 0
    has_general = candidate["general_payment_count"] > 0
    if source == "both":
        return has_claims and has_general
    return has_claims if source == "claims" else has_general


def _thanked_matches(thanks: DonorThank | None, thanked: bool | None) -> bool:
    if thanked is None:
        return True
    return (thanks is not None) is thanked


def _search_matches(candidate: dict, pattern: str) -> bool:
    """Global search: the email, the display name, or a sponsored family
    name (plain substring on already-lowercased input)."""
    if pattern in candidate["email"]:
        return True
    if (candidate["display_name"] or "").lower().find(pattern) != -1:
        return True
    return any(pattern in family_name.lower() for family_name in candidate["claim_family_names"])


def _sort_key(candidate: dict, thanks: DonorThank | None, field: str):
    if field == "display_name":
        return (candidate["display_name"] or "").lower()
    if field == "thanked_at":
        return thanks.thanked_at if thanks is not None else _EPOCH_MIN
    value = candidate[field]
    if value is None:
        return _EPOCH_MIN
    return value


def _is_current_candidate(db: Session, email: str) -> bool:
    """Whether a lowercased *email* is a current candidate — the list's own
    two candidate definitions (an active fulfilled claim on or after the
    donation cutoff on an account with this email, or a candidate
    general-donation payment within the cutoff under it), checked with
    targeted queries instead of re-running the list page's full row scans.
    The filters intentionally mirror :func:`_fulfilled_claim_rows` and
    :func:`_general_donation_rows` (cutoff included) so the mark endpoints
    can't drift from what the list shows."""
    has_claim = (
        db.query(FamilyClaim.id)
        .join(User, User.id == FamilyClaim.donor_user_id)
        .filter(
            FamilyClaim.deleted_at.is_(None),
            FamilyClaim.fulfilled_at.isnot(None),
            FamilyClaim.fulfilled_at >= THANK_YOU_DONATION_CUTOFF,
            func.lower(User.email) == email,
        )
        .first()
        is not None
    )
    if has_claim:
        return True
    live_payment_ids = db.query(FamilyClaim.zeffy_payment_id).filter(
        FamilyClaim.deleted_at.is_(None),
        FamilyClaim.zeffy_payment_id.isnot(None),
    )
    return (
        db.query(ZeffyPaymentRecord.id)
        .filter(
            func.lower(ZeffyPaymentRecord.buyer_email) == email,
            ZeffyPaymentRecord.refund_status != "full",
            ZeffyPaymentRecord.payment_id.notin_(live_payment_ids),
            ZeffyPaymentRecord.created_at >= THANK_YOU_DONATION_CUTOFF,
        )
        .first()
        is not None
    )


def _require_thank_you_candidate(db: Session, email: str) -> None:
    """404 when the email is not a current candidate — the mark is only
    meaningful for donors the list can show (the page offers the action
    per row)."""
    if not _is_current_candidate(db, email):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No thank-you donor matches this email")


@thank_you_admin_router.get("", response_model=ThankYouDonorsResponse, response_model_exclude_unset=True)
def list_thank_you_donors(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    source: Literal["claims", "general", "both"] | None = Query(None),
    thanked: bool | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict:
    """The donors owed a thank-you (see module docstring), one row per
    lowercased email.

    ``search`` matches the email, the display name, or a sponsored family
    name; ``source`` narrows to a candidate kind; ``thanked`` filters by
    the thanked state. The derived rows sort in Python via
    ``parse_sort_field`` over ``THANK_YOU_SORT_FIELDS`` (``-`` prefix for
    descending); the default is the newest activity first
    (``-latest_activity_at``), so the donors who most recently gave lead.
    Standard page envelope; ``columns`` supported.
    """
    candidates = _collect_candidates(db)

    # Thanked state for the whole population (small table — one read).
    thanks_by_email = {t.email: t for t in db.query(DonorThank).all()}
    cols = ColumnRequest.parse(columns)
    actor_ids: set[int] = set()
    if cols.needs("thanked_by_name"):
        actor_ids = {t.thanked_by for t in thanks_by_email.values() if t.thanked_by is not None}
    actor_names: dict[int, str] = {}
    if actor_ids:
        users = db.query(User).filter(User.id.in_(actor_ids), User.deleted_at.is_(None)).all()
        actor_names = {u.id: u.display_name for u in users}

    rows = [
        (candidate, thanks)
        for candidate, thanks in ((c, thanks_by_email.get(c["email"])) for c in candidates.values())
        if _source_matches(candidate, source) and _thanked_matches(thanks, thanked)
    ]
    if search:
        pattern = search.strip().lower()
        if pattern:
            rows = [(c, t) for c, t in rows if _search_matches(c, pattern)]

    field, descending = parse_sort_field(sort, THANK_YOU_SORT_FIELDS, "latest_activity_at", default_descending=True)
    rows.sort(key=lambda ct: _sort_key(ct[0], ct[1], field), reverse=descending)

    total = len(rows)
    start = (page - 1) * page_size
    page_rows = rows[start : start + page_size]

    # Family thank-you uploads for the page's sponsored families, chronological
    # per family (the draft inserts them in that order).
    family_ids = {fam_id for candidate, _ in page_rows for fam_id in candidate["claim_family_ids"]}
    photos_by_family: dict[int, list[ThankYouPhotoRef]] = {}
    notes_by_family: dict[int, ThankYouNoteRef] = {}
    if family_ids:
        photo_rows = (
            db.query(
                EmailImage.family_id,
                Family.family_name,
                EmailImage.id,
                EmailImage.url_token,
                Family.thank_you_note,
                EmailImage.created_at,
            )
            .join(Family, Family.id == EmailImage.family_id)
            .filter(EmailImage.family_id.in_(family_ids))
            .order_by(EmailImage.created_at, EmailImage.id)
            .all()
        )
        families = db.query(Family).filter(Family.id.in_(family_ids)).all()
        # Only photos and notes carry a display ID; skip the lookup when neither exists.
        display_ids = (
            compute_display_ids(db, "family", families, scope=None) if photo_rows or any(fam.thank_you_note for fam in families) else {}
        )
        for fam_id, fam_name, photo_id, token, note, created_at in photo_rows:
            photos_by_family.setdefault(fam_id, []).append(
                ThankYouPhotoRef(
                    id=photo_id,
                    url_token=token,
                    note=note,
                    family_id=fam_id,
                    family_name=fam_name,
                    display_id=display_ids.get(fam_id, "0"),
                    created_at=created_at,
                )
            )
        # Notes from families with no photos — a photo family's note rides
        # on its photo refs, so each note appears exactly once.
        notes_by_family = {
            fam.id: ThankYouNoteRef(
                family_id=fam.id,
                family_name=fam.family_name,
                note=fam.thank_you_note,
                display_id=display_ids.get(fam.id, "0"),
            )
            for fam in families
            if fam.thank_you_note and fam.id not in photos_by_family
        }

    items = [
        build_thank_you_donor(
            candidate,
            thanks,
            actor_names.get(thanks.thanked_by) if thanks is not None and thanks.thanked_by is not None else None,
            [ref for fam_id in candidate["claim_family_ids"] for ref in photos_by_family.get(fam_id, [])],
            [notes_by_family[fam_id] for fam_id in dict.fromkeys(candidate["claim_family_ids"]) if fam_id in notes_by_family],
        )
        for candidate, thanks in page_rows
    ]

    # always_include: these fields drive actions, chips, and the draft dialog —
    # hiding a table column must not hollow them out.
    return column_filtered_page(
        items,
        columns,
        model=ThankYouDonor,
        key="donors",
        total=total,
        page=page,
        page_size=page_size,
        always_include={
            "email",
            "source",
            "thanked_at",
            "display_name",
            "claim_count",
            "claim_family_names",
            "thank_you_photos",
            "thank_you_notes",
            "general_payment_count",
            "general_total_cents",
            "latest_donation_at",
        },
    )


@thank_you_admin_router.post("/thanked", response_model=ThankYouThankedResponse)
def mark_donor_thanked(
    body: ThankYouMarkRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> ThankYouThankedResponse:
    """Mark a donor thanked — the manual mark for out-of-band thanking
    (the page also calls this after a thank-you email sends). Idempotent:
    re-marking refreshes the timestamp and the actor. 404 when the email
    is not a current candidate."""
    donor_email = body.email.strip().lower()
    _require_thank_you_candidate(db, donor_email)

    thanks = db.get(DonorThank, donor_email)
    now = datetime.now(timezone.utc)
    if thanks is None:
        thanks = DonorThank(email=donor_email, thanked_at=now, thanked_by=admin.id)
        db.add(thanks)
    else:
        thanks.thanked_at = now
        thanks.thanked_by = admin.id
    db.commit()
    db.refresh(thanks)

    logger.info("Donor marked thanked by admin %s", admin.id)
    return ThankYouThankedResponse(email=thanks.email, thanked_at=thanks.thanked_at)


@thank_you_admin_router.post("/unthanked", response_model=ThankYouThankedResponse)
def unmark_donor_thanked(
    body: ThankYouMarkRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> ThankYouThankedResponse:
    """Clear the thanked mark (a correction). 404 when no row exists —
    the resubscribe endpoint's posture for a missing record."""
    donor_email = body.email.strip().lower()
    thanks = db.get(DonorThank, donor_email)
    if thanks is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This donor is not marked as thanked")

    db.delete(thanks)
    db.commit()
    logger.info("Donor unmarked thanked by admin %s", admin.id)
    return ThankYouThankedResponse(email=donor_email, thanked_at=None)
