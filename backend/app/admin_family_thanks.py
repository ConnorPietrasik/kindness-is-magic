"""Admin routes for the family thank-you forwarding section (all require_admin).

``GET /`` — the families that have shared a thank-you: at least one photo
upload, or a non-blank ``Family.thank_you_note``. Derived live (no snapshot
table), like the donor thank-you list. Each row carries the family's
material, its resolved sponsor, and whether it still owes a forward.

The sponsor is resolved with a dict lookup keyed by family id, never an inner
join: a family can hold material with no active claim at all (its gifts were
covered by general donations, or the claim was since deleted) and those rows
are the point of the page — the admin forwards them to an address of their
own choosing.

``POST /{family_id}/forwarded`` / ``DELETE ...`` — the per-family forwarded
state (``Family.thank_you_forwarded_at``), idempotent. Freshness is *derived*
by comparing upload times against that timestamp rather than reset in code,
so a family adding a photo after a forward re-surfaces on its own.
"""

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.column_filter import column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import EmailImage, Family, FamilyClaim, User
from app.permissions import require_admin
from app.response_builders import build_family_thanks_item, get_active_or_404
from app.schemas import (
    FamilyThanksForwardedResponse,
    FamilyThanksItem,
    FamilyThanksListResponse,
    FamilyThanksPhotoRef,
    FamilyThanksSponsor,
    FamilyThanksUnforwardedSummary,
)
from app.search_sort import parse_sort_field

logger = logging.getLogger(__name__)

family_thanks_admin_router = APIRouter(
    prefix="/api/admin/family-thanks",
    tags=["admin-family-thanks"],
)

# Sortable fields for the Python-sorted list (rows are derived aggregates).
FAMILY_THANKS_SORT_FIELDS: frozenset[str] = frozenset(
    {
        "family_name",
        "display_id",
        "latest_material_at",
        "forwarded_at",
    }
)

# Sentinel so None datetimes sort to one end with a comparable key.
_EPOCH_MIN = datetime.min.replace(tzinfo=timezone.utc)


def _material_families(db: Session) -> list[Family]:
    """Active families that have shared a thank-you — a photo upload or a
    non-blank note. Oldest first; the list re-sorts in Python.

    Soft-deleted families are excluded (the standing rule): there is nothing
    to forward for a family that no longer exists.
    """
    photo_family_ids = select(EmailImage.family_id).where(EmailImage.family_id.isnot(None)).distinct().scalar_subquery()
    return (
        db.query(Family)
        .filter(
            Family.deleted_at.is_(None),
            (Family.id.in_(photo_family_ids) | (func.trim(Family.thank_you_note, " \t\n\r") != "")),
        )
        .order_by(Family.id)
        .all()
    )


def _photos_by_family(db: Session, family_ids: list[int]) -> dict[int, list[FamilyThanksPhotoRef]]:
    """The families' thank-you uploads, chronological per family (the forward
    inserts them in that order)."""
    if not family_ids:
        return {}
    rows = (
        db.query(EmailImage.id, EmailImage.family_id, EmailImage.url_token, EmailImage.created_at)
        .filter(EmailImage.family_id.in_(family_ids))
        .order_by(EmailImage.created_at, EmailImage.id)
        .all()
    )
    grouped: dict[int, list[FamilyThanksPhotoRef]] = {}
    for image_id, family_id, token, created_at in rows:
        grouped.setdefault(family_id, []).append(FamilyThanksPhotoRef(id=image_id, url_token=token, created_at=created_at))
    return grouped


def _sponsors_by_family(db: Session, family_ids: list[int]) -> dict[int, FamilyThanksSponsor]:
    """Each family's current sponsor, from its *active* claim.

    A dict lookup rather than a join, so a family with no active claim simply
    has no entry — the recipient stays null and the admin supplies one. The
    donor account is read even when soft-deleted: the address is still valid
    for a forwarded thank-you.
    """
    if not family_ids:
        return {}
    rows = (
        db.query(FamilyClaim.family_id, User.email, User.display_name)
        .join(User, User.id == FamilyClaim.donor_user_id)
        .filter(FamilyClaim.family_id.in_(family_ids), FamilyClaim.deleted_at.is_(None))
        .all()
    )
    sponsors: dict[int, FamilyThanksSponsor] = {}
    for family_id, email, display_name in rows:
        # uq_family_claims_family_active allows only one active claim per
        # family, so the first row wins and there is nothing to arbitrate.
        sponsors.setdefault(family_id, FamilyThanksSponsor(email=email, display_name=display_name))
    return sponsors


def _search_matches(item: FamilyThanksItem, pattern: str) -> bool:
    """Global search: the family name, its display ID, or the sponsor's
    email or name (plain substring on already-lowercased input)."""
    if pattern in item.family_name.lower():
        return True
    if pattern in item.display_id.lower():
        return True
    if item.sponsor is None:
        return False
    if pattern in item.sponsor.email.lower():
        return True
    return pattern in (item.sponsor.display_name or "").lower()


def _display_id_key(display_id: str) -> tuple[int, ...]:
    """Numeric hierarchy key for a flat display ID (``"3-2"`` → ``(3, 2)``),
    so multi-digit positions order numerically, not lexicographically. The
    caller keeps the un-enumerated ``"0"`` last in both directions."""
    try:
        return tuple(int(part) for part in display_id.split("-"))
    except ValueError:
        return (0,)


def _sort_key(item: FamilyThanksItem, field: str):
    if field == "family_name":
        return item.family_name.lower()
    value = getattr(item, field)
    return value if value is not None else _EPOCH_MIN


def _collect(db: Session) -> list[FamilyThanksItem]:
    families = _material_families(db)
    family_ids = [fam.id for fam in families]
    photos = _photos_by_family(db, family_ids)
    sponsors = _sponsors_by_family(db, family_ids)
    display_ids = compute_display_ids(db, "family", families, scope=None) if family_ids else {}
    return [build_family_thanks_item(fam, display_ids.get(fam.id, "0"), photos.get(fam.id, []), sponsors.get(fam.id)) for fam in families]


def _require_material_family(db: Session, family_id: int) -> Family:
    """404 when the family has no thank-you material — the mark is only
    meaningful for a row the list can show (the page offers the action per
    row)."""
    fam = get_active_or_404(db, Family, family_id, "Family not found")
    has_photos = db.query(EmailImage.id).filter(EmailImage.family_id == fam.id).first() is not None
    if not has_photos and not (fam.thank_you_note or "").strip():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This family has not shared a thank-you")
    return fam


@family_thanks_admin_router.get("", response_model=FamilyThanksListResponse, response_model_exclude_unset=True)
def list_family_thanks(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    pending: bool | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict:
    """The families that have shared a thank-you (see module docstring).

    ``pending`` narrows to the rows that still owe a forward (never forwarded,
    or material newer than the forward). The default order is the work queue:
    pending first, newest material within each group. Standard page envelope;
    ``columns`` supported.
    """
    items = _collect(db)

    if pending is not None:
        items = [item for item in items if item.pending is pending]
    if search:
        pattern = search.strip().lower()
        if pattern:
            items = [item for item in items if _search_matches(item, pattern)]

    if sort:
        field, descending = parse_sort_field(sort, FAMILY_THANKS_SORT_FIELDS, "latest_material_at", default_descending=True)
        if field == "display_id":
            items.sort(key=lambda item: _display_id_key(item.display_id), reverse=descending)
            # Stable second pass: un-enumerated ("0") last in both directions.
            items.sort(key=lambda item: item.display_id == "0")
        else:
            items.sort(key=lambda item: _sort_key(item, field), reverse=descending)
    else:
        # Stable two-pass sort: newest material first, then pending to the top.
        items.sort(key=lambda item: _sort_key(item, "latest_material_at"), reverse=True)
        items.sort(key=lambda item: not item.pending)

    total = len(items)
    start = (page - 1) * page_size
    page_items = items[start : start + page_size]

    # always_include: these fields drive the row, the forward draft, and the
    # pending badge — hiding a table column must not hollow them out.
    return column_filtered_page(
        page_items,
        columns,
        model=FamilyThanksItem,
        key="families",
        total=total,
        page=page,
        page_size=page_size,
        always_include={"display_id", "family_name", "photos", "note", "latest_material_at", "sponsor", "forwarded_at", "pending"},
    )


@family_thanks_admin_router.get("/unforwarded-summary", response_model=FamilyThanksUnforwardedSummary)
def unforwarded_summary(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyThanksUnforwardedSummary:
    """How many families owe a forward, plus the newest material — the admin
    dashboard banner. Sticky by design: it clears when the work is done, not
    when it is clicked."""
    pending = [item for item in _collect(db) if item.pending]
    times = [item.latest_material_at for item in pending if item.latest_material_at is not None]
    return FamilyThanksUnforwardedSummary(count=len(pending), newest_material_at=max(times) if times else None)


@family_thanks_admin_router.post("/{family_id}/forwarded", response_model=FamilyThanksForwardedResponse)
def mark_family_forwarded(
    family_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> FamilyThanksForwardedResponse:
    """Mark a family's thank-you forwarded — the manual mark for out-of-band
    forwarding (the page also calls this after a forward sends). Idempotent:
    re-marking refreshes the timestamp. 404 when the family has no material."""
    fam = _require_material_family(db, family_id)
    fam.thank_you_forwarded_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(fam)

    logger.info("Family %s thank-you marked forwarded by admin %s", family_id, admin.id)
    return FamilyThanksForwardedResponse(family_id=fam.id, forwarded_at=fam.thank_you_forwarded_at)


@family_thanks_admin_router.delete("/{family_id}/forwarded", response_model=FamilyThanksForwardedResponse)
def clear_family_forwarded(
    family_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> FamilyThanksForwardedResponse:
    """Clear the forwarded mark — the family re-enters the queue. Idempotent;
    clearing a family that was never marked is a no-op."""
    fam = get_active_or_404(db, Family, family_id, "Family not found")
    if fam.thank_you_forwarded_at is not None:
        fam.thank_you_forwarded_at = None
        db.commit()
        db.refresh(fam)
        logger.info("Family %s thank-you forward cleared by admin %s", family_id, admin.id)
    return FamilyThanksForwardedResponse(family_id=fam.id, forwarded_at=None)
