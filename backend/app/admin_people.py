"""Admin CRUD routes for People and Wishes.

All endpoints are guarded with ``require_admin``.
"""

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.column_filter import ColumnRequest, column_filtered_page
from app.database import get_db
from app.display_ids import compute_display_ids
from app.models import Family, FamilyVerificationStatus, Person, User, Wish
from app.permissions import require_admin
from app.response_builders import (
    batch_load_person_wishes,
    build_person_detail,
    build_person_list_item,
    build_wish_detail,
    build_wish_summary,
    create_person_with_wishes,
    get_active_or_404,
    get_or_404,
    partial_update,
    restore_person_wishes,
    soft_delete_person_wishes,
    sync_person_wishes,
)
from app.schemas import (
    _CLEAR,
    PersonCreate,
    PersonDetail,
    PersonListResponse,
    PersonUpdate,
    WishCreate,
    WishDetail,
    WishSummary,
    WishUpdate,
    validate_wishes_for_age,
)
from app.search_sort import PERSON_SORT_FIELDS, apply_person_list_filters, build_sort_clause

logger = logging.getLogger(__name__)

people_admin_router = APIRouter(
    prefix="/api/admin/people",
    tags=["admin-people"],
)


# ---------------------------------------------------------------------------
# Person — List / Get / Create / Update / Delete / Restore
# ---------------------------------------------------------------------------


@people_admin_router.get("", response_model_exclude_unset=True)
def list_people(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    family_id: int | None = Query(None),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    search_name: str | None = Query(None),
    search_role: str | None = Query(None),
    search_note: str | None = Query(None),
    search_wish: str | None = Query(None),
    min_age: int | None = Query(None, ge=0),
    max_age: int | None = Query(None, ge=0),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonListResponse:
    """List active (non-deleted) people with stable display IDs.

    When scoped to a family, display IDs are simple sequential numbers
    matching the referrer/family's own view. In the flat view, the format
    is {referrer_id_or_0}-{family_position}-{person_position}.
    """
    # Optional wish join — only when wish-related search is active. The join
    # intentionally does not filter Wish.deleted_at (established behavior —
    # see apply_person_list_filters).
    needs_wish_search = search is not None or search_wish is not None
    query = (
        db.query(Person).join(Family).outerjoin(Wish, Wish.person_id == Person.id) if needs_wish_search else db.query(Person).join(Family)
    )
    query = query.filter(
        Person.deleted_at.is_(None),
        Family.deleted_at.is_(None),
        Family.verification_status == FamilyVerificationStatus.verified,
    )
    if family_id is not None:
        query = query.filter(Person.family_id == family_id)

    # Multi-field search: each active filter is ANDed together.
    # `search` uses OR across all fields (including wish.description via join).
    # Targeted params search single fields.
    query = apply_person_list_filters(
        query,
        search=search,
        search_name=search_name,
        search_role=search_role,
        search_note=search_note,
        search_wish=search_wish,
        min_age=min_age,
        max_age=max_age,
    )

    # Deduplicate when wish join is active (a person with multiple wishes would
    # otherwise appear multiple times in the result set). Plain DISTINCT is
    # safe: the join only duplicates identical person rows. (DISTINCT ON
    # person.id would reject any sort whose leading ORDER BY isn't person.id.)
    if needs_wish_search:
        query = query.distinct()

    total = query.count()
    offset = (page - 1) * page_size

    sort_clause = build_sort_clause(sort, PERSON_SORT_FIELDS, Person.id.asc())
    people = query.order_by(sort_clause, Person.id).offset(offset).limit(page_size).all()

    # Wishes are always loaded (always_include)
    wish_map = batch_load_person_wishes(db, [p.id for p in people])

    cols = ColumnRequest.parse(columns)
    pos_map: dict[int, str] = {}
    if cols.needs("display_id"):
        pos_map = compute_display_ids(db, "person", people, scope=family_id)

    items = [PersonDetail(**build_person_list_item(p, display_id=pos_map.get(p.id), wishes=wish_map.get(p.id, []))) for p in people]

    return column_filtered_page(
        items, columns, model=PersonDetail, key="people", total=total, page=page, page_size=page_size, always_include={"id", "wishes"}
    )


@people_admin_router.get("/deleted", response_model_exclude_unset=True)
def list_deleted_people(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    family_id: int | None = Query(None),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    search_name: str | None = Query(None),
    search_role: str | None = Query(None),
    search_note: str | None = Query(None),
    search_wish: str | None = Query(None),
    min_age: int | None = Query(None, ge=0),
    max_age: int | None = Query(None, ge=0),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonListResponse:
    """List soft-deleted people.

    Accepts the same search/age/sort params as the live list. Unlike the
    live list, deleted people are shown regardless of their family's state
    (a family cascade delete removes the family and its people together).
    """
    # Optional wish join — only when wish-related search is active. The join
    # must not filter Wish.deleted_at: a person's cascade delete soft-deletes
    # its wishes, and the deleted view must stay searchable by that (now
    # soft-deleted) wish text.
    needs_wish_search = search is not None or search_wish is not None
    query = db.query(Person).outerjoin(Wish, Wish.person_id == Person.id) if needs_wish_search else db.query(Person)
    query = query.filter(Person.deleted_at.isnot(None))
    if family_id is not None:
        query = query.filter(Person.family_id == family_id)
    query = apply_person_list_filters(
        query,
        search=search,
        search_name=search_name,
        search_role=search_role,
        search_note=search_note,
        search_wish=search_wish,
        min_age=min_age,
        max_age=max_age,
    )
    if needs_wish_search:
        query = query.distinct()

    total = query.count()
    offset = (page - 1) * page_size
    sort_clause = build_sort_clause(sort, PERSON_SORT_FIELDS, Person.deleted_at.desc())
    people = query.order_by(sort_clause, Person.id).offset(offset).limit(page_size).all()

    items = [PersonDetail(**build_person_list_item(p, display_id="DELETED", wishes=[])) for p in people]

    return column_filtered_page(
        items, columns, model=PersonDetail, key="people", total=total, page=page, page_size=page_size, always_include={"id", "wishes"}
    )


@people_admin_router.get("/{per_id}")
def get_person(
    per_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonDetail:
    per = get_active_or_404(db, Person, per_id, "Person not found")
    return PersonDetail(**build_person_detail(per, db))


@people_admin_router.post("", status_code=201)
def create_person(
    body: PersonCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonDetail:
    # Validate family exists
    get_or_404(db, Family, body.family_id, "Family not found")

    per = create_person_with_wishes(
        db,
        family_id=body.family_id,
        given_name=body.given_name,
        age=body.age,
        wishes=body.wishes,
        role=body.role,
        note=body.note,
    )
    db.commit()
    db.refresh(per)
    logger.info("Admin created person '%s' (id=%s) in family %s", per.given_name, per.id, body.family_id)
    return PersonDetail(**build_person_detail(per, db))


@people_admin_router.patch("/{per_id}")
def update_person(
    per_id: int,
    body: PersonUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonDetail:
    # Intentionally uses get_or_404 (not get_active_or_404) so admins can modify or restore soft-deleted people.
    per = get_or_404(db, Person, per_id, "Person not found")

    # Validate wishes against age if both are provided
    if body.wishes is not None:
        effective_age = body.age if body.age is not None else per.age
        validate_wishes_for_age(body.wishes, effective_age)

    # Apply person field updates (exclude 'wishes' — handled separately below)
    partial_update(per, body, exclude={"wishes"})

    # Handle wishes update if provided
    if body.wishes is not None:
        sync_person_wishes(db, per_id, body.wishes)
        db.flush()

    db.commit()
    db.refresh(per)
    logger.info("Admin updated person (id=%s)", per_id)
    return PersonDetail(**build_person_detail(per, db))


@people_admin_router.post("/{per_id}/restore", status_code=200)
def restore_person(
    per_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> PersonDetail:
    per = get_or_404(db, Person, per_id, "Person not found")
    if per.deleted_at is None:
        raise HTTPException(status_code=400, detail="Person hasn't been deleted")
    family = db.get(Family, per.family_id)
    if family and family.deleted_at is not None:
        raise HTTPException(status_code=400, detail="The person's family has already been deleted — restore the family first.")
    per.deleted_at = None
    # Restore associated wishes too
    restore_person_wishes(db, per_id)
    db.commit()
    db.refresh(per)
    logger.info("Admin restored person (id=%s)", per_id)
    return PersonDetail(**build_person_detail(per, db))


@people_admin_router.delete("/{per_id}", status_code=204)
def delete_person(
    per_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    per = get_active_or_404(db, Person, per_id, "Person not found")
    now = datetime.now(timezone.utc)
    per.deleted_at = now
    # Soft-delete all associated wishes
    soft_delete_person_wishes(db, per_id, now)
    db.commit()
    logger.info("Admin soft-deleted person (id=%s)", per_id)
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Wish CRUD (scoped to a person)
# ---------------------------------------------------------------------------


@people_admin_router.get("/{per_id}/wishes")
def list_person_wishes(
    per_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[WishSummary]:
    """List all active wishes for a person (display ids family-scoped, like the person detail)."""
    per = get_active_or_404(db, Person, per_id, "Person not found")
    wishes = db.query(Wish).filter(Wish.person_id == per_id, Wish.deleted_at.is_(None)).all()
    display_id_map = compute_display_ids(db, "person", [per], scope=per.family_id)
    display_id = display_id_map.get(per.id, "0")
    return [build_wish_summary(w, display_id) for w in wishes]


@people_admin_router.post("/{per_id}/wishes", status_code=201)
def create_person_wish(
    per_id: int,
    body: WishCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> WishDetail:
    """Create a single wish for a person."""
    per = get_active_or_404(db, Person, per_id, "Person not found")

    # Validate wish type matches person age
    try:
        validate_wishes_for_age([body], per.age)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    # Check for duplicate type
    existing = (
        db.query(Wish)
        .filter(
            Wish.person_id == per_id,
            Wish.type == body.type,
            Wish.deleted_at.is_(None),
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail=f"Wish of type '{body.type.value}' already exists")

    # Hard-delete any soft-deleted wish of the same (person_id, type) first
    old_deleted = (
        db.query(Wish)
        .filter(
            Wish.person_id == per_id,
            Wish.type == body.type,
            Wish.deleted_at.isnot(None),
        )
        .first()
    )
    if old_deleted:
        logger.info(
            "Admin %s replacing soft-deleted wish (id=%s, type=%s, desc='%s', size=%s) for person (id=%s)",
            _admin.id,
            old_deleted.id,
            old_deleted.type.value,
            old_deleted.description,
            old_deleted.size,
            per_id,
        )
        db.delete(old_deleted)

    wish = Wish(
        person_id=per_id,
        type=body.type,
        description=body.description,
        size=body.size,
        color=body.color,
        # Creation rule: a wish born on a cash-only family is born shoppable.
        shoppable=per.family.cash_only,
    )
    db.add(wish)
    db.commit()
    db.refresh(wish)
    logger.info("Admin created wish (id=%s) for person (id=%s)", wish.id, per_id)

    return WishDetail(**build_wish_detail(wish, per, db, include_shoppable=True))


@people_admin_router.patch("/{per_id}/wishes/{wish_id}")
def update_person_wish(
    per_id: int,
    wish_id: int,
    body: WishUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> WishDetail:
    """Update a single wish for a person."""
    per = get_active_or_404(db, Person, per_id, "Person not found")
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")

    if wish.person_id != per_id:
        raise HTTPException(status_code=404, detail="Wish not found")

    # If type is being changed, validate against person age and check for conflicts
    if body.type is not None:
        try:
            # '' size/color arrives as the _CLEAR sentinel — treat as None for type validation
            validate_wishes_for_age(
                [
                    WishCreate(
                        type=body.type,
                        description=body.description or wish.description,
                        size=None if body.size is _CLEAR else body.size,
                        color=None if body.color is _CLEAR else body.color,
                    )
                ],
                per.age,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        if body.type != wish.type:
            conflicting = (
                db.query(Wish)
                .filter(
                    Wish.person_id == per_id,
                    Wish.type == body.type,
                    Wish.deleted_at.is_(None),
                    Wish.id != wish_id,
                )
                .first()
            )
            if conflicting:
                raise HTTPException(
                    status_code=409,
                    detail=f"Wish of type '{body.type.value}' already exists (id={conflicting.id})",
                )

    partial_update(wish, body)
    db.commit()
    db.refresh(wish)
    logger.info("Admin updated wish (id=%s) for person (id=%s)", wish_id, per_id)

    return WishDetail(**build_wish_detail(wish, per, db, include_shoppable=True))


@people_admin_router.delete("/{per_id}/wishes/{wish_id}", status_code=204)
def delete_person_wish(
    per_id: int,
    wish_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    """Soft-delete a single wish."""
    get_active_or_404(db, Person, per_id, "Person not found")
    wish = get_active_or_404(db, Wish, wish_id, "Wish not found")

    if wish.person_id != per_id:
        raise HTTPException(status_code=404, detail="Wish not found")

    wish.deleted_at = datetime.now(timezone.utc)
    db.commit()
    logger.info("Admin soft-deleted wish (id=%s) for person (id=%s)", wish_id, per_id)
    return Response(status_code=204)


@people_admin_router.post("/{per_id}/wishes/{wish_id}/restore", status_code=200)
def restore_person_wish(
    per_id: int,
    wish_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> WishDetail:
    """Restore a soft-deleted wish."""
    per = get_active_or_404(db, Person, per_id, "Person not found")
    wish = get_or_404(db, Wish, wish_id, "Wish not found")

    if wish.person_id != per_id:
        raise HTTPException(status_code=404, detail="Wish not found")
    if wish.deleted_at is None:
        raise HTTPException(status_code=400, detail="Wish hasn't been deleted")

    # Check for active wish of the same type that would conflict
    conflicting = (
        db.query(Wish)
        .filter(
            Wish.person_id == per_id,
            Wish.type == wish.type,
            Wish.deleted_at.is_(None),
            Wish.id != wish_id,
        )
        .first()
    )
    if conflicting:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot restore: this person already has an active {wish.type.value} wish.",
        )

    wish.deleted_at = None
    db.commit()
    db.refresh(wish)
    logger.info("Admin restored wish (id=%s) for person (id=%s)", wish_id, per_id)

    return WishDetail(**build_wish_detail(wish, per, db, include_shoppable=True))
