"""Display ID computation.

Hierarchical presentational positions for families and people (ROW_NUMBER
over active entities) and wish display IDs derived from the owner's
display ID. :func:`apply_wish_display_id_filter` is the same rendering in SQL,
so a wish list can filter by display-ID prefix without loading the rows first.
"""

from typing import Literal

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.orm import Query, Session
from sqlalchemy.orm.util import AliasedClass

from app.models import Family, FamilyVerificationStatus, Person, Wish, WishType
from app.search_sort import escape_like

# Suffix appended to the owner's display_id to form a wish display_id — a
# pure function of wish type (no DB enumeration).
_WISH_TYPE_SUFFIXES: dict[WishType, str] = {
    WishType.practical: "A",
    WishType.fun: "B",
    WishType.adult: "X",
    WishType.family: "-F",
}


def wish_display_id(owner_display_id: str, wish_type: WishType) -> str:
    """Compute a wish's presentational ``display_id`` from its owner's:
    ``{owner_display_id}{suffix}`` — ``A`` practical, ``B`` fun, ``X`` adult
    (bare letters, e.g. ``1-1-1A``); ``-F`` for family wishes (e.g. ``1-1-F``)
    so they cannot collide with person wishes.

    *owner_display_id* should already be in the view's format (flat views pass
    the full owner id; scoped views pass the bare within-family position).
    """
    return f"{owner_display_id}{_WISH_TYPE_SUFFIXES[wish_type]}"


# --- SQL side: the same rules, as a list filter --------------------------
#
# The position subqueries carry their own soft-delete checks: the wish list's
# Family joins deliberately don't, so without them a soft-deleted family would
# leak into the numbering and shift every position after it.

_FAMILY_POSITIONS = (
    select(
        Family.id.label("family_id"),
        func.row_number().over(partition_by=func.coalesce(Family.referrer_id, 0), order_by=Family.id).label("pos"),
    )
    .where(Family.deleted_at.is_(None), Family.verification_status == FamilyVerificationStatus.verified)
    .subquery()
)

_PERSON_POSITIONS = (
    select(
        Person.id.label("person_id"),
        func.row_number().over(partition_by=Person.family_id, order_by=Person.id).label("pos"),
    )
    .where(Person.deleted_at.is_(None))
    .subquery()
)

# Built from the same dict as the Python suffix map, so the two cannot drift.
_WISH_TYPE_SUFFIX_CASE = case(*[(Wish.type == wt, sfx) for wt, sfx in _WISH_TYPE_SUFFIXES.items()])


def _apply_display_id_prefix_filter(query: Query, display_id: ColumnElement, term: str) -> Query:
    """Segment-aware prefix match on a computed display-ID expression.

    A digit only ever continues a position number, so when *term* ends in
    one, the next ID character must not be a digit either — ``"3-2"`` stops
    before ``"3-20-F"`` while ``"-"`` and suffix letters continue normally.
    """
    query = query.filter(display_id.ilike(f"{escape_like(term)}%", escape="\\"))
    if term[-1].isdigit():
        next_char = func.substring(display_id, func.length(term) + 1, 1)
        query = query.filter(or_(next_char == "", next_char.notin_(tuple("0123456789"))))
    return query


def apply_family_display_id_filter(query: Query, term: str) -> Query:
    """Narrow *query* to rows whose family's display ID starts with *term*,
    aligned to segment boundaries. An empty *term* matches everything.

    The SQL twin of :func:`compute_display_ids` for families. The caller
    must query/join ``Family``. Un-enumerated families (pending, rejected,
    deleted) have no numeric position, so they never match a non-empty
    term.
    """
    if not term:
        return query
    query = query.outerjoin(_FAMILY_POSITIONS, _FAMILY_POSITIONS.c.family_id == Family.id)
    fam_pos = _FAMILY_POSITIONS.c.pos
    display_id = case(
        (fam_pos.isnot(None), func.concat(func.coalesce(Family.referrer_id, 0), "-", fam_pos)),
        else_=None,
    )
    return _apply_display_id_prefix_filter(query, display_id, term)


def apply_person_display_id_filter(query: Query, term: str) -> Query:
    """Narrow *query* to people whose display ID starts with *term*, aligned
    to segment boundaries. An empty *term* matches everything.

    The SQL twin of :func:`compute_display_ids` for people. The caller must
    join ``Family`` (on ``Person.family_id``). Un-enumerated people — a
    deleted person, or one in a pending/deleted family — have no numeric
    position, so they never match a non-empty term.
    """
    if not term:
        return query
    query = query.outerjoin(_FAMILY_POSITIONS, _FAMILY_POSITIONS.c.family_id == Family.id).outerjoin(
        _PERSON_POSITIONS, _PERSON_POSITIONS.c.person_id == Person.id
    )
    fam_pos = _FAMILY_POSITIONS.c.pos
    per_pos = _PERSON_POSITIONS.c.pos
    display_id = case(
        (
            and_(Person.deleted_at.is_(None), fam_pos.isnot(None), per_pos.isnot(None)),
            func.concat(func.coalesce(Family.referrer_id, 0), "-", fam_pos, "-", per_pos),
        ),
        else_=None,
    )
    return _apply_display_id_prefix_filter(query, display_id, term)


def apply_wish_display_id_filter(query: Query, direct_family: AliasedClass, term: str) -> Query:
    """Narrow *query* to the wishes whose display ID starts with *term*,
    aligned to segment boundaries. An empty *term* matches everything.

    The SQL twin of :func:`compute_display_ids` + :func:`wish_display_id`,
    kept honest by a round-trip test: a wish's own rendered display ID must
    find it. An owner that is not enumerated (pending or deleted family,
    deleted person) renders as ``"0"``.

    Adds the two position subqueries as plain equi-joins, so each ROW_NUMBER is
    computed once for the query rather than once per row. *direct_family* is
    the caller's ``aliased(Family)`` on ``Wish.family_id``, joined alongside
    Person and the person's Family (the joins ``wish_display_order()`` in
    search_sort requires) — the referrer segment reads from those.
    """
    if not term:
        return query

    query = query.outerjoin(
        _FAMILY_POSITIONS, _FAMILY_POSITIONS.c.family_id == func.coalesce(Person.family_id, direct_family.id)
    ).outerjoin(_PERSON_POSITIONS, _PERSON_POSITIONS.c.person_id == Wish.person_id)

    fam_pos = _FAMILY_POSITIONS.c.pos
    per_pos = _PERSON_POSITIONS.c.pos
    referrer = func.coalesce(Family.referrer_id, direct_family.referrer_id, 0)

    # A NULL position means the owner isn't enumerated; concat() skips NULLs,
    # so the enumeration has to be a condition rather than fall out of the
    # arithmetic.
    # Mirrors wish_display_order's owner_enumerated: a person wish enumerates
    # only through a live person, a family wish only through the family itself —
    # anything else (pending/deleted family, deleted or missing person) is "0".
    owner = case(
        (
            and_(Wish.person_id.isnot(None), Person.deleted_at.is_(None), fam_pos.isnot(None), per_pos.isnot(None)),
            func.concat(referrer, "-", fam_pos, "-", per_pos),
        ),
        (and_(Wish.person_id.is_(None), fam_pos.isnot(None)), func.concat(referrer, "-", fam_pos)),
        else_="0",
    )
    display_id = func.concat(owner, _WISH_TYPE_SUFFIX_CASE)

    return _apply_display_id_prefix_filter(query, display_id, term)


def compute_position_maps(
    db: Session,
    entity_type: Literal["family", "person"],
    page_entities: list,
    scope: int | None = None,
) -> tuple[dict[int, int], dict[int, int], dict[int, int]]:
    """Compute the raw ROW_NUMBER position maps behind display IDs:
    ``(fam_pos_map, fam_ref_map, per_pos_map)`` — family positions within the
    referrer partition, ``{family_id: referrer_id_or_0}``, and person positions
    within the family partition.

    Scope-independent (only ``compute_display_ids()``'s formatting depends on
    scope), so multi-scope endpoints can batch the whole page in one call.
    ``page_entities`` must be non-empty.
    """
    if not page_entities:
        return {}, {}, {}

    # ROW_NUMBER needs the full partition for pagination continuity; the
    # referrer_id scope only avoids scanning the whole table.
    page_family_ids = {e.family_id if entity_type == "person" else e.id for e in page_entities}

    if entity_type == "family":
        # Collect the referrer_ids that appear on this page
        page_referrer_ids = {(e.referrer_id if e.referrer_id is not None else 0) for e in page_entities}
    else:
        # For person views we need family positions — resolve referrer_ids
        # from the families referenced by the page's people.
        fam_rows = db.query(Family.id, Family.referrer_id).filter(Family.id.in_(page_family_ids)).all()
        page_referrer_ids = {(ref_id if ref_id is not None else 0) for _, ref_id in fam_rows}

    # Family views scope by referrer_id; person views by family_id — so
    # always resolve page_referrer_ids from the page's families.
    if entity_type == "family" and scope is not None:
        # Scoped family view (a referrer's own list).  Compute over all verified
        # families for that referrer.
        fam_filter = [
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
            Family.referrer_id == scope,
        ]
    else:
        # Flat family view or any person view — compute over all verified
        # families whose referrer_id appears on the current page.
        fam_filter = [
            Family.deleted_at.is_(None),
            Family.verification_status == FamilyVerificationStatus.verified,
            func.coalesce(Family.referrer_id, 0).in_(page_referrer_ids),
        ]

    positions = (
        db.query(
            Family.id,
            Family.referrer_id,
            func.row_number()
            .over(
                partition_by=func.coalesce(Family.referrer_id, 0),
                order_by=Family.id,
            )
            .label("rn"),
        )
        .filter(*fam_filter)
        .all()
    )

    fam_pos_map: dict[int, int] = {}
    fam_ref_map: dict[int, int] = {}  # family_id -> referrer_id_or_0
    for fid, ref_id, rn in positions:
        fam_pos_map[fid] = int(rn)
        fam_ref_map[fid] = ref_id if ref_id is not None else 0

    # Filter by family_id, not person_id, so ROW_NUMBER is computed over all
    # people in each family (preserves pagination continuity).
    per_pos_map: dict[int, int] = {}
    if entity_type == "person":
        if scope is not None:
            per_filter = [
                Person.deleted_at.is_(None),
                Person.family_id == scope,
            ]
        else:
            per_filter = [
                Person.deleted_at.is_(None),
                Person.family_id.in_(page_family_ids),
            ]

        positions = (
            db.query(
                Person.id,
                func.row_number()
                .over(
                    partition_by=Person.family_id,
                    order_by=Person.id,
                )
                .label("rn"),
            )
            .filter(*per_filter)
            .all()
        )
        per_pos_map = {pid: int(rn) for pid, rn in positions}

    return fam_pos_map, fam_ref_map, per_pos_map


def compute_display_ids(
    db: Session,
    entity_type: Literal["family", "person"],
    page_entities: list,
    scope: int | None = None,
    *,
    show_status_labels: bool = False,
) -> dict[int, str]:
    """Compute stable display IDs for a page of entities.

    IDs are hierarchical ROW_NUMBER positions over *active* entities (verified,
    non-deleted), ordered by database ``id`` — stable across viewers and
    pagination; a position shifts only when an entity before it changes. Flat
    views (every admin surface, plus purchaser / donor / public): ``{ref_or_0}-{pos}``
    for families, ``{ref_or_0}-{fam}-{per}`` for persons; referrer and family
    self-service views pass a scope and use the bare position instead.
    Non-enumerated entities (pending, rejected, deleted) get ``"0"``, or their
    status label when ``show_status_labels`` is set.

    Returns ``{entity.id: display_id}`` for each entity in ``page_entities``.
    """
    fam_pos_map, fam_ref_map, per_pos_map = compute_position_maps(db, entity_type, page_entities, scope)

    # Format display IDs
    result: dict[int, str] = {}

    for entity in page_entities:
        eid = entity.id

        if entity_type == "family":
            if eid in fam_pos_map:
                pos = fam_pos_map[eid]
                ref = fam_ref_map[eid]
                if scope is not None:
                    result[eid] = str(pos)
                else:
                    result[eid] = f"{ref}-{pos}"
            else:
                # Not in active enumeration (pending / rejected / deleted)
                if show_status_labels:
                    if entity.deleted_at is not None:
                        result[eid] = "DELETED"
                    else:
                        result[eid] = entity.verification_status.value.upper()
                else:
                    result[eid] = "0"

        elif entity_type == "person":
            fid = entity.family_id
            if eid in per_pos_map and fid in fam_pos_map:
                fpos = fam_pos_map[fid]
                ppos = per_pos_map[eid]
                ref = fam_ref_map[fid]
                if scope is not None:
                    # Scoped to family — show person position only
                    result[eid] = str(ppos)
                else:
                    result[eid] = f"{ref}-{fpos}-{ppos}"
            else:
                if show_status_labels and entity.deleted_at is not None:
                    result[eid] = "DELETED"
                else:
                    result[eid] = "0"

    return result
