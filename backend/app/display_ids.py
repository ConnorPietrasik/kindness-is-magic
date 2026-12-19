"""Display ID computation.

Hierarchical presentational positions for families and people (ROW_NUMBER
over active entities) and wish display IDs derived from the owner's
display ID.
"""

from typing import Literal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import Family, FamilyVerificationStatus, Person, WishType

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
