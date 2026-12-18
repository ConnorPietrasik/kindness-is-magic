"""Sort/search infrastructure for list endpoints.

Sort-clause parsing, LIKE escaping, and the module-level sort/search field
registries — including the shared table aliases, the owner-family coalesce
helper, and the correlated aggregate subqueries behind them.
"""

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import ColumnElement, Select, String, and_, case, func, or_, select
from sqlalchemy.orm import Query, aliased
from sqlalchemy.orm.util import AliasedClass

from app.config import PACIFIC_UTC_OFFSET_HOURS
from app.models import (
    CommitmentType,
    EmailCampaignRecipient,
    EmailPreference,
    Family,
    FamilyClaim,
    FamilyVerificationStatus,
    Person,
    Referrer,
    ReferrerApprovalStatus,
    ReferrerInviteToken,
    ReceivedEmail,
    SentEmail,
    User,
    Wish,
    WishApprovalStatus,
    WishLockLevel,
    WishType,
)


# ---------------------------------------------------------------------------
# Sorting helper
# ---------------------------------------------------------------------------


def build_sort_clause(
    sort_param: str | None,
    field_map: dict[str, ColumnElement],
    default_clause: ColumnElement,
) -> ColumnElement:
    """Parse a ``sort`` query param into a SQLAlchemy order-by clause.

    The param format is ``field`` (ascending) or ``-field`` (descending).
    The *field_map* dict maps allowed field names to SQLAlchemy column
    expressions.  If the param is missing, empty, or references an
    unknown field, *default_clause* is returned unchanged.

    Example::

        clause = build_sort_clause(
            sort="-created_at",
            field_map={"name": Referrer.name, "created_at": Referrer.created_at},
            default_clause=Referrer.id.asc(),
        )
    """
    if not sort_param:
        return default_clause

    descending = False
    field = sort_param
    if field.startswith("-"):
        descending = True
        field = field[1:]

    if field not in field_map:
        return default_clause

    col = field_map[field]
    return col.desc() if descending else col.asc()


def parse_sort_field(sort_param: str | None, allowed: frozenset[str], default: str, default_descending: bool = False) -> tuple[str, bool]:
    """Parse a ``sort`` query param into ``(field, descending)``.

    Same param format as :func:`build_sort_clause` (``field`` ascending,
    ``-field`` descending). Missing, empty, or unknown fields yield
    *default* in *default_descending*'s direction (ascending unless set) —
    the Python-sorted counterpart of :func:`build_sort_clause`'s default
    clause, which may be descending. For list endpoints that sort in Python
    (derived/aggregated rows) instead of via a SQLAlchemy column registry.
    """
    if not sort_param:
        return default, default_descending

    descending = sort_param.startswith("-")
    field = sort_param[1:] if descending else sort_param
    if field not in allowed:
        return default, default_descending
    return field, descending


def wish_grouped_order(direct_family: AliasedClass) -> list[ColumnElement]:
    """Grouped default order for wish list endpoints.

    Groups each family's wishes together — owner family's referrer
    (unassigned families first), owner family, person — with the family
    wish first in each family block, then wish type in display order
    (practical, fun, adult) and wish id. The owner family is the person's
    family or the wish's own family.

    Callers must outer-join Person and the person's Family, plus
    *direct_family*, an ``aliased(Family)`` on ``Wish.family_id`` for
    family wishes.
    """
    return [
        func.coalesce(Family.referrer_id, direct_family.referrer_id, 0),
        func.coalesce(Family.id, direct_family.id),
        case((Wish.person_id.is_(None), 0), else_=1),
        Wish.person_id,
        case((Wish.type == WishType.practical, 0), (Wish.type == WishType.fun, 1), else_=2),
        Wish.id,
    ]


def wish_display_order(direct_family: AliasedClass, *, descending: bool = False) -> list[ColumnElement]:
    """Explicit display-ID sort order for wish list endpoints.

    Orders rows by the wish's ``display_id`` hierarchy (see
    ``display_ids.compute_display_ids``): the positions behind display IDs
    are ROW_NUMBERs over active entities in DB-id order, so ordering by the
    raw id keys reproduces the display-ID sequence:

    * Rows whose owner is not enumerated — its owner display id would be
      ``"0"`` (owner family unverified/rejected/soft-deleted, or person
      missing/soft-deleted) — sort **last in both directions**.
    * Enumerated rows: owner referrer (unassigned first, ``coalesce`` 0),
      owner family, person — matching ``(ref, family position, person
      position)``.
    * Within one owner: family wish first, then type in display order
      (practical, fun, adult) — the grouped default's block layout.

    *descending* reverses the hierarchy keys and the block layout; the
    un-enumerated-last rule and the ``Wish.id`` tie-breaker apply in both
    directions.

    Callers must outer-join Person, the person's Family, and *direct_family*
    (an ``aliased(Family)`` on ``Wish.family_id``) — the same joins as
    :func:`wish_grouped_order`. Note the Family joins carry no soft-delete
    check, so the enumeration flags above test ``deleted_at`` explicitly.
    """

    def col(c: ColumnElement) -> ColumnElement:
        return c.desc() if descending else c.asc()

    # Enumeration mirrors compute_display_ids: a family is enumerated when
    # it exists, is active, and is verified; a person wish is enumerated
    # when its person exists and is active and its family is enumerated.
    person_family_enumerated = and_(
        Family.id.isnot(None),
        Family.deleted_at.is_(None),
        Family.verification_status == FamilyVerificationStatus.verified,
    )
    direct_family_enumerated = and_(
        direct_family.id.isnot(None),
        direct_family.deleted_at.is_(None),
        direct_family.verification_status == FamilyVerificationStatus.verified,
    )
    owner_enumerated = case(
        (Wish.person_id.is_(None), direct_family_enumerated),
        else_=and_(Person.id.isnot(None), Person.deleted_at.is_(None), person_family_enumerated),
    )
    return [
        # Un-enumerated owners last, in both directions.
        owner_enumerated.desc(),
        col(func.coalesce(Family.referrer_id, direct_family.referrer_id, 0)),
        col(func.coalesce(Family.id, direct_family.id)),
        col(case((Wish.person_id.is_(None), 0), else_=1)),
        col(Wish.person_id),
        col(case((Wish.type == WishType.practical, 0), (Wish.type == WishType.fun, 1), else_=2)),
        Wish.id,
    ]


# ---------------------------------------------------------------------------
# Search-pattern helper
# ---------------------------------------------------------------------------


def escape_like(value: str) -> str:
    """Escape LIKE/ILIKE wildcards so user search input matches literally.

    Without escaping, a ``%`` or ``_`` typed by the user acts as pattern
    syntax (a search for ``50%`` behaves like ``50``).  Pair the result
    with the ``escape="\\"` kwarg on the ilike/like call::

        pattern = f"%{escape_like(search)}%"
        query = query.filter(Wish.description.ilike(pattern, escape="\\"))
    """
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# The org's day is a Pacific calendar day at *fixed* UTC-8 (no DST — the
# PACIFIC_UTC_OFFSET_HOURS convention in config.py, shared with the deadline
# cutoffs). List views render timestamps in the viewer's local zone, so
# date-range filters bucket by this same day to match the rows shown.
PACIFIC_DAY_TZ = timezone(timedelta(hours=PACIFIC_UTC_OFFSET_HOURS))


def _pacific_day_start(day: date) -> datetime:
    """Start of a Pacific calendar day as a timezone-aware datetime."""
    return datetime(day.year, day.month, day.day, tzinfo=PACIFIC_DAY_TZ)


def pacific_today() -> date:
    """Today's Pacific calendar day (fixed UTC-8) — the default day for
    pure-date columns like ``Wish.purchased_at``."""
    return datetime.now(PACIFIC_DAY_TZ).date()


# ---------------------------------------------------------------------------
# Sort-field registries (module-level so they aren't rebuilt per request)
# ---------------------------------------------------------------------------

# Shared joins for the admin wish list query and its sort/search
# expressions (see admin_wishes.list_wishes): the wish's own family (family
# wishes), the owner family's referrer, and the assigned user.
DIRECT_FAMILY = aliased(Family)
WISH_REFERRER = aliased(Referrer)
ASSIGNED_USER = aliased(User)


def _owner_family_column(attr: str, *, as_text: bool = False) -> ColumnElement:
    """Coalesce an owner-family column across both family paths.

    The owner family is the person's family or the wish's direct family
    (exactly one is joined per wish). *as_text* casts the result to text
    (for enum columns matched as text in search).
    """
    col = func.coalesce(getattr(Family, attr), getattr(DIRECT_FAMILY, attr))
    return col.cast(String) if as_text else col


def family_approval_status_rank(fam: Family | AliasedClass) -> ColumnElement:
    """CASE rank (0–3) for a family's derived approval status.

    The status spans two columns (``wish_lock_level`` + ``wish_review_requested_at``),
    so sorting needs an explicit rank. Mirrors ``Family.wish_approval_status``:
    ``entering_wishes`` = 0, ``waiting_referrer`` = 1, ``waiting_admin`` = 2,
    ``fully_approved`` = 3. *fam* is ``Family`` or an alias of it.
    """
    return case(
        (fam.wish_lock_level == WishLockLevel.admin, 3),
        (fam.wish_lock_level == WishLockLevel.referrer, 2),
        (fam.wish_review_requested_at.isnot(None), 1),
        else_=0,
    )


def _owner_approval_status_rank() -> ColumnElement:
    """Owner-family approval-status rank for the wish list (coalesced across both family paths)."""
    lock = func.coalesce(Family.wish_lock_level, DIRECT_FAMILY.wish_lock_level)
    requested = func.coalesce(Family.wish_review_requested_at, DIRECT_FAMILY.wish_review_requested_at)
    return case(
        (lock == WishLockLevel.admin, 3),
        (lock == WishLockLevel.referrer, 2),
        (requested.isnot(None), 1),
        else_=0,
    )


def family_approval_status_condition(fam: Family | AliasedClass, status: WishApprovalStatus) -> ColumnElement:
    """SQL filter: *fam* (``Family`` or an alias of it) is at derived approval *status*."""
    if status is WishApprovalStatus.entering_wishes:
        return and_(fam.wish_lock_level == WishLockLevel.family, fam.wish_review_requested_at.is_(None))
    if status is WishApprovalStatus.waiting_referrer:
        return and_(fam.wish_lock_level == WishLockLevel.family, fam.wish_review_requested_at.isnot(None))
    if status is WishApprovalStatus.waiting_admin:
        return fam.wish_lock_level == WishLockLevel.referrer
    return fam.wish_lock_level == WishLockLevel.admin


# Reusable correlated subqueries: aggregate stats over active persons per family.
# Used by sort registries, filter logic, and public family list endpoint.
FAMILY_PERSON_COUNT = (
    select(func.count(Person.id)).where(Person.family_id == Family.id, Person.deleted_at.is_(None)).correlate(Family).scalar_subquery()
)

FAMILY_MIN_AGE = (
    select(func.min(Person.age)).where(Person.family_id == Family.id, Person.deleted_at.is_(None)).correlate(Family).scalar_subquery()
)

FAMILY_MAX_AGE = (
    select(func.max(Person.age)).where(Person.family_id == Family.id, Person.deleted_at.is_(None)).correlate(Family).scalar_subquery()
)

# The family wish is now a Wish row (type=family, family_id set, no person).
# At most one active family wish exists per family (partial unique index), so
# this scalar subquery is unambiguous.
FAMILY_WISH = (
    select(Wish.description)
    .where(Wish.family_id == Family.id, Wish.type == WishType.family, Wish.deleted_at.is_(None))
    .correlate(Family)
    .scalar_subquery()
)

# /deleted-list variants of the two active-only aggregates above: a family's
# cascade delete soft-deletes its people and family wish, so the active-only
# expressions read 0 / NULL for every deleted family. These ignore
# deleted_at so the deleted view can still search, filter, and sort on the
# family's former wish and roster (the display-side counterparts are the
# include_deleted_children lookups in response_builders.py).
FAMILY_PERSON_COUNT_INCL_DELETED = select(func.count(Person.id)).where(Person.family_id == Family.id).correlate(Family).scalar_subquery()

# At most one family wish row exists per family in any state (active or
# soft-deleted) — attach_family_wish updates the active row in place and
# hard-deletes a soft-deleted remnant before creating a new one — so this
# scalar subquery is unambiguous.
FAMILY_WISH_INCL_DELETED = (
    select(Wish.description).where(Wish.family_id == Family.id, Wish.type == WishType.family).correlate(Family).scalar_subquery()
)


def active_claim_family_ids(*, donor_user_id: int | None = None, commitment_type: CommitmentType | None = None) -> Select[tuple[int]]:
    """Family ids with an active (non-deleted) claim — i.e. sponsored families.

    At most one active claim exists per family (partial unique index), so
    membership is unambiguous. Optionally scoped to a donor and/or claim
    commitment type. Used by the wish list's family_sponsored filter and sort
    field — the scope keywords apply to the filter only; the sort ranks by
    any active claim.
    """
    stmt = select(FamilyClaim.family_id).where(FamilyClaim.deleted_at.is_(None))
    if donor_user_id is not None:
        stmt = stmt.where(FamilyClaim.donor_user_id == donor_user_id)
    if commitment_type is not None:
        stmt = stmt.where(FamilyClaim.commitment_type == commitment_type)
    return stmt


def owner_family_sponsored(*, donor_user_id: int | None = None, commitment_type: CommitmentType | None = None) -> ColumnElement:
    """Boolean expression: the wish's owner family has an active claim.

    The owner family id is the person's family for person wishes, the
    wish's own family for family wishes (exactly one is set per wish, so
    the coalesce is never NULL on active wishes). Requires the shared
    Person/Wish joins of the wish list query.

    The keyword scopes narrow the claim that counts as sponsorship — the
    owner family must hold an active claim by *donor_user_id* and/or with
    the given *commitment_type* (both when given).
    """
    return func.coalesce(Person.family_id, Wish.family_id).in_(
        active_claim_family_ids(donor_user_id=donor_user_id, commitment_type=commitment_type)
    )


# ---------------------------------------------------------------------------
# List filter helpers (shared by the live and /deleted admin list endpoints
# so the two cannot drift apart)
# ---------------------------------------------------------------------------


def apply_family_list_filters(
    query: Query,
    *,
    search: str | None,
    search_name: str | None,
    search_contact: str | None,
    search_phone: str | None,
    search_wish: str | None,
    verification_status: FamilyVerificationStatus | None,
    wish_approval_status: WishApprovalStatus | None,
    min_person_count: int | None,
    max_person_count: int | None,
    cash_only: bool | None = None,
    wish_expr: ColumnElement = FAMILY_WISH,
    person_count_expr: ColumnElement = FAMILY_PERSON_COUNT,
) -> Query:
    """Apply the admin family list's search/status/count/cash-only filters to *query*.

    Each provided filter is ANDed together; ``search`` ORs across family
    name, contact, phone, the family wish, and the family's people (given
    name and note as substrings, role as a whole value — same closed-
    vocabulary rule as ``WISH_SEARCH_EXACT_FIELDS``, so "so" doesn't match
    "son"); targeted params search single fields.

    *wish_expr* and *person_count_expr* default to the active-only
    expressions (live list). The /deleted list passes the INCL_DELETED
    variants, because a family's cascade delete soft-deletes its wish and
    people. The people-search term itself always matches active roster rows
    only — a deleted family's cascade-soft-deleted people never match.
    """
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        person_conds = [Person.family_id == Family.id, Person.deleted_at.is_(None)]
        person_conds.append(
            or_(
                Person.given_name.ilike(pattern, escape="\\"),
                Person.role.cast(String).ilike(escape_like(search), escape="\\"),
                Person.note.ilike(pattern, escape="\\"),
            )
        )
        person_match = select(Person.id).where(*person_conds).correlate(Family).exists()
        query = query.filter(
            or_(
                Family.family_name.ilike(pattern, escape="\\"),
                Family.contact_name.ilike(pattern, escape="\\"),
                Family.phone_number.ilike(pattern, escape="\\"),
                wish_expr.ilike(pattern, escape="\\"),
                person_match,
            )
        )
    if search_name is not None:
        query = query.filter(Family.family_name.ilike(f"%{escape_like(search_name)}%", escape="\\"))
    if search_contact is not None:
        query = query.filter(Family.contact_name.ilike(f"%{escape_like(search_contact)}%", escape="\\"))
    if search_phone is not None:
        query = query.filter(Family.phone_number.ilike(f"%{escape_like(search_phone)}%", escape="\\"))
    if search_wish is not None:
        query = query.filter(wish_expr.ilike(f"%{escape_like(search_wish)}%", escape="\\"))
    if verification_status is not None:
        query = query.filter(Family.verification_status == verification_status)
    if wish_approval_status is not None:
        query = query.filter(family_approval_status_condition(Family, wish_approval_status))
    if min_person_count is not None:
        query = query.filter(person_count_expr >= min_person_count)
    if max_person_count is not None:
        query = query.filter(person_count_expr <= max_person_count)
    if cash_only is not None:
        query = query.filter(Family.cash_only.is_(cash_only))
    return query


def apply_person_list_filters(
    query: Query,
    *,
    search: str | None,
    search_name: str | None,
    search_role: str | None,
    search_note: str | None,
    search_wish: str | None,
    min_age: int | None,
    max_age: int | None,
) -> Query:
    """Apply the admin people list's search/age filters to *query*.

    Each provided filter is ANDed together; ``search`` ORs across given
    name, role, note, and wish descriptions — role matches as a whole
    (case-insensitive) value, never a substring (closed vocabulary, same
    rule as ``WISH_SEARCH_EXACT_FIELDS``; *search_role* likewise). The
    caller outer-joins Wish when *search* or *search_wish* is set (and
    deduplicates with ``distinct()`` in that case, since the join
    duplicates person rows).

    The join must not filter on ``Wish.deleted_at``: the /deleted list
    relies on it matching cascade-soft-deleted wishes, and the live list has
    always matched individually deleted wishes too.
    """
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(
            or_(
                Person.given_name.ilike(pattern, escape="\\"),
                Person.role.cast(String).ilike(escape_like(search), escape="\\"),
                Person.note.ilike(pattern, escape="\\"),
                Wish.description.ilike(pattern, escape="\\"),
            )
        )
    if search_name is not None:
        query = query.filter(Person.given_name.ilike(f"%{escape_like(search_name)}%", escape="\\"))
    if search_role is not None:
        query = query.filter(Person.role.cast(String).ilike(escape_like(search_role), escape="\\"))
    if search_note is not None:
        query = query.filter(Person.note.ilike(f"%{escape_like(search_note)}%", escape="\\"))
    if search_wish is not None:
        query = query.filter(Wish.description.ilike(f"%{escape_like(search_wish)}%", escape="\\"))
    if min_age is not None:
        query = query.filter(Person.age >= min_age)
    if max_age is not None:
        query = query.filter(Person.age <= max_age)
    return query


def apply_referrer_list_filters(query: Query, *, search: str | None, approval_status: ReferrerApprovalStatus | None) -> Query:
    """Apply the admin referrers list's search/status filters to *query*."""
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(Referrer.name.ilike(pattern, escape="\\"))
    if approval_status is not None:
        query = query.filter(Referrer.approval_status == approval_status)
    return query


FAMILY_SORT_FIELDS: dict[str, ColumnElement] = {
    "family_name": Family.family_name,
    "id": Family.id,
    "created_at": Family.created_at,
    "verification_status": Family.verification_status,
    "wish_approval_status": family_approval_status_rank(Family),
    "referrer_id": func.coalesce(Family.referrer_id, 0),
    "person_count": FAMILY_PERSON_COUNT,
}

# /deleted list variant: person_count reads the full roster, because the
# cascade delete soft-deletes the family's people (FAMILY_PERSON_COUNT would
# be 0 for every deleted family). Everything else sorts on family columns
# the cascade doesn't touch.
FAMILY_SORT_FIELDS_DELETED: dict[str, ColumnElement] = {
    **FAMILY_SORT_FIELDS,
    "person_count": FAMILY_PERSON_COUNT_INCL_DELETED,
}

# ---------------------------------------------------------------------------
# Claim lifecycle (admin sponsorships)
# ---------------------------------------------------------------------------

# The sponsorship lifecycle, in ascending sort order. ``fulfilled_at`` is the
# only boundary between active and fulfilled — an unpaid cash sponsorship is
# active (committed and in motion, just not paid for yet); the payment window is
# a refinement the admin list renders inside its Status cell, not a lifecycle
# state of its own. ``deleted_at`` outranks both, so a sponsorship fulfilled and
# then cancelled reads as cancelled.
CLAIM_LIFECYCLE_ACTIVE = 0
CLAIM_LIFECYCLE_FULFILLED = 1
CLAIM_LIFECYCLE_CANCELLED = 2

# ``status`` query-param value → rank. One definition drives both the status sort
# field and the status filter, so the ordering and the filtering cannot drift.
CLAIM_STATUS_RANKS: dict[str, int] = {
    "active": CLAIM_LIFECYCLE_ACTIVE,
    "fulfilled": CLAIM_LIFECYCLE_FULFILLED,
    "cancelled": CLAIM_LIFECYCLE_CANCELLED,
}


def claim_lifecycle_rank() -> ColumnElement:
    """CASE rank (0–2) for a claim's sponsorship lifecycle.

    Mirrors the admin sponsorships list's Status column: cancelled (soft-deleted)
    first, then fulfilled, then active. Distinct from
    ``response_builders.claim_status_for``, which has no cancelled state and
    refines active with a payment-expiry test.
    """
    return case(
        (FamilyClaim.deleted_at.isnot(None), CLAIM_LIFECYCLE_CANCELLED),
        (FamilyClaim.fulfilled_at.isnot(None), CLAIM_LIFECYCLE_FULFILLED),
        else_=CLAIM_LIFECYCLE_ACTIVE,
    )


CLAIM_SORT_FIELDS: dict[str, ColumnElement] = {
    "donor_display_name": User.display_name,
    "donor_email": User.email,
    "family_name": Family.family_name,
    "commitment_type": FamilyClaim.commitment_type,
    "created_at": FamilyClaim.created_at,
    "paid_at": FamilyClaim.paid_at,
    "deleted_at": FamilyClaim.deleted_at,
    # Derived lifecycle state, not a column — see claim_lifecycle_rank().
    "sponsorship_status": claim_lifecycle_rank(),
    "id": FamilyClaim.id,
}

INVITE_SORT_FIELDS: dict[str, ColumnElement] = {
    "code": ReferrerInviteToken.code,
    "id": ReferrerInviteToken.id,
    "created_at": ReferrerInviteToken.created_at,
    "expires_at": ReferrerInviteToken.expires_at,
}

PERSON_SORT_FIELDS: dict[str, ColumnElement] = {
    "given_name": Person.given_name,
    "age": Person.age,
    "id": Person.id,
    "created_at": Person.created_at,
    "family_id": Person.family_id,
}

REFERRER_SORT_FIELDS: dict[str, ColumnElement] = {
    "name": Referrer.name,
    "id": Referrer.id,
    "created_at": Referrer.created_at,
    "approved_at": Referrer.approved_at,
    "approval_status": Referrer.approval_status,
    "pickup_window": Referrer.pickup_window,
}

USER_SORT_FIELDS: dict[str, ColumnElement] = {
    "display_name": User.display_name,
    "email": User.email,
    "role": User.role,
    "id": User.id,
    "created_at": User.created_at,
}

WISH_SORT_FIELDS: dict[str, ColumnElement] = {
    "description": Wish.description,
    "type": Wish.type,
    "id": Wish.id,
    "size": Wish.size,
    "color": Wish.color,
    "purchased_at": Wish.purchased_at,
    "purchased_where": Wish.purchased_where,
    "received_at": Wish.received_at,
    "purchaser_note": Wish.purchaser_note,
    "printed_at": Wish.printed_at,
    "created_at": Wish.created_at,
    "person_given_name": Person.given_name,
    "person_role": Person.role,
    "person_age": Person.age,
    "person_note": Person.note,
    "family_name": _owner_family_column("family_name"),
    "family_contact_name": _owner_family_column("contact_name"),
    "family_phone_number": _owner_family_column("phone_number"),
    "family_address": _owner_family_column("address"),
    "family_verification_status": _owner_family_column("verification_status"),
    "family_bio": _owner_family_column("bio"),
    "family_referrer_notes": _owner_family_column("referrer_notes"),
    "family_cash_only": _owner_family_column("cash_only"),
    # Case rank: sponsored last in ascending order (matches the boolean's
    # natural False < True direction; the coalesce is never NULL on active
    # wishes).
    "family_sponsored": case((owner_family_sponsored(), 1), else_=0),
    "family_wish_approval_status": _owner_approval_status_rank(),
    "referrer_name": WISH_REFERRER.name,
    "referrer_phone_number": WISH_REFERRER.phone_number,
    "referrer_pickup_window": WISH_REFERRER.pickup_window,
    "assigned_to_name": ASSIGNED_USER.display_name,
}

# Sort fields the purchaser wish list accepts — the columns the purchaser UI
# can sort: no family-PII fields (family name/contact/phone/address,
# referrer identity and notes) and no assigned-to (always self).
# The owner-family fields reuse the admin wish list's coalesce expressions,
# so the purchaser query must join the shared Family/DIRECT_FAMILY/WISH_REFERRER
# aliases like the admin list does.
PURCHASER_WISH_SORT_FIELDS: dict[str, ColumnElement] = {
    "type": Wish.type,
    "description": Wish.description,
    "size": Wish.size,
    "color": Wish.color,
    "person_given_name": Person.given_name,
    "person_role": Person.role,
    "person_age": Person.age,
    "person_note": Person.note,
    "family_bio": _owner_family_column("bio"),
    "family_cash_only": _owner_family_column("cash_only"),
    "family_wish_approval_status": _owner_approval_status_rank(),
    "referrer_pickup_window": WISH_REFERRER.pickup_window,
    "purchased_at": Wish.purchased_at,
    "purchased_where": Wish.purchased_where,
    "received_at": Wish.received_at,
    "purchaser_note": Wish.purchaser_note,
    "printed_at": Wish.printed_at,
    "created_at": Wish.created_at,
}

# Owner-family columns exposed as wish list fields: item field name →
# Family column attribute. Both family paths are covered by the coalesce in
# _owner_family_column(); the global-search OR expands them to separate
# terms instead (wish_global_search_terms).
WISH_FAMILY_SEARCH_ATTRS: dict[str, str] = {
    "family_name": "family_name",
    "family_contact_name": "contact_name",
    "family_phone_number": "phone_number",
    "family_address": "address",
    "family_verification_status": "verification_status",
    "family_bio": "bio",
    "family_referrer_notes": "referrer_notes",
}

# Per-column text search: item field name → column expression. Enum and
# age columns are cast to text so they match as strings.
WISH_SEARCH_FIELDS: dict[str, ColumnElement] = {
    "description": Wish.description,
    "size": Wish.size,
    "color": Wish.color,
    "purchased_where": Wish.purchased_where,
    "purchaser_note": Wish.purchaser_note,
    "person_given_name": Person.given_name,
    "person_role": Person.role.cast(String),
    "person_age": Person.age.cast(String),
    "person_note": Person.note,
    **{field: _owner_family_column(attr, as_text=attr == "verification_status") for field, attr in WISH_FAMILY_SEARCH_ATTRS.items()},
    "referrer_name": WISH_REFERRER.name,
    "referrer_phone_number": WISH_REFERRER.phone_number,
    "assigned_to_name": ASSIGNED_USER.display_name,
}

# Per-column search fields matched as whole (case-insensitive) values
# instead of substrings: closed vocabularies where substring matching is
# surprising ("1" would match ages 10 and 12, "so" would match "son").
WISH_SEARCH_EXACT_FIELDS: frozenset[str] = frozenset({"person_role", "person_age", "family_verification_status"})


# Per-column date-range search: item field name → column expression. The
# datetime columns' day boundaries follow the Pacific-day convention
# (_pacific_day_start); the pure-date columns (purchased_at, received_at)
# compare by calendar day directly.
WISH_DATE_RANGE_FIELDS: dict[str, ColumnElement] = {
    "purchased_at": Wish.purchased_at,
    "received_at": Wish.received_at,
    "printed_at": Wish.printed_at,
    "created_at": Wish.created_at,
    "referrer_pickup_window": WISH_REFERRER.pickup_window,
}


def wish_global_search_terms(search: str) -> list[ColumnElement]:
    """ILIKE terms for the admin wish list's global search box.

    Covers every field in WISH_SEARCH_FIELDS. Owner-family fields keep
    both family paths as separate terms (the person's family OR the wish's
    direct family) instead of the single coalesced term used for
    per-column search, so the OR shape matches the existing family-name
    terms. Fields in ``WISH_SEARCH_EXACT_FIELDS`` (person_role, person_age,
    family_verification_status) match as whole (case-insensitive) values,
    never substrings — closed vocabularies, same rule as their per-column
    entries.
    """
    pattern = f"%{escape_like(search)}%"
    terms = [
        col.ilike(escape_like(search) if field in WISH_SEARCH_EXACT_FIELDS else pattern, escape="\\")
        for field, col in WISH_SEARCH_FIELDS.items()
        if field not in WISH_FAMILY_SEARCH_ATTRS
    ]
    for attr in WISH_FAMILY_SEARCH_ATTRS.values():
        exact = f"family_{attr}" in WISH_SEARCH_EXACT_FIELDS
        for family_alias in (Family, DIRECT_FAMILY):
            col = getattr(family_alias, attr)
            if attr == "verification_status":
                col = col.cast(String)
            terms.append(col.ilike(escape_like(search) if exact else pattern, escape="\\"))
    return terms


PUBLIC_FAMILY_SORT_FIELDS: dict[str, ColumnElement] = {
    "person_count": FAMILY_PERSON_COUNT,
    "min_age": FAMILY_MIN_AGE,
    "max_age": FAMILY_MAX_AGE,
}

EMAIL_SORT_FIELDS: dict[str, ColumnElement] = {
    "recipient_email": SentEmail.recipient_email,
    "kind": SentEmail.kind,
    "status": SentEmail.status,
    "sent_at": SentEmail.sent_at,
    "id": SentEmail.id,
}

RECEIVED_EMAIL_SORT_FIELDS: dict[str, ColumnElement] = {
    "from_email": ReceivedEmail.from_email,
    "subject": ReceivedEmail.subject,
    "received_at": ReceivedEmail.received_at,
    "read_at": ReceivedEmail.read_at,
    "id": ReceivedEmail.id,
}

EMAIL_PREFERENCE_SORT_FIELDS: dict[str, ColumnElement] = {
    "email": EmailPreference.email,
    "unsubscribed_at": EmailPreference.unsubscribed_at,
}

CAMPAIGN_RECIPIENT_SORT_FIELDS: dict[str, ColumnElement] = {
    "email": EmailCampaignRecipient.email,
    "source": EmailCampaignRecipient.source,
    "status": EmailCampaignRecipient.status,
    "sent_at": EmailCampaignRecipient.sent_at,
    "id": EmailCampaignRecipient.id,
}
