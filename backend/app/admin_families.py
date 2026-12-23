"""Admin CRUD routes for Families.

All endpoints are guarded with ``require_admin``.
"""

import logging
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.display_ids import apply_family_display_id_filter, compute_display_ids
from app.models import (
    Family,
    FamilyVerificationStatus,
    Referrer,
    User,
    UserRole,
    WishApprovalStatus,
    WishLockLevel,
)
from app.permissions import require_admin
from app.response_builders import (
    attach_family_wish,
    batch_load_person_counts,
    build_delivery_slips,
    build_family_detail,
    build_family_list_item,
    build_family_review_summary,
    build_packing_slips,
    get_active_or_404,
    get_or_404,
    load_family_list_context,
    partial_update,
    restore_family_cascade,
    soft_delete_family_cascade,
)
from app.schemas import (
    _CLEAR,
    AdminFamilyUpdate,
    DeliverySlipItem,
    FamilyBatchAssignDelivery,
    FamilyBatchSetDeliveryMethod,
    FamilyBatchSetDeliverySchedule,
    FamilyBatchSetHandedOff,
    FamilyCreate,
    FamilyDetail,
    FamilyDropdownItem,
    FamilyListResponse,
    FamilyReviewList,
    FamilyReviewRequest,
    PackingSlipItem,
)
from app.search_sort import (
    FAMILY_PERSON_COUNT_INCL_DELETED,
    FAMILY_SORT_FIELDS,
    FAMILY_SORT_FIELDS_DELETED,
    FAMILY_WISH_INCL_DELETED,
    DeliveryMethodFilter,
    DeliveryPersonFilter,
    DeliveryTimeFilter,
    apply_family_list_filters,
    build_sort_clause,
    family_display_order,
)

logger = logging.getLogger(__name__)


family_admin_router = APIRouter(
    prefix="/api/admin/families",
    tags=["admin-families"],
)


@family_admin_router.get("/dropdown")
def get_families_dropdown(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[FamilyDropdownItem]:
    """Return all active families as minimal {id, family_name} entries."""
    families = db.query(Family).filter(Family.deleted_at.is_(None)).order_by(Family.id).all()
    return [FamilyDropdownItem(id=f.id, family_name=f.family_name) for f in families]


@family_admin_router.get("", response_model_exclude_unset=True)
def list_families(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    referrer_id: int | None = Query(None),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    search_name: str | None = Query(None),
    search_contact: str | None = Query(None),
    search_phone: str | None = Query(None),
    search_address: str | None = Query(None),
    search_wish: str | None = Query(None),
    verification_status: FamilyVerificationStatus | None = Query(None),
    wish_approval_status: WishApprovalStatus | None = Query(None),
    min_person_count: int | None = Query(None, ge=0),
    max_person_count: int | None = Query(None, ge=0),
    cash_only: bool | None = Query(None),
    delivery_method: DeliveryMethodFilter | None = Query(None),
    delivery_person: DeliveryPersonFilter | None = Query(None),
    delivery_date_from: date | None = Query(None),
    delivery_date_to: date | None = Query(None),
    delivery_time: DeliveryTimeFilter | None = Query(None),
    handed_off: bool | None = Query(None),
    handed_off_at_from: date | None = Query(None),
    handed_off_at_to: date | None = Query(None),
    sort: str | None = Query(None),
    # Not a column: the family's display ID, filtered by a segment-aware prefix.
    display_id: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyListResponse:
    """List active (non-deleted) families with stable display IDs.

    Families are grouped by referrer (ordered by referrer_id, then id). Within
    each referrer group, families get a sequential position starting at 1, and
    the display_id is ``{referrer_id}-{position}``, or ``0-{position}`` for
    orphans. Deleting a family causes later ones in the same group to shift up
    and fill the gap. The ``referrer_id`` filter narrows the list, never the
    ID's format.

    Pending/rejected families get display_id "PENDING"/"REJECTED" so they
    don't disrupt the verified numbering.

    ``display_id`` filters by a segment-aware prefix on the rendered ID
    (``sort=display_id`` orders by the hierarchy, un-enumerated last).
    """
    # Build the base query for active families
    query = db.query(Family).filter(Family.deleted_at.is_(None))
    if referrer_id is not None:
        query = query.filter(Family.referrer_id == referrer_id)

    # Multi-field search: each active filter is ANDed together.
    # `search` uses OR across all fields; targeted params search single fields.
    query = apply_family_list_filters(
        query,
        search=search,
        search_name=search_name,
        search_contact=search_contact,
        search_phone=search_phone,
        search_address=search_address,
        search_wish=search_wish,
        verification_status=verification_status,
        wish_approval_status=wish_approval_status,
        min_person_count=min_person_count,
        max_person_count=max_person_count,
        cash_only=cash_only,
        delivery_method=delivery_method,
        delivery_person=delivery_person,
        delivery_date_from=delivery_date_from,
        delivery_date_to=delivery_date_to,
        delivery_time=delivery_time,
        handed_off=handed_off,
        handed_off_at_from=handed_off_at_from,
        handed_off_at_to=handed_off_at_to,
    )

    if display_id is not None:
        query = apply_family_display_id_filter(query, display_id)

    total = query.count()
    offset = (page - 1) * page_size

    field = sort[1:] if sort and sort.startswith("-") else sort
    if field == "display_id":
        families = (
            query.order_by(*family_display_order(descending=bool(sort and sort.startswith("-")))).offset(offset).limit(page_size).all()
        )
    else:
        sort_clause = build_sort_clause(sort, FAMILY_SORT_FIELDS, func.coalesce(Family.referrer_id, 0).asc())
        families = query.order_by(sort_clause, Family.id).offset(offset).limit(page_size).all()

    # Conditional lookups — skip queries for columns the client doesn't need
    cols = ColumnRequest.parse(columns)
    # Contact email is an unconditional send-email prefill, not a display column.
    ctx = load_family_list_context(db, families, cols, scope=None, include_claim=True, show_status_labels=True, include_contact_email=True)

    items = [
        FamilyDetail(
            **build_family_list_item(f, ctx, include_delivery_method=True, include_delivery_schedule=True, include_handed_off=True)
        )
        for f in families
    ]

    return column_filtered_page(
        items,
        columns,
        model=FamilyDetail,
        key="families",
        total=total,
        page=page,
        page_size=page_size,
        # delivery_user_id, delivery_method, and the delivery schedule are
        # always-include: the bulk overwrite confirms count assignees/methods/
        # schedules off the list rows, so a column-filtered-out row can't
        # skip the gate. handed_off_at likewise drives the row's handed-off
        # action label and dialog prefill even when its column is hidden.
        always_include={
            "id",
            "contact_email",
            "delivery_user_id",
            "delivery_method",
            "delivery_date",
            "delivery_time",
            "handed_off_at",
        },
    )


@family_admin_router.get("/deleted", response_model_exclude_unset=True)
def list_deleted_families(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    referrer_id: int | None = Query(None),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    search_name: str | None = Query(None),
    search_contact: str | None = Query(None),
    search_phone: str | None = Query(None),
    search_address: str | None = Query(None),
    search_wish: str | None = Query(None),
    verification_status: FamilyVerificationStatus | None = Query(None),
    wish_approval_status: WishApprovalStatus | None = Query(None),
    min_person_count: int | None = Query(None, ge=0),
    max_person_count: int | None = Query(None, ge=0),
    cash_only: bool | None = Query(None),
    delivery_method: DeliveryMethodFilter | None = Query(None),
    delivery_person: DeliveryPersonFilter | None = Query(None),
    delivery_date_from: date | None = Query(None),
    delivery_date_to: date | None = Query(None),
    delivery_time: DeliveryTimeFilter | None = Query(None),
    handed_off: bool | None = Query(None),
    handed_off_at_from: date | None = Query(None),
    handed_off_at_to: date | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyListResponse:
    """List soft-deleted families.

    Accepts the same search/status/count/sort params as the live list. The
    cascade delete soft-deletes a family's people and family wish, so wish
    search and the person count/sort read those rows in any state — the
    deleted view stays searchable by the family's former wish. The people
    search term matches active roster rows only, so deleted families never
    match by person name/role/note.
    """
    query = db.query(Family).filter(Family.deleted_at.isnot(None))
    if referrer_id is not None:
        query = query.filter(Family.referrer_id == referrer_id)
    query = apply_family_list_filters(
        query,
        search=search,
        search_name=search_name,
        search_contact=search_contact,
        search_phone=search_phone,
        search_address=search_address,
        search_wish=search_wish,
        verification_status=verification_status,
        wish_approval_status=wish_approval_status,
        min_person_count=min_person_count,
        max_person_count=max_person_count,
        cash_only=cash_only,
        delivery_method=delivery_method,
        delivery_person=delivery_person,
        delivery_date_from=delivery_date_from,
        delivery_date_to=delivery_date_to,
        delivery_time=delivery_time,
        handed_off=handed_off,
        handed_off_at_from=handed_off_at_from,
        handed_off_at_to=handed_off_at_to,
        wish_expr=FAMILY_WISH_INCL_DELETED,
        person_count_expr=FAMILY_PERSON_COUNT_INCL_DELETED,
    )

    total = query.count()
    offset = (page - 1) * page_size
    sort_clause = build_sort_clause(sort, FAMILY_SORT_FIELDS_DELETED, Family.deleted_at.desc())
    families = query.order_by(sort_clause, Family.id).offset(offset).limit(page_size).all()

    # Conditional lookups
    cols = ColumnRequest.parse(columns)
    ctx = load_family_list_context(db, families, cols, scope=None, include_claim=False, include_deleted_children=True)

    items = [
        FamilyDetail(
            **build_family_list_item(
                f, ctx, display_id="DELETED", include_delivery_method=True, include_delivery_schedule=True, include_handed_off=True
            )
        )
        for f in families
    ]

    return column_filtered_page(
        items, columns, model=FamilyDetail, key="families", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@family_admin_router.get("/review-queue")
def list_review_queue(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[FamilyReviewList]:
    """List families awaiting admin wish approval."""
    families = (
        db.query(Family)
        .filter(
            Family.deleted_at.is_(None),
            Family.wish_lock_level == WishLockLevel.referrer,
            Family.wish_review_requested_at.isnot(None),
        )
        .order_by(Family.wish_review_requested_at.asc())
        .all()
    )

    # Batch person counts (scoped to the queue's families)
    count_map = batch_load_person_counts(db, [f.id for f in families])

    # Batch referrer names
    referrer_ids = {f.referrer_id for f in families if f.referrer_id is not None}
    referrer_map: dict[int, str] = {}
    if referrer_ids:
        for ref in db.query(Referrer).filter(Referrer.id.in_(referrer_ids), Referrer.deleted_at.is_(None)).all():
            referrer_map[ref.id] = ref.name

    # Flat admin view — display_id is "{referrer_id_or_0}-{position}"
    display_map = compute_display_ids(db, "family", families, scope=None)

    return [
        FamilyReviewList(
            **build_family_review_summary(
                f, db, person_count=count_map.get(f.id, 0), referrer_map=referrer_map, display_id=display_map.get(f.id, "0")
            )
        )
        for f in families
    ]


def validate_delivery_target(db: Session, delivery_user_id: int) -> None:
    """Reject a delivery-assignment target: 404 when the user does not exist,
    422 when they are soft-deleted or hold another role. Shared by the
    single-family PATCH and the bulk endpoint so both reject identically."""
    delivery_user = get_or_404(db, User, delivery_user_id, "Delivery user not found")
    if delivery_user.deleted_at is not None:
        raise HTTPException(status_code=422, detail="The assigned delivery person has already been deleted")
    if delivery_user.role not in (UserRole.admin, UserRole.referrer, UserRole.purchaser, UserRole.delivery):
        raise HTTPException(status_code=422, detail="User cannot be assigned as a delivery person")


@family_admin_router.post("/batch-assign-delivery")
def batch_assign_delivery(
    body: FamilyBatchAssignDelivery,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Assign one delivery person to many families at once (0 to unassign).

    Fail-fast: every family id and the assignee are checked before anything is
    written, so an invalid batch leaves no partial assignments. Unlike the
    single-family PATCH — which lets admins edit soft-deleted families — a
    deleted family is refused here, because a delivery assignment for it is
    meaningless.
    """
    # 0 is the unassign sentinel — skip the target lookup entirely
    is_unassign = body.delivery_user_id == 0
    if not is_unassign:
        validate_delivery_target(db, body.delivery_user_id)

    # Deduplicate so repeated ids don't inflate the count
    seen: set[int] = set()
    family_ids = [fid for fid in body.family_ids if not (fid in seen or seen.add(fid))]

    families = db.query(Family).filter(Family.id.in_(family_ids)).all()
    family_map = {f.id: f for f in families}

    for fid in family_ids:
        if fid not in family_map:
            raise HTTPException(status_code=400, detail=f"Family {fid} not found")
        if family_map[fid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Family {fid} is deleted")

    # All valid — capture the previous assignee per family so the audit lines
    # below can report each change and skip the no-ops.
    previous_assignee = {fid: family_map[fid].delivery_user_id for fid in family_ids}
    for fid in family_ids:
        family_map[fid].delivery_user_id = None if is_unassign else body.delivery_user_id

    db.commit()

    to_assignee = None if is_unassign else body.delivery_user_id
    for fid in family_ids:
        if previous_assignee[fid] == to_assignee:
            continue  # no-op re-assignment — nothing changed, nothing to audit
        logger.info(
            "Family delivery assignment changed",
            extra={
                "event": "family_delivery_assigned",
                "family_id": fid,
                "from_delivery_user": previous_assignee[fid],
                "to_delivery_user": to_assignee,
            },
        )

    logger.info(
        "Admin %s batch-assigned delivery for %d families to user %s",
        admin.id,
        len(family_ids),
        "(unassigned)" if is_unassign else body.delivery_user_id,
    )
    return {"assigned_count": len(family_ids)}


@family_admin_router.post("/batch-set-delivery-method")
def batch_set_delivery_method(
    body: FamilyBatchSetDeliveryMethod,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Set one delivery method on many families at once (``null`` clears it).

    Fail-fast like ``batch-assign-delivery``: every family id is checked
    before anything is written, so an invalid batch leaves no partial
    updates. A deleted family is refused, as there.
    """
    # Deduplicate so repeated ids don't inflate the count
    seen: set[int] = set()
    family_ids = [fid for fid in body.family_ids if not (fid in seen or seen.add(fid))]

    families = db.query(Family).filter(Family.id.in_(family_ids)).all()
    family_map = {f.id: f for f in families}

    for fid in family_ids:
        if fid not in family_map:
            raise HTTPException(status_code=400, detail=f"Family {fid} not found")
        if family_map[fid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Family {fid} is deleted")

    previous_method = {fid: family_map[fid].delivery_method for fid in family_ids}
    for fid in family_ids:
        family_map[fid].delivery_method = body.delivery_method

    db.commit()

    for fid in family_ids:
        if previous_method[fid] == body.delivery_method:
            continue  # no-op — nothing changed, nothing to audit
        logger.info(
            "Family delivery method changed",
            extra={
                "event": "family_delivery_method_changed",
                "family_id": fid,
                "from_delivery_method": previous_method[fid].value if previous_method[fid] is not None else None,
                "to_delivery_method": body.delivery_method.value if body.delivery_method is not None else None,
            },
        )

    logger.info(
        "Admin %s batch-set delivery method for %d families to %s",
        admin.id,
        len(family_ids),
        "(cleared)" if body.delivery_method is None else body.delivery_method.value,
    )
    return {"updated_count": len(family_ids)}


@family_admin_router.post("/batch-set-delivery-schedule")
def batch_set_delivery_schedule(
    body: FamilyBatchSetDeliverySchedule,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Set one delivery schedule (date and time) on many families at once.

    ``null`` clears each field, so both ``null`` clears the whole schedule.
    Fail-fast like ``batch-set-delivery-method``: every family id is checked
    before anything is written, so an invalid batch leaves no partial
    updates. A deleted family is refused, as there.
    """
    # Deduplicate so repeated ids don't inflate the count
    seen: set[int] = set()
    family_ids = [fid for fid in body.family_ids if not (fid in seen or seen.add(fid))]

    families = db.query(Family).filter(Family.id.in_(family_ids)).all()
    family_map = {f.id: f for f in families}

    for fid in family_ids:
        if fid not in family_map:
            raise HTTPException(status_code=400, detail=f"Family {fid} not found")
        if family_map[fid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Family {fid} is deleted")

    previous_schedule = {fid: (family_map[fid].delivery_date, family_map[fid].delivery_time) for fid in family_ids}
    for fid in family_ids:
        family_map[fid].delivery_date = body.delivery_date
        family_map[fid].delivery_time = body.delivery_time

    db.commit()

    for fid in family_ids:
        if previous_schedule[fid] == (body.delivery_date, body.delivery_time):
            continue  # no-op — nothing changed, nothing to audit
        logger.info(
            "Family delivery schedule changed",
            extra={
                "event": "family_delivery_schedule_changed",
                "family_id": fid,
                "from_delivery_date": previous_schedule[fid][0].isoformat() if previous_schedule[fid][0] is not None else None,
                "to_delivery_date": body.delivery_date.isoformat() if body.delivery_date is not None else None,
                "from_delivery_time": previous_schedule[fid][1].value if previous_schedule[fid][1] is not None else None,
                "to_delivery_time": body.delivery_time.value if body.delivery_time is not None else None,
            },
        )

    logger.info(
        "Admin %s batch-set delivery schedule for %d families to %s %s",
        admin.id,
        len(family_ids),
        body.delivery_date.isoformat() if body.delivery_date is not None else "(no date)",
        body.delivery_time.value if body.delivery_time is not None else "(no time)",
    )
    return {"updated_count": len(family_ids)}


@family_admin_router.post("/batch-set-handed-off")
def batch_set_handed_off(
    body: FamilyBatchSetHandedOff,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """Set one handed-off time on many families at once (``null`` clears it).

    Fail-fast like ``batch-set-delivery-schedule``: every family id is checked
    before anything is written, so an invalid batch leaves no partial
    updates. A deleted family is refused, as there.
    """
    # Deduplicate so repeated ids don't inflate the count
    seen: set[int] = set()
    family_ids = [fid for fid in body.family_ids if not (fid in seen or seen.add(fid))]

    families = db.query(Family).filter(Family.id.in_(family_ids)).all()
    family_map = {f.id: f for f in families}

    for fid in family_ids:
        if fid not in family_map:
            raise HTTPException(status_code=400, detail=f"Family {fid} not found")
        if family_map[fid].deleted_at is not None:
            raise HTTPException(status_code=400, detail=f"Family {fid} is deleted")

    previous_handed_off = {fid: family_map[fid].handed_off_at for fid in family_ids}
    for fid in family_ids:
        family_map[fid].handed_off_at = body.handed_off_at

    db.commit()

    for fid in family_ids:
        if previous_handed_off[fid] == body.handed_off_at:
            continue  # no-op — nothing changed, nothing to audit
        logger.info(
            "Family handed off changed",
            extra={
                "event": "family_handed_off_changed",
                "family_id": fid,
                "from_handed_off_at": previous_handed_off[fid].isoformat() if previous_handed_off[fid] is not None else None,
                "to_handed_off_at": body.handed_off_at.isoformat() if body.handed_off_at is not None else None,
            },
        )

    logger.info(
        "Admin %s batch-set handed-off time for %d families to %s",
        admin.id,
        len(family_ids),
        "(cleared)" if body.handed_off_at is None else body.handed_off_at.isoformat(),
    )
    return {"updated_count": len(family_ids)}


# Packing slips and delivery slips (must be defined BEFORE /{fam_id} to
# avoid path collision)


def resolve_slip_families_by_ids(db: Session, family_ids: str) -> list[Family]:
    """Resolve the ``family_ids`` slip parameter to a family list.

    Comma-separated DB IDs. 422 on non-numeric input, 404 if any ID is
    deleted or does not exist (the whole request fails — none are skipped).
    Survivors are filtered to verified only, in the order requested — the
    slip builders regroup that list by referrer, so the requested order does
    not reach the printed sheet. An empty or whitespace-only param yields an
    empty list.
    """
    try:
        requested_ids = [int(x.strip()) for x in family_ids.split(",") if x.strip()]
    except ValueError:
        raise HTTPException(status_code=422, detail="family_ids must be a comma-separated list of numbers")

    if not requested_ids:
        return []

    families_by_id = {f.id: f for f in db.query(Family).filter(Family.id.in_(requested_ids)).all()}
    for rid in requested_ids:
        fam = families_by_id.get(rid)
        if fam is None or fam.deleted_at is not None:
            raise HTTPException(status_code=404, detail=f"Family {rid} not found or deleted")

    # Filter to verified only (among the requested)
    return [families_by_id[rid] for rid in requested_ids if families_by_id[rid].verification_status == FamilyVerificationStatus.verified]


@family_admin_router.get("/packing-slips")
def get_packing_slips(
    family_ids: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[PackingSlipItem]:
    """Return packing-slip data for families with admin-locked wishes.

    * No ``family_ids`` param → all verified, non-deleted families where
      ``wish_lock_level == admin``.
    * With ``family_ids`` → only the specified families (404 for any ID that
      is deleted or does not exist).

    Slips come back grouped by referrer (families with no referrer first),
    then family id, whichever path was taken.
    """
    # --- Resolve families --------------------------------------------------- #
    if family_ids is not None:
        families = resolve_slip_families_by_ids(db, family_ids)
    else:
        # Default: all admin-locked, verified, non-deleted families
        families = (
            db.query(Family)
            .filter(
                Family.deleted_at.is_(None),
                Family.verification_status == FamilyVerificationStatus.verified,
                Family.wish_lock_level == WishLockLevel.admin,
            )
            .all()
        )

    return build_packing_slips(db, families)


@family_admin_router.get("/delivery-slips")
def get_delivery_slips(
    family_ids: str | None = Query(None),
    scope: str = Query("all"),
    delivery_user_id: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[DeliverySlipItem]:
    """Return delivery-slip data for verified, non-deleted families.

    * With ``family_ids`` → only the specified families (takes precedence over
      scope; 404 for any ID that is deleted or does not exist).
    * Without it, ``scope`` narrows the population: ``all`` (default) |
      ``assigned`` | ``unassigned``.
    * ``delivery_user_id`` adds an equality filter on top of scope (422 on
      non-numeric input; an empty value is treated as absent).

    Slips come back grouped by referrer (families with no referrer first),
    then family id, whichever path was taken.
    """
    # --- Resolve families --------------------------------------------------- #
    if family_ids is not None:
        families = resolve_slip_families_by_ids(db, family_ids)
    else:
        if scope not in ("all", "assigned", "unassigned"):
            raise HTTPException(status_code=422, detail="scope must be one of: all, assigned, unassigned")

        filters = [
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
        ]
        if scope == "assigned":
            filters.append(Family.delivery_user_id.isnot(None))
        elif scope == "unassigned":
            filters.append(Family.delivery_user_id.is_(None))

        if delivery_user_id is not None and delivery_user_id.strip():
            try:
                user_id = int(delivery_user_id.strip())
            except ValueError:
                raise HTTPException(status_code=422, detail="delivery_user_id must be a number")
            get_active_or_404(db, User, user_id, "Delivery user not found")
            filters.append(Family.delivery_user_id == user_id)

        families = db.query(Family).filter(*filters).all()

    return build_delivery_slips(db, families)


@family_admin_router.get("/{fam_id}")
def get_family(
    fam_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    fam = get_active_or_404(db, Family, fam_id, "Family not found")
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_contact_email=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.post("", status_code=201)
def create_family(
    body: FamilyCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    # Validate referrer exists if provided
    if body.referrer_id is not None:
        get_or_404(db, Referrer, body.referrer_id, "Referrer not found")

    fam = Family(
        referrer_id=body.referrer_id,
        family_name=body.family_name,
        contact_name=body.contact_name,
        bio=body.bio,
        address=body.address,
        phone_number=body.phone_number,
        cash_only=body.cash_only,
        delivery_method=body.delivery_method,
        delivery_date=body.delivery_date,
        delivery_time=body.delivery_time,
        handed_off_at=body.handed_off_at,
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    # Family wish is a wish row, created in the same transaction
    attach_family_wish(db, fam, body.family_wish)
    db.commit()
    db.refresh(fam)
    logger.info("Admin created family '%s' (id=%s)", fam.family_name, fam.id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.patch("/{fam_id}")
def update_family(
    fam_id: int,
    body: AdminFamilyUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    # Intentionally uses get_or_404 (not get_active_or_404) so admins can modify or restore soft-deleted families.
    fam = get_or_404(db, Family, fam_id, "Family not found")
    # Validate referrer exists if referrer_id is being changed
    # (0 arrives as the _CLEAR sentinel — clearing skips target validation)
    if body.referrer_id is not None and body.referrer_id is not _CLEAR:
        get_or_404(db, Referrer, body.referrer_id, "Referrer not found")
    # Validate delivery_user_id if being changed (0 arrives as _CLEAR — skip)
    if body.delivery_user_id is not None and body.delivery_user_id is not _CLEAR:
        validate_delivery_target(db, body.delivery_user_id)
    previous_delivery_user = fam.delivery_user_id
    previous_delivery_method = fam.delivery_method
    previous_delivery_date = fam.delivery_date
    previous_delivery_time = fam.delivery_time
    previous_handed_off_at = fam.handed_off_at
    partial_update(fam, body, exclude={"family_wish"})
    if body.family_wish is not None:
        attach_family_wish(db, fam, body.family_wish)
    db.commit()
    db.refresh(fam)
    if body.delivery_user_id is not None:
        new_delivery_user = None if body.delivery_user_id is _CLEAR else body.delivery_user_id
        if previous_delivery_user != new_delivery_user:
            logger.info(
                "Family delivery assignment changed",
                extra={
                    "event": "family_delivery_assigned",
                    "family_id": fam_id,
                    "from_delivery_user": previous_delivery_user,
                    "to_delivery_user": new_delivery_user,
                },
            )
    if body.delivery_method is not None:
        new_delivery_method = None if body.delivery_method is _CLEAR else body.delivery_method
        if previous_delivery_method != new_delivery_method:
            logger.info(
                "Family delivery method changed",
                extra={
                    "event": "family_delivery_method_changed",
                    "family_id": fam_id,
                    "from_delivery_method": previous_delivery_method.value if previous_delivery_method is not None else None,
                    "to_delivery_method": new_delivery_method.value if new_delivery_method is not None else None,
                },
            )
    if body.delivery_date is not None or body.delivery_time is not None:
        new_delivery_date = None if body.delivery_date is _CLEAR else body.delivery_date
        new_delivery_time = None if body.delivery_time is _CLEAR else body.delivery_time
        # An unset field keeps its previous value; only an explicit send changes it.
        if body.delivery_date is None:
            new_delivery_date = previous_delivery_date
        if body.delivery_time is None:
            new_delivery_time = previous_delivery_time
        if (previous_delivery_date, previous_delivery_time) != (new_delivery_date, new_delivery_time):
            logger.info(
                "Family delivery schedule changed",
                extra={
                    "event": "family_delivery_schedule_changed",
                    "family_id": fam_id,
                    "from_delivery_date": previous_delivery_date.isoformat() if previous_delivery_date is not None else None,
                    "to_delivery_date": new_delivery_date.isoformat() if new_delivery_date is not None else None,
                    "from_delivery_time": previous_delivery_time.value if previous_delivery_time is not None else None,
                    "to_delivery_time": new_delivery_time.value if new_delivery_time is not None else None,
                },
            )
    if body.handed_off_at is not None:
        new_handed_off_at = None if body.handed_off_at is _CLEAR else body.handed_off_at
        if previous_handed_off_at != new_handed_off_at:
            logger.info(
                "Family handed off changed",
                extra={
                    "event": "family_handed_off_changed",
                    "family_id": fam_id,
                    "from_handed_off_at": previous_handed_off_at.isoformat() if previous_handed_off_at is not None else None,
                    "to_handed_off_at": new_handed_off_at.isoformat() if new_handed_off_at is not None else None,
                },
            )
    logger.info("Admin updated family (id=%s)", fam_id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.post("/{fam_id}/restore", status_code=200)
def restore_family(
    fam_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    fam = get_or_404(db, Family, fam_id, "Family not found")
    if fam.deleted_at is None:
        raise HTTPException(status_code=400, detail="Family hasn't been deleted")
    # Restore the family, all its soft-deleted people, wishes, and user
    # account(s) (restore_family_cascade re-enables the family's login)
    fam.deleted_at = None
    restore_family_cascade(db, fam_id)
    db.commit()
    db.refresh(fam)
    logger.info("Admin restored family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.delete("/{fam_id}", status_code=204)
def delete_family(
    fam_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    fam = get_active_or_404(db, Family, fam_id, "Family not found")
    # Cascade soft-delete people and wishes; disable the family's user accounts
    # (mirrors the referrer delete).
    now = datetime.now(timezone.utc)
    soft_delete_family_cascade(db, fam_id, now)
    fam.deleted_at = now
    db.commit()
    logger.info("Admin soft-deleted family '%s' (id=%s)", fam.family_name, fam_id)
    return Response(status_code=204)


# Admin — Wish Approval Review


@family_admin_router.post("/{fam_id}/approve-wishes")
def admin_approve_wishes(
    fam_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    """Admin fully approves wishes — family moves to admin lock (visible to donors).

    Accepts families at any lock level except ``admin`` (already fully approved).
    This lets admins skip the normal review flow and make a family's wishes
    donor-visible immediately.
    """
    fam = get_active_or_404(db, Family, fam_id, "Family not found")

    if fam.wish_lock_level == WishLockLevel.admin:
        raise HTTPException(
            status_code=400,
            detail="Wishes are already fully approved.",
        )

    fam.wish_lock_level = WishLockLevel.admin
    fam.wish_review_requested_at = None
    fam.wish_rejection_reason = None

    db.commit()
    db.refresh(fam)
    logger.info("Admin fully approved wishes for family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.post("/{fam_id}/reject-wishes")
def admin_reject_wishes(
    fam_id: int,
    body: FamilyReviewRequest,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    """Admin rejects wishes — family moves back to referrer lock."""
    fam = get_active_or_404(db, Family, fam_id, "Family not found")

    if fam.wish_lock_level == WishLockLevel.admin:
        raise HTTPException(
            status_code=400,
            detail="These wishes are already fully approved.",
        )
    if fam.wish_lock_level != WishLockLevel.referrer:
        raise HTTPException(
            status_code=400,
            detail="These wishes haven't been approved by a referrer yet.",
        )
    if fam.wish_review_requested_at is None:
        raise HTTPException(
            status_code=400,
            detail="No pending review request to reject.",
        )

    fam.wish_lock_level = WishLockLevel.referrer
    fam.wish_review_requested_at = None
    fam.wish_rejection_reason = body.reason

    db.commit()
    db.refresh(fam)
    logger.info("Admin rejected wishes for family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )


@family_admin_router.post("/{fam_id}/reset-wish-state")
def admin_reset_wish_state(
    fam_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> FamilyDetail:
    """Reset a family's wish state back to family-editable.

    Useful when a lock was applied in error or the family needs to revise
    after admin approval.  Also used by e2e test setup for clean baselines.
    """
    fam = get_active_or_404(db, Family, fam_id, "Family not found")

    fam.wish_lock_level = WishLockLevel.family
    fam.wish_review_requested_at = None
    fam.wish_rejection_reason = None

    db.commit()
    db.refresh(fam)
    logger.info("Admin reset wish state for family '%s' (id=%s)", fam.family_name, fam_id)
    return FamilyDetail(
        **build_family_detail(
            fam,
            db,
            include_referrer_notes=True,
            include_delivery_method=True,
            include_delivery_schedule=True,
            include_handed_off=True,
            flat_display_id=True,
        )
    )
