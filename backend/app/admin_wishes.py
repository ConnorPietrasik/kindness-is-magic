"""Admin CRUD routes for Wishes.

All endpoints are guarded with ``require_admin``.
"""

import logging
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session, joinedload

from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.display_ids import compute_display_ids, wish_display_id
from app.models import (
    CommitmentType,
    Family,
    FamilyClaim,
    Person,
    Referrer,
    User,
    UserRole,
    Wish,
    WishApprovalStatus,
    WishType,
)
from app.permissions import require_admin
from app.response_builders import (
    apply_purchase_fields,
    build_wish_card_sheet,
    build_wish_detail,
    build_wish_list_item,
    get_active_or_404,
    get_or_404,
    partial_update,
    resolve_wish_card_wishes,
)
from app.schemas import (
    _CLEAR,
    AdminWishUpdate,
    WishBatchAssign,
    WishBatchMarkPurchased,
    WishBatchPrintMark,
    WishBatchReceivedMark,
    WishCardFamily,
    WishDetail,
    WishListResponse,
    WishListSummary,
    WishPurchaseMark,
)
from app.search_sort import (
    ASSIGNED_USER,
    DIRECT_FAMILY,
    WISH_DATE_RANGE_FIELDS,
    WISH_REFERRER,
    WISH_SEARCH_EXACT_FIELDS,
    WISH_SEARCH_FIELDS,
    WISH_SORT_FIELDS,
    _pacific_day_start,
    escape_like,
    family_approval_status_condition,
    owner_family_sponsored,
    pacific_today,
    wish_display_order,
    wish_global_search_terms,
    wish_grouped_order,
)

logger = logging.getLogger(__name__)

admin_wishes_router = APIRouter(
    prefix="/api/admin/wishes",
    tags=["admin-wishes"],
)


def _get_valid_wish_types_for_age(age: int) -> set[WishType]:
    """Return the set of valid wish types for a person of given age."""
    if age >= 18:
        return {WishType.adult}
    return {WishType.practical, WishType.fun}


def _validate_assign_target(db: Session, user_id: int) -> None:
    """Validate a wish-assignment target: must exist, be active, and be admin/purchaser.

    Only these two roles have a view of wishes assigned to them — the
    purchaser queue (``require_purchaser`` routes, scoped to the purchaser's
    own id) and the admin "My Assigned Gifts" page (admin wish list filtered
    by ``assigned_to_id``). Assigning to any other role or a soft-deleted
    user makes the wish invisible work.
    """
    target_user = db.get(User, user_id)
    if target_user is None:
        raise HTTPException(status_code=400, detail="Assigned user not found")
    if target_user.deleted_at is not None:
        raise HTTPException(status_code=400, detail="The assigned user has already been deleted")
    if target_user.role not in (UserRole.admin, UserRole.purchaser):
        raise HTTPException(status_code=400, detail="User is not an admin or purchaser")


@admin_wishes_router.get("", response_model_exclude_unset=True)
def list_wishes(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    family_id: int | None = Query(None),
    person_id: int | None = Query(None),
    assigned_to_id: int | None = Query(None),
    purchased: str | None = Query(None),
    printed: str | None = Query(None),
    search: str | None = Query(None),
    wish_type: WishType | None = Query(None),
    family_cash_only: bool | None = Query(None),
    family_sponsored: bool | None = Query(None),
    family_sponsored_by: int | None = Query(None),
    family_sponsorship_type: CommitmentType | None = Query(None),
    family_wish_approval_status: WishApprovalStatus | None = Query(None),
    columns: str | None = Query(None),
    sort: str | None = Query(None),
    # Per-column text search: one optional param per text-searchable field
    # (named after the item field) — substring ILIKE for free text, whole
    # (case-insensitive) value for closed vocabularies (role/age/status) —
    # ANDed together.
    description: str | None = Query(None),
    size: str | None = Query(None),
    color: str | None = Query(None),
    person_given_name: str | None = Query(None),
    person_role: str | None = Query(None),
    person_age: str | None = Query(None),
    person_note: str | None = Query(None),
    family_name: str | None = Query(None),
    family_contact_name: str | None = Query(None),
    family_phone_number: str | None = Query(None),
    family_address: str | None = Query(None),
    family_verification_status: str | None = Query(None),
    family_bio: str | None = Query(None),
    family_referrer_notes: str | None = Query(None),
    referrer_name: str | None = Query(None),
    referrer_phone_number: str | None = Query(None),
    assigned_to_name: str | None = Query(None),
    purchased_where: str | None = Query(None),
    purchaser_note: str | None = Query(None),
    # Per-column date ranges: purchased_at / received_at are pure dates
    # (inclusive calendar-day comparison); the datetime columns use
    # inclusive Pacific-day boundaries (fixed UTC-8; see _pacific_day_start
    # in search_sort).
    purchased_at_from: date | None = Query(None),
    purchased_at_to: date | None = Query(None),
    received_at_from: date | None = Query(None),
    received_at_to: date | None = Query(None),
    printed_at_from: date | None = Query(None),
    printed_at_to: date | None = Query(None),
    created_at_from: date | None = Query(None),
    created_at_to: date | None = Query(None),
    referrer_pickup_window_from: date | None = Query(None),
    referrer_pickup_window_to: date | None = Query(None),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishListResponse:
    """List active wishes with person/family context and purchase tracking.

    Person wishes resolve their family through the person; family wishes
    (``person_id`` null) are bound to the family directly, so both sources
    are outer-joined and handled by the filters and search below. The
    owner family's referrer and the assigned user are outer-joined the same
    way (soft-deleted rows join as NULL, so search/sort cannot match them).

    Besides the global ``search`` box (OR across every text-searchable
    field), each text-searchable field has its own optional param (named
    after the item field; substring for free text, whole case-insensitive
    value for the closed-vocabulary role/age/status fields) and each of the
    five date fields has ``<field>_from`` / ``<field>_to`` inclusive day
    params; all of them AND with the other filters.

    Default order groups each family's wishes together — owner family's
    referrer (unassigned families first), owner family, person — with the
    family wish first in each family block, then wish type in display order
    (practical, fun, adult) and wish id. An explicit ``sort`` naming a
    ``WISH_SORT_FIELDS`` column (``-`` prefix for descending) orders by that
    single column instead, with NULLs last in both directions. The special
    value ``display_id`` orders by the display-ID hierarchy (see
    ``wish_display_order``): the same grouping, but wishes whose owner isn't
    enumerated (owner display id ``"0"``) sort last in both directions.
    Unknown or empty values fall back to the grouped default.
    """
    # Base query: outer-join Wish → Person → Family (person's family), the
    # wish's direct family, the owner family's referrer, and the assigned
    # user — all used by the filters, search, and sort below. The
    # referrer/user joins carry their soft-delete check in the ON clause.
    query = (
        db.query(Wish)
        .outerjoin(Person, Wish.person_id == Person.id)
        .outerjoin(Family, Person.family_id == Family.id)
        .outerjoin(DIRECT_FAMILY, Wish.family_id == DIRECT_FAMILY.id)
        .outerjoin(
            WISH_REFERRER,
            and_(
                WISH_REFERRER.id == func.coalesce(Family.referrer_id, DIRECT_FAMILY.referrer_id),
                WISH_REFERRER.deleted_at.is_(None),
            ),
        )
        .outerjoin(ASSIGNED_USER, and_(Wish.assigned_to_id == ASSIGNED_USER.id, ASSIGNED_USER.deleted_at.is_(None)))
        .filter(Wish.deleted_at.is_(None))
    )

    # Filters
    if family_id is not None:
        query = query.filter(or_(Wish.family_id == family_id, Person.family_id == family_id))
    if person_id is not None:
        query = query.filter(Person.id == person_id)
    if assigned_to_id is not None:
        if assigned_to_id == 0:
            query = query.filter(Wish.assigned_to_id.is_(None))
        else:
            query = query.filter(Wish.assigned_to_id == assigned_to_id)
    if purchased is not None:
        if purchased.lower() == "true":
            query = query.filter(Wish.purchased_at.isnot(None))
        elif purchased.lower() == "false":
            query = query.filter(Wish.purchased_at.is_(None))
        # "all" means no filter
    if printed is not None:
        if printed.lower() == "true":
            query = query.filter(Wish.printed_at.isnot(None))
        elif printed.lower() == "false":
            query = query.filter(Wish.printed_at.is_(None))
        # "all" means no filter
    if search is not None:
        query = query.filter(or_(*wish_global_search_terms(search)))
    # Per-column text search: one optional param per text-searchable field,
    # ANDed with each other and everything above.
    for field, value in {
        "description": description,
        "size": size,
        "color": color,
        "person_given_name": person_given_name,
        "person_role": person_role,
        "person_age": person_age,
        "person_note": person_note,
        "family_name": family_name,
        "family_contact_name": family_contact_name,
        "family_phone_number": family_phone_number,
        "family_address": family_address,
        "family_verification_status": family_verification_status,
        "family_bio": family_bio,
        "family_referrer_notes": family_referrer_notes,
        "referrer_name": referrer_name,
        "referrer_phone_number": referrer_phone_number,
        "assigned_to_name": assigned_to_name,
        "purchased_where": purchased_where,
        "purchaser_note": purchaser_note,
    }.items():
        if value is None:
            continue
        pattern = escape_like(value)
        if field in WISH_SEARCH_EXACT_FIELDS:
            # Closed vocabulary (enum/age cast to text): whole-value match.
            query = query.filter(WISH_SEARCH_FIELDS[field].ilike(pattern, escape="\\"))
        else:
            query = query.filter(WISH_SEARCH_FIELDS[field].ilike(f"%{pattern}%", escape="\\"))
    # Per-column date ranges. purchased_at / received_at are pure dates —
    # inclusive calendar-day comparison, no timezone bucketing needed.
    for field, (from_day, to_day) in {
        "purchased_at": (purchased_at_from, purchased_at_to),
        "received_at": (received_at_from, received_at_to),
    }.items():
        if from_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] >= from_day)
        if to_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] <= to_day)
    # Datetime columns: from = start of that Pacific day (inclusive),
    # to = end of that Pacific day (exclusive next-day bound).
    for field, (from_day, to_day) in {
        "printed_at": (printed_at_from, printed_at_to),
        "created_at": (created_at_from, created_at_to),
        "referrer_pickup_window": (referrer_pickup_window_from, referrer_pickup_window_to),
    }.items():
        if from_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] >= _pacific_day_start(from_day))
        if to_day is not None:
            query = query.filter(WISH_DATE_RANGE_FIELDS[field] < _pacific_day_start(to_day + timedelta(days=1)))
    if wish_type is not None:
        query = query.filter(Wish.type == wish_type)
    # Owner-family state filters: match across both family paths (the
    # person's family or the wish's direct family), like family_id.
    if family_cash_only is not None:
        query = query.filter(or_(Family.cash_only == family_cash_only, DIRECT_FAMILY.cash_only == family_cash_only))
    # Sponsored = the owner family holds an active (non-deleted) claim; the
    # filter is opt-in (omitted = all), so the page decides the default.
    # ``family_sponsored_by`` / ``family_sponsorship_type`` narrow which
    # claim counts (donor and/or commitment type) and imply sponsored, so
    # combining them with an explicit ``family_sponsored`` is contradictory
    # (``false`` could never match, ``true`` is redundant) — reject it.
    if family_sponsored is not None and (family_sponsored_by is not None or family_sponsorship_type is not None):
        raise HTTPException(
            status_code=422,
            detail="family_sponsored cannot be combined with family_sponsored_by or family_sponsorship_type",
        )
    if family_sponsored is not None:
        sponsored = owner_family_sponsored()
        query = query.filter(sponsored if family_sponsored else ~sponsored)
    if family_sponsored_by is not None or family_sponsorship_type is not None:
        sponsored = owner_family_sponsored(donor_user_id=family_sponsored_by, commitment_type=family_sponsorship_type)
        query = query.filter(sponsored)
    if family_wish_approval_status is not None:
        query = query.filter(
            or_(
                family_approval_status_condition(Family, family_wish_approval_status),
                family_approval_status_condition(DIRECT_FAMILY, family_wish_approval_status),
            )
        )

    total = query.count()

    # An explicit ``sort`` naming a WISH_SORT_FIELDS column keeps the
    # single-column order (+ id tie-breaker); unknown or empty values fall
    # back to the grouped default. NULLs sort last in both directions,
    # uniformly for every sort field. ``display_id`` is the special
    # multi-key display-ID hierarchy order (un-enumerated owners last in
    # both directions).
    field = sort[1:] if sort and sort.startswith("-") else sort
    if field == "display_id":
        order_by = wish_display_order(DIRECT_FAMILY, descending=bool(sort and sort.startswith("-")))
    elif sort and field in WISH_SORT_FIELDS:
        column = WISH_SORT_FIELDS[field]
        order_by = [(column.desc() if sort.startswith("-") else column.asc()).nullslast(), Wish.id]
    else:
        order_by = wish_grouped_order(DIRECT_FAMILY)
    wishes = query.order_by(*order_by).offset((page - 1) * page_size).limit(page_size).all()

    # Build list items — need person/family context and assigned-to names.
    # Re-query with joinedload to avoid N+1. The re-query is join-free, so
    # the grouped default cannot be expressed in it — order by id there and
    # restore the phase-1 page order in Python.
    cols = ColumnRequest.parse(columns)
    wish_ids = [w.id for w in wishes]
    if wish_ids:
        wishes_with_context = (
            db.query(Wish)
            .options(
                joinedload(Wish.person).joinedload(Person.family),
                joinedload(Wish.family),
                joinedload(Wish.assigned_to),
            )
            .filter(Wish.id.in_(wish_ids))
            .order_by(Wish.id)
            .all()
        )
        position = {wid: i for i, wid in enumerate(wish_ids)}
        wishes_with_context.sort(key=lambda w: position[w.id])
        # Batch-collect assigned-to users for name resolution (conditional)
        assigned_users: dict[int, User] = {}
        if cols.needs("assigned_to_name"):
            assigned_user_ids = {w.assigned_to_id for w in wishes_with_context if w.assigned_to_id is not None}
            if assigned_user_ids:
                assigned_users = {u.id: u for u in db.query(User).filter(User.id.in_(assigned_user_ids)).all()}
        # Batch-collect the page's owner-family referrers (conditional;
        # soft-deleted referrers display as None)
        referrer_map: dict[int, Referrer] = {}
        if cols.needs("referrer_name", "referrer_phone_number", "referrer_pickup_window"):
            owner_referrer_ids: set[int] = set()
            for w in wishes_with_context:
                owner_family = w.person.family if w.person is not None else w.family
                if owner_family is not None and owner_family.referrer_id is not None:
                    owner_referrer_ids.add(owner_family.referrer_id)
            if owner_referrer_ids:
                referrer_map = {
                    r.id: r for r in db.query(Referrer).filter(Referrer.id.in_(owner_referrer_ids), Referrer.deleted_at.is_(None)).all()
                }
        # Batch-collect the page's active claims (conditional): owner family
        # ids holding an active (non-deleted) claim, mapped to the claim.
        # None when the column wasn't requested — the builder reports the
        # column as None (stripped from the response before it ships).
        sponsored_claims: dict[int, FamilyClaim] | None = None
        if cols.needs("family_sponsored"):
            sponsored_claims = {}
            owner_family_ids: set[int] = set()
            for w in wishes_with_context:
                fam_id = w.person.family_id if w.person is not None else w.family_id
                if fam_id is not None:
                    owner_family_ids.add(fam_id)
            if owner_family_ids:
                for c in db.query(FamilyClaim).filter(FamilyClaim.family_id.in_(owner_family_ids), FamilyClaim.deleted_at.is_(None)).all():
                    sponsored_claims[c.family_id] = c
    else:
        wishes_with_context = []
        assigned_users = {}
        referrer_map = {}
        sponsored_claims = None

    # Batch-compute wish display ids (owner's flat display id + type suffix)
    # from the joinedload query's objects — the ones items are built from.
    # Family-wish rows (person_id null) come from the family map, not the
    # person map.
    wish_display_map: dict[int, str] = {}
    if cols.needs("display_id"):
        page_persons = [w.person for w in wishes_with_context if w.person is not None]
        page_families = [w.family for w in wishes_with_context if w.person is None and w.family is not None]
        person_map = compute_display_ids(db, "person", page_persons, scope=None) if page_persons else {}
        family_map = compute_display_ids(db, "family", page_families, scope=None) if page_families else {}
        for w in wishes_with_context:
            if w.person_id is not None:
                owner_display_id = person_map.get(w.person.id, "0") if w.person is not None else "0"
            else:
                owner_display_id = family_map.get(w.family.id, "0") if w.family is not None else "0"
            wish_display_map[w.id] = wish_display_id(owner_display_id, w.type)

    items = [
        WishListSummary(
            **build_wish_list_item(
                w,
                w.person,
                display_id=wish_display_map.get(w.id),
                assigned_users=assigned_users,
                referrer_map=referrer_map,
                sponsored_claims=sponsored_claims,
            )
        )
        for w in wishes_with_context
    ]

    logger.info("Admin listed wishes (page=%d, total=%d)", page, total)

    return column_filtered_page(
        # assigned_to_id is always-include: the admin UI's overwrite-assignment
        # confirm gates count assignees from list rows, and a column-filtered-out
        # row would silently skip the gate. The display name stays conditional.
        items,
        columns,
        model=WishListSummary,
        key="wishes",
        total=total,
        page=page,
        page_size=page_size,
        always_include={"id", "assigned_to_id"},
    )


@admin_wishes_router.post("/batch-assign")
def batch_assign(
    body: WishBatchAssign,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Batch-assign multiple wishes to a user (or 0 to unassign). Fail-fast on any invalid ID."""
    # 0 is the clear-FK sentinel — unassign instead of looking up a user
    is_unassign = body.assigned_to_id == 0

    if not is_unassign:
        _validate_assign_target(db, body.assigned_to_id)

    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    # Fail-fast: check all wish IDs exist and are not deleted
    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        if wid not in wish_map:
            raise HTTPException(status_code=400, detail=f"Wish {wid} not found")
        if wish_map[wid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Wish {wid} is deleted")

    # All valid — perform the assignment. Capture the previous assignee
    # per wish: the per-wish from→to lines below (after the commit; no-op
    # re-assignments skipped) are what let you reconstruct a wish's
    # assignment history from the logs.
    previous_assignee = {wid: wish_map[wid].assigned_to_id for wid in wish_ids}
    count = 0
    for wid in wish_ids:
        wish_map[wid].assigned_to_id = None if is_unassign else body.assigned_to_id
        count += 1

    db.commit()

    to_assignee = None if is_unassign else body.assigned_to_id
    for wid in wish_ids:
        if previous_assignee[wid] == to_assignee:
            continue  # no-op re-assignment — nothing changed, nothing to audit
        logger.info(
            "Wish assignment changed",
            extra={
                "event": "wish_assigned",
                "wish_id": wid,
                "from_assignee": previous_assignee[wid],
                "to_assignee": to_assignee,
            },
        )

    logger.info(
        "Admin %s batch-assigned %d wishes to user %s",
        admin.id,
        count,
        "(unassigned)" if is_unassign else body.assigned_to_id,
    )
    return {"assigned_count": count}


@admin_wishes_router.post("/batch-mark-purchased")
def batch_mark_purchased(
    body: WishBatchMarkPurchased,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Batch-mark multiple wishes as purchased. Fail-fast on any invalid ID.

    Mirrors the single mark-purchased semantics for every selected wish:
    ``purchased_at`` from the body (omitted/null defaults to today, ``''``
    clears), ``purchased_where`` overwritten (None or ``''`` clears),
    ``received_at`` per the partial-update sentinel convention.
    ``purchaser_note`` and ``assigned_to_id`` are not touched — notes are
    per-item, and marking purchased is not an assignment change.
    """
    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    # Fail-fast: check all wish IDs exist and are not deleted
    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        if wid not in wish_map:
            raise HTTPException(status_code=400, detail=f"Wish {wid} not found")
        if wish_map[wid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Wish {wid} is deleted")

    # All valid — mark each wish. Assignment is deliberately untouched: an
    # admin marking a purchaser's gift bought is recording the purchase,
    # not taking the wish back.
    purchased_at = body.purchased_at or pacific_today()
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

    logger.info(
        "Admin batch-marked %d wishes as purchased",
        len(wish_ids),
        extra={
            "event": "wishes_purchased",
            "wish_ids": wish_ids,
            "purchased_at": purchased_at.isoformat() if isinstance(purchased_at, date) else None,
        },
    )
    return {"marked_count": len(wish_ids)}


@admin_wishes_router.post("/batch-mark-received")
def batch_mark_received(
    body: WishBatchReceivedMark,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Batch-mark multiple wishes as received (``received_at``). Fail-fast on any invalid ID.

    ``received_at`` from the body: omitted/null defaults to today (Pacific
    day), ``''`` clears. Nothing else on the wish is touched —
    ``purchased_at`` included, since a gift can be received without a
    recorded purchase (it may have come from a source other than a
    purchaser's shopping trip).
    """
    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        if wid not in wish_map:
            raise HTTPException(status_code=400, detail=f"Wish {wid} not found")
        if wish_map[wid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Wish {wid} is deleted")

    # Resolve the sentinel here rather than with `or`: _CLEAR is a truthy
    # bare object(), so `body.received_at or pacific_today()` would hand it
    # straight to the column. apply_purchase_fields is deliberately not used
    # — it overwrites purchased_where unconditionally, which would wipe the
    # purchase location off every selected wish.
    received_at = body.received_at
    if received_at is None:
        received_at = pacific_today()
    elif received_at is _CLEAR:
        received_at = None

    for wid in wish_ids:
        wish_map[wid].received_at = received_at

    db.commit()

    logger.info(
        "Admin batch-marked %d wishes as received" if received_at is not None else "Admin cleared the received date on %d wishes",
        len(wish_ids),
        extra={
            "event": "wishes_received",
            "wish_ids": wish_ids,
            "received_at": received_at.isoformat() if received_at is not None else None,
        },
    )
    return {"received_count": len(wish_ids)}


@admin_wishes_router.post("/batch-mark-printed")
def batch_mark_printed(
    body: WishBatchPrintMark,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Batch-mark multiple wishes as printed (``printed_at`` = now). Fail-fast on any invalid ID."""
    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        if wid not in wish_map:
            raise HTTPException(status_code=400, detail=f"Wish {wid} not found")
        if wish_map[wid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Wish {wid} is deleted")

    printed_at = datetime.now(timezone.utc)
    for wid in wish_ids:
        wish_map[wid].printed_at = printed_at

    db.commit()

    logger.info("Admin batch-marked %d wishes as printed", len(wish_ids))
    return {"printed_count": len(wish_ids)}


@admin_wishes_router.post("/batch-unmark-printed")
def batch_unmark_printed(
    body: WishBatchPrintMark,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Batch-clear the printed mark on multiple wishes. Fail-fast on any invalid ID.

    Clears ``printed_at`` where set (never-marked wishes are left alone);
    the count reports wishes actually cleared.
    """
    # Deduplicate so repeated IDs don't inflate the count
    seen: set[int] = set()
    wish_ids = [wid for wid in body.wish_ids if not (wid in seen or seen.add(wid))]

    wishes = db.query(Wish).filter(Wish.id.in_(wish_ids)).all()
    wish_map = {w.id: w for w in wishes}

    for wid in wish_ids:
        if wid not in wish_map:
            raise HTTPException(status_code=400, detail=f"Wish {wid} not found")
        if wish_map[wid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Wish {wid} is deleted")

    cleared = 0
    for wid in wish_ids:
        wish = wish_map[wid]
        if wish.printed_at is not None:
            wish.printed_at = None
            cleared += 1

    db.commit()

    logger.info("Admin batch-unmarked %d wishes as printed", cleared)
    return {"unprinted_count": cleared}


@admin_wishes_router.get("/wish-cards")
def get_wish_cards(
    wish_ids: str | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> list[WishCardFamily]:
    """Return wish-card data for every active wish assigned to the current admin.

    The admin's own print sheet ("My Assigned Gifts"), mirroring the
    purchaser's ``/api/purchaser/wish-cards``: no pagination — the sheet is
    meant to be printed in one go — family blocks in the grouped default
    list order, each leading with its family wish (when assigned), then
    people in id order with each person's wishes in type display order.

    ``wish_ids`` (comma-separated) instead targets the given wishes with no
    assignment filter (the Manage Wishes selection print — mirroring the
    packing slips' ``family_ids``).

    No family PII — the card prints display IDs only.
    """
    if wish_ids is not None:
        wishes = resolve_wish_card_wishes(db, wish_ids)
    else:
        wishes = (
            db.query(Wish)
            .options(joinedload(Wish.person).joinedload(Person.family), joinedload(Wish.family))
            .filter(Wish.deleted_at.is_(None), Wish.assigned_to_id == current_user.id)
            .order_by(Wish.id)
            .all()
        )
    result = build_wish_card_sheet(db, wishes)
    logger.info("Admin listed wish cards (families=%d)", len(result))
    return result


@admin_wishes_router.get("/{wish_id}")
def get_wish(
    wish_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Get a single wish with person context (null person for family wishes)."""
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")
    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None
    return WishDetail(**build_wish_detail(wish, person, db))


@admin_wishes_router.patch("/{wish_id}")
def update_wish(
    wish_id: int,
    body: AdminWishUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Partially update a wish (definition + purchase tracking fields)."""
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")
    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    # Validate type change against person age
    if body.type is not None and body.type != wish.type:
        if person is None:
            # Type is fixed per owner — family wishes can't change type
            raise HTTPException(status_code=400, detail="The type of a family wish can't be changed.")
        valid_types = _get_valid_wish_types_for_age(person.age)
        if body.type not in valid_types:
            raise HTTPException(
                status_code=400,
                detail=f"Wish type '{body.type.value}' is not valid for a person of age {person.age}",
            )

    # Validate assigned_to_id target if set
    if body.assigned_to_id is not None and body.assigned_to_id is not _CLEAR:
        _validate_assign_target(db, body.assigned_to_id)

    # Capture the pre-update state so the edit (including any assignment
    # change) is auditable: which fields actually changed, and the
    # from→to transition of the assignee.
    sent_fields = sorted(body.model_fields_set)
    previous_assignee = wish.assigned_to_id
    old_values = {field: getattr(wish, field) for field in sent_fields}

    partial_update(wish, body)
    db.commit()
    db.refresh(wish)

    changed_fields = [field for field in sent_fields if getattr(wish, field) != old_values[field]]

    if "assigned_to_id" in body.model_fields_set and body.assigned_to_id is not None and previous_assignee != wish.assigned_to_id:
        # Explicit null is a no-op (partial-update convention), and a no-op
        # send (the current value, or clearing an already-empty field)
        # changes nothing — only real from→to transitions get an audit line.
        logger.info(
            "Wish assignment changed",
            extra={
                "event": "wish_assigned",
                "wish_id": wish_id,
                "from_assignee": previous_assignee,
                "to_assignee": wish.assigned_to_id,
            },
        )

    logger.info("Admin updated wish (id=%d)", wish_id, extra={"changed_fields": changed_fields})
    return WishDetail(**build_wish_detail(wish, person, db))


@admin_wishes_router.post("/{wish_id}/mark-purchased")
def mark_purchased(
    wish_id: int,
    body: WishPurchaseMark,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Mark a wish as purchased.

    Sets purchased_at (body value; omitted/null defaults to today, ``''``
    clears), overwrites purchased_where, sets purchaser_note.
    ``assigned_to_id`` is not touched — marking a purchaser's gift bought
    is not an assignment change.
    """
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")
    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    # purchased_at (omitted/null → today, '' → clear), purchased_where and purchaser_note (partial-update convention)
    apply_purchase_fields(
        wish,
        purchased_at=body.purchased_at or pacific_today(),
        purchased_where=body.purchased_where,
        purchaser_note=body.purchaser_note,
        received_at=body.received_at,
    )

    db.commit()
    db.refresh(wish)

    logger.info("Admin marked wish (id=%d) as purchased", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))


@admin_wishes_router.post("/{wish_id}/unmark-purchased")
def unmark_purchased(
    wish_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Undo mark-purchased on any active wish (e.g. the wrong gift was clicked).

    Clears ``purchased_at``, ``purchased_where`` and ``received_at``.
    ``purchaser_note`` is preserved (it may explain why the wish was
    marked), and ``assigned_to_id`` is not changed.  400 if the wish is
    not marked purchased.
    """
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")

    if wish.purchased_at is None:
        raise HTTPException(status_code=400, detail="Wish is not marked as purchased")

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

    logger.info("Admin unmarked wish (id=%d) as purchased", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))


@admin_wishes_router.post("/{wish_id}/mark-printed")
def mark_printed(
    wish_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Mark a wish as printed (``printed_at`` = now, UTC).

    Stamps when the wish's card was printed; re-marking overwrites the
    timestamp.  Does **not** change any other field.
    """
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")
    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    wish.printed_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(wish)

    logger.info("Admin marked wish (id=%d) as printed", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))


@admin_wishes_router.post("/{wish_id}/unmark-printed")
def unmark_printed(
    wish_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> WishDetail:
    """Undo mark-printed on any active wish.

    Clears ``printed_at``.  400 if the wish is not marked printed.
    """
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")

    if wish.printed_at is None:
        raise HTTPException(status_code=400, detail="Wish is not marked as printed")

    person = get_or_404(db, Person, wish.person_id, "Person not found") if wish.person_id is not None else None

    wish.printed_at = None

    db.commit()
    db.refresh(wish)

    logger.info("Admin unmarked wish (id=%d) as printed", wish_id)
    return WishDetail(**build_wish_detail(wish, person, db))
