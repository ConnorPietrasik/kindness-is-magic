"""Purchaser self-service routes for managing assigned wishes.

All endpoints are guarded with ``require_purchaser``.
"""

import logging
import math
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, aliased, joinedload

from app.database import get_db
from app.display_ids import compute_display_ids, wish_display_id
from app.models import Family, Person, User, Wish, WishType
from app.permissions import require_purchaser
from app.response_builders import (
    apply_purchase_fields,
    build_wish_card_sheet,
    build_wish_detail,
    get_active_or_404,
    get_or_404,
    partial_update,
    resolve_wish_card_wishes,
)
from app.schemas import (
    _CLEAR,
    PurchaserWishListResponse,
    PurchaserWishSummary,
    PurchaserWishUpdate,
    WishBatchMarkPurchased,
    WishDetail,
    WishPurchaseMark,
    WishCardFamily,
)
from app.search_sort import (
    PURCHASER_WISH_SORT_FIELDS,
    WISH_DATE_RANGE_FIELDS,
    WISH_SEARCH_FIELDS,
    _utc_day_start,
    escape_like,
    wish_grouped_order,
)

logger = logging.getLogger(__name__)

purchaser_router = APIRouter(
    prefix="/api/purchaser",
    tags=["purchaser"],
)


def _wish_family(wish: Wish) -> Family | None:
    """The family a wish belongs to.

    Family wishes are bound to the family directly; person wishes
    resolve it through the person.
    """
    if wish.person_id is not None:
        return wish.person.family if wish.person else None
    return wish.family


def _build_purchaser_wish_item(wish: Wish, person: Person | None, family_display_id: str, display_id: str, db: Session) -> dict:
    """Build a dict suitable for PurchaserWishSummary.

    Reuses ``build_wish_detail`` for the shared wish+person fields,
    then swaps ``person_family_name`` for ``family_id`` (no PII).
    *person* is ``None`` for family wishes.
    Includes ``wish_approval_status`` so the frontend can gate the
    public wishlist link on ``fully_approved`` (family is already loaded
    via joinedload — no extra query), ``family_display_id`` and
    ``display_id`` (both pre-computed by the caller from batched
    position maps) for presentational display.
    """
    data = build_wish_detail(wish, person, db, display_id=display_id)
    family = _wish_family(wish)
    data["family_id"] = family.id if family is not None else wish.family_id
    data["family_display_id"] = family_display_id
    data["wish_approval_status"] = family.wish_approval_status if family is not None else None
    del data["person_family_name"]
    return data


def get_assigned_wish_or_403(db: Session, wish_id: int, user: User) -> Wish:
    """Fetch an active wish assigned to *user*, else raise 404/403."""
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")
    if wish.assigned_to_id != user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This wish is not assigned to you")
    return wish


@purchaser_router.get("/wishes")
def list_wishes(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    purchased: str | None = Query(None),
    search: str | None = Query(None),
    wish_type: WishType | None = Query(None),
    sort: str | None = Query(None),
    # Per-column text search: one optional param per text-searchable field
    # (named after the item field) — substring ILIKE with LIKE wildcards
    # escaped, ANDed together.
    description: str | None = Query(None),
    size: str | None = Query(None),
    color: str | None = Query(None),
    person_given_name: str | None = Query(None),
    purchased_where: str | None = Query(None),
    purchaser_note: str | None = Query(None),
    # Per-column date ranges: inclusive day boundaries in UTC.
    purchased_at_from: date | None = Query(None),
    purchased_at_to: date | None = Query(None),
    received_at_from: date | None = Query(None),
    received_at_to: date | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> PurchaserWishListResponse:
    """List wishes assigned to the current purchaser.

    Default order matches the admin wish list: grouped by owner family
    (referrer, family, person) with the family wish first in each family
    block, then wish type (practical, fun, adult) and wish id.

    Supports ``purchased`` filter: ``true`` (purchased only), ``false``
    (unpurchased only), ``all`` (no filter); ``search`` — case-insensitive
    match on wish description or person given name (family names are
    excluded: purchaser responses carry no family PII); and ``wish_type``
    (same values the admin endpoint accepts).

    Each text-searchable field also has its own optional param (named
    after the item field; substring, case-insensitive, LIKE wildcards
    escaped) and ``purchased_at`` / ``received_at`` each have
    ``<field>_from`` / ``<field>_to`` inclusive UTC day-boundary params;
    all of them AND with the other filters. An explicit ``sort`` naming a
    ``PURCHASER_WISH_SORT_FIELDS`` column (``-`` prefix for descending)
    orders by that single column instead, with NULLs last in both
    directions and an id tie-breaker; unknown or empty values fall back
    to the grouped default.
    """
    # Phase 1: filter query.  The explicit Person outer-join is needed for
    # the given-name search; the family joins serve the grouped default
    # order (owner family = the person's family or the wish's own family).
    direct_family = aliased(Family)
    query = (
        db.query(Wish)
        .outerjoin(Person, Wish.person_id == Person.id)
        .outerjoin(Family, Person.family_id == Family.id)
        .outerjoin(direct_family, Wish.family_id == direct_family.id)
        .filter(
            Wish.deleted_at.is_(None),
            Wish.assigned_to_id == current_user.id,
        )
    )

    if purchased is not None:
        if purchased.lower() == "true":
            query = query.filter(Wish.purchased_at.isnot(None))
        elif purchased.lower() == "false":
            query = query.filter(Wish.purchased_at.is_(None))
        # "all" means no filter
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(
            or_(
                Wish.description.ilike(pattern, escape="\\"),
                Person.given_name.ilike(pattern, escape="\\"),
            )
        )
    # Per-column text search: one optional param per text-searchable field,
    # ANDed with each other and everything above.
    for field, value in {
        "description": description,
        "size": size,
        "color": color,
        "person_given_name": person_given_name,
        "purchased_where": purchased_where,
        "purchaser_note": purchaser_note,
    }.items():
        if value is None:
            continue
        query = query.filter(WISH_SEARCH_FIELDS[field].ilike(f"%{escape_like(value)}%", escape="\\"))
    # Per-column date ranges: from = start of that UTC day (inclusive),
    # to = end of that UTC day (exclusive next-midnight bound).
    for field, (from_day, to_day) in {
        "purchased_at": (purchased_at_from, purchased_at_to),
        "received_at": (received_at_from, received_at_to),
    }.items():
        if from_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] >= _utc_day_start(from_day))
        if to_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] < _utc_day_start(to_day + timedelta(days=1)))
    if wish_type is not None:
        query = query.filter(Wish.type == wish_type)

    total = query.count()

    # An explicit ``sort`` naming a PURCHASER_WISH_SORT_FIELDS column keeps
    # the single-column order (+ id tie-breaker); unknown or empty values
    # fall back to the grouped default. NULLs sort last in both directions,
    # uniformly for every sort field. The two-phase paging below restores
    # the phase-1 order in Python, so no other changes are needed.
    field = sort[1:] if sort and sort.startswith("-") else sort
    if sort and field in PURCHASER_WISH_SORT_FIELDS:
        column = PURCHASER_WISH_SORT_FIELDS[field]
        order_by = [(column.desc() if sort.startswith("-") else column.asc()).nullslast(), Wish.id]
    else:
        order_by = wish_grouped_order(direct_family)
    wish_ids = [w.id for w in query.order_by(*order_by).offset((page - 1) * page_size).limit(page_size).all()]

    # Phase 2: re-query the page's wish IDs with joinedload to build items —
    # a join and an eagerload on the same relationship don't mix, which is
    # why the admin list uses this two-phase pattern. The re-query is
    # join-free, so the grouped page order is restored in Python.
    wishes = (
        db.query(Wish)
        .options(joinedload(Wish.person).joinedload(Person.family), joinedload(Wish.family))
        .filter(Wish.id.in_(wish_ids))
        .order_by(Wish.id)
        .all()
        if wish_ids
        else []
    )
    position = {wid: i for i, wid in enumerate(wish_ids)}
    wishes.sort(key=lambda w: position[w.id])

    # Display IDs for the families on this page (unscoped flat format —
    # same format the public wish-list page shows as its heading).
    # The family rows come from the joinedload above (no N+1); computing
    # positions issues a single ROW_NUMBER query for the page's referrers.
    page_families = list({_wish_family(w).id: _wish_family(w) for w in wishes if _wish_family(w)}.values())
    display_id_map = compute_display_ids(db, "family", page_families, scope=None)

    # Flat person display ids for person wishes (family wishes use the
    # family map above).
    page_persons = [w.person for w in wishes if w.person is not None]
    person_display_map = compute_display_ids(db, "person", page_persons, scope=None) if page_persons else {}

    def _wish_display_id(w: Wish) -> str:
        if w.person_id is not None:
            owner_display_id = person_display_map.get(w.person.id, "0") if w.person is not None else "0"
        else:
            fam = _wish_family(w)
            owner_display_id = display_id_map.get(fam.id, "0") if fam is not None else "0"
        return wish_display_id(owner_display_id, w.type)

    items = [
        PurchaserWishSummary(
            **_build_purchaser_wish_item(
                w, w.person, display_id_map.get(_wish_family(w).id if _wish_family(w) else 0, "0"), _wish_display_id(w), db
            )
        )
        for w in wishes
    ]

    logger.info("Purchaser listed wishes (page=%d, total=%d)", page, total)

    return PurchaserWishListResponse(
        wishes=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=math.ceil(total / page_size) if total else 0,
    )


@purchaser_router.get("/wish-cards")
def get_wish_cards(
    wish_ids: str | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> list[WishCardFamily]:
    """Return wish-card data for every active wish assigned to the current purchaser.

    No pagination — the sheet is meant to be printed in one go (delivery
    packing slips are the precedent). Wishes are grouped by owner family in
    the list endpoint's grouped default order; each family block leads with
    its family wish (when assigned), then people in id order with each
    person's wishes in type display order.

    ``wish_ids`` (comma-separated) restricts the sheet to the given wishes —
    each must be active and assigned to the caller (404/403, mirroring
    batch-mark-purchased); without it, every assigned wish appears.

    No family PII — only display IDs, matching the other purchaser
    responses; person given_name/role/age ride along for card rendering
    (the card prints "Son Alice" / "Age 7").
    """
    if wish_ids is not None:
        wishes = resolve_wish_card_wishes(db, wish_ids)
        for wish in wishes:
            if wish.assigned_to_id != current_user.id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Wish {wish.id} is not assigned to you")
    else:
        wishes = (
            db.query(Wish)
            .options(joinedload(Wish.person).joinedload(Person.family), joinedload(Wish.family))
            .filter(Wish.deleted_at.is_(None), Wish.assigned_to_id == current_user.id)
            .order_by(Wish.id)
            .all()
        )
    result = build_wish_card_sheet(db, wishes)
    logger.info("Purchaser listed wish cards (families=%d)", len(result))
    return result


@purchaser_router.get("/wishes/{wish_id}")
def get_wish(
    wish_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> WishDetail:
    """Get detail of a single wish assigned to the current purchaser."""
    wish = get_assigned_wish_or_403(db, wish_id, current_user)

    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None
    return WishDetail(**build_wish_detail(wish, person, db))


@purchaser_router.post("/wishes/{wish_id}/mark-purchased")
def mark_purchased(
    wish_id: int,
    body: WishPurchaseMark,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> WishDetail:
    """Mark a wish as purchased.

    Sets ``purchased_at`` (body value; omitted/null defaults to now,
    ``''`` clears), ``purchased_where``, ``purchaser_note``, and
    ``received_at``.  Does **not** change ``assigned_to_id``.
    """
    wish = get_assigned_wish_or_403(db, wish_id, current_user)

    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    # purchased_at (omitted/null → now, '' → clear), purchased_where and purchaser_note (partial-update convention)
    apply_purchase_fields(
        wish,
        purchased_at=body.purchased_at or datetime.now(timezone.utc),
        purchased_where=body.purchased_where,
        purchaser_note=body.purchaser_note,
        received_at=body.received_at,
    )

    db.commit()
    db.refresh(wish)

    logger.info("Purchaser marked wish (id=%d) as purchased", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))


@purchaser_router.post("/wishes/{wish_id}/unmark-purchased")
def unmark_purchased(
    wish_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> WishDetail:
    """Undo mark-purchased on an assigned wish (e.g. the wrong gift was clicked).

    Clears ``purchased_at``, ``purchased_where`` and ``received_at``.
    ``purchaser_note`` is preserved (it may explain why the wish was
    marked), and ``assigned_to_id`` is not changed.  400 if the wish is
    not marked purchased.
    """
    wish = get_assigned_wish_or_403(db, wish_id, current_user)

    if wish.purchased_at is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Wish is not marked as purchased")

    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    # purchaser_note=None is a no-op — the note survives the undo
    apply_purchase_fields(
        wish,
        purchased_at=_CLEAR,
        purchased_where=None,
        purchaser_note=None,
        received_at=_CLEAR,
    )

    db.commit()
    db.refresh(wish)

    logger.info("Purchaser unmarked wish (id=%d) as purchased", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))


@purchaser_router.post("/wishes/batch-mark-purchased")
def batch_mark_purchased(
    body: WishBatchMarkPurchased,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> dict:
    """Batch-mark multiple assigned wishes as purchased.

    Mirrors the single mark-purchased semantics for every selected wish:
    ``purchased_at`` from the body (omitted/null defaults to now, ``''``
    clears), ``purchased_where`` overwritten (None or ``''`` clears),
    ``received_at`` per the partial-update sentinel convention.  Does
    **not** touch ``purchaser_note`` or change ``assigned_to_id``.
    Fail-fast on any missing/soft-deleted ID or any ID not assigned to
    the caller.
    """
    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        wish = wish_map.get(wid)
        if wish is None or wish.deleted_at is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Wish {wid} not found")
        if wish.assigned_to_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Wish {wid} is not assigned to you")

    purchased_at = body.purchased_at or datetime.now(timezone.utc)
    for wid in wish_ids:
        wish = wish_map[wid]
        # purchaser_note=None is a no-op — notes are per-item
        apply_purchase_fields(
            wish,
            purchased_at=purchased_at,
            purchased_where=body.purchased_where,
            purchaser_note=None,
            received_at=body.received_at,
        )

    db.commit()

    logger.info("Purchaser batch-marked %d wishes as purchased", len(wish_ids))
    return {"marked_count": len(wish_ids)}


@purchaser_router.patch("/wishes/{wish_id}")
def update_wish(
    wish_id: int,
    body: PurchaserWishUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_purchaser),
) -> WishDetail:
    """Partially update purchaser_note and/or received_at on an assigned wish.

    Uses ``partial_update()`` with ``exclude_unset=True`` so only
    explicitly-set fields are modified.  PurchaserWishUpdate only
    exposes purchaser_note and received_at, naturally blocking other
    fields.
    """
    wish = get_assigned_wish_or_403(db, wish_id, current_user)

    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    partial_update(wish, body)
    db.commit()
    db.refresh(wish)

    logger.info("Purchaser updated wish (id=%d)", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))
