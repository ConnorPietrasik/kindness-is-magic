"""Sort/search infrastructure for list endpoints.

Sort-clause parsing, LIKE escaping, and the module-level sort/search field
registries — including the shared table aliases, the owner-family coalesce
helper, and the correlated aggregate subqueries behind them.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import ColumnElement, Select, String, and_, case, func, or_, select
from sqlalchemy.orm import Query, aliased
from sqlalchemy.orm.util import AliasedClass

from app.config import PACIFIC_UTC_OFFSET_HOURS
from app.models import (
    CommitmentType,
    DeliveryMethod,
    EmailCampaignRecipient,
    EmailPreference,
    Family,
    FamilyClaim,
    FamilyVerificationStatus,
    Person,
    DeliveryTime,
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


# Sorting helper


def build_sort_clause(
    sort_param: str | None,
    field_map: dict[str, ColumnElement],
    default_clause: ColumnElement,
) -> ColumnElement:
    """Parse a ``sort`` query param (``field`` or ``-field``) into a SQLAlchemy
    order-by clause via *field_map*; missing, empty, or unknown values return
    *default_clause* unchanged.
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

    Orders by the display-ID hierarchy keys (owner referrer with unassigned
    first, owner family, person — ROW_NUMBERs in DB-id order). Rows whose owner
    is not enumerated (display id would be ``"0"``) sort last in both
    directions; within one owner the family wish comes first, then type display
    order. *descending* reverses the keys; the ``Wish.id`` tie-breaker applies
    both directions.

    Callers must outer-join Person, the person's Family, and *direct_family*
    (the same joins as :func:`wish_grouped_order`; no soft-delete checks in the
    Family joins, so enumeration tests ``deleted_at`` explicitly).
    """

    def col(c: ColumnElement) -> ColumnElement:
        return c.desc() if descending else c.asc()

    # Enumeration mirrors compute_display_ids (exists + active + verified).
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


def family_display_order(*, descending: bool = False) -> list[ColumnElement]:
    """Display-ID hierarchy order for family list endpoints.

    Positions are ROW_NUMBERs in DB-``id`` order within the referrer
    partition, so ordering by (referrer, ``Family.id``) is the same order.
    Rows whose display id would not be enumerated (pending, rejected, or
    deleted) sort last in both directions. Use on a query over ``Family``
    (e.g. the claims list's joined ``Family``).
    """

    def col(c: ColumnElement) -> ColumnElement:
        return c.desc() if descending else c.asc()

    enumerated = and_(Family.deleted_at.is_(None), Family.verification_status == FamilyVerificationStatus.verified)
    return [enumerated.desc(), col(func.coalesce(Family.referrer_id, 0)), col(Family.id)]


def person_display_order(*, descending: bool = False) -> list[ColumnElement]:
    """Display-ID hierarchy order for people list endpoints.

    As :func:`family_display_order`, plus the person position within the
    family (again ``Person.id`` order). The caller must join ``Family`` on
    ``Person.family_id``; un-enumerated rows sort last in both directions.
    """

    def col(c: ColumnElement) -> ColumnElement:
        return c.desc() if descending else c.asc()

    enumerated = and_(
        Person.deleted_at.is_(None),
        Family.deleted_at.is_(None),
        Family.verification_status == FamilyVerificationStatus.verified,
    )
    return [
        enumerated.desc(),
        col(func.coalesce(Family.referrer_id, 0)),
        col(Family.id),
        col(Person.id),
    ]


# Search-pattern helper


def escape_like(value: str) -> str:
    """Escape LIKE/ILIKE wildcards so user search input matches literally.

    Without escaping, a ``%`` or ``_`` typed by the user acts as pattern
    syntax (a search for ``50%`` behaves like ``50``).  Pair the result
    with the ``escape="\\"` kwarg on the ilike/like call::

        pattern = f"%{escape_like(search)}%"
        query = query.filter(Wish.description.ilike(pattern, escape="\\"))
    """
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# Fixed UTC-8 Pacific day (config.py convention); date-range filters bucket by
# it so they match the rows shown.
PACIFIC_DAY_TZ = timezone(timedelta(hours=PACIFIC_UTC_OFFSET_HOURS))


def _pacific_day_start(day: date) -> datetime:
    """Start of a Pacific calendar day as a timezone-aware datetime."""
    return datetime(day.year, day.month, day.day, tzinfo=PACIFIC_DAY_TZ)


def pacific_today() -> date:
    """Today's Pacific calendar day (fixed UTC-8) — the default day for
    pure-date columns like ``Wish.purchased_at``."""
    return datetime.now(PACIFIC_DAY_TZ).date()


# Sort-field registries (module-level so they aren't rebuilt per request)

# Shared joins for the admin wish list query and its sort/search expressions.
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

# Family wish (type=family); at most one active per family (partial unique index).
FAMILY_WISH = (
    select(Wish.description)
    .where(Wish.family_id == Family.id, Wish.type == WishType.family, Wish.deleted_at.is_(None))
    .correlate(Family)
    .scalar_subquery()
)

# /deleted-list variants that ignore deleted_at, so the deleted view can still
# search, filter, and sort on the family's former wish and roster.
FAMILY_PERSON_COUNT_INCL_DELETED = select(func.count(Person.id)).where(Person.family_id == Family.id).correlate(Family).scalar_subquery()

# At most one family wish row per family in any state (attach_family_wish
# maintains that invariant).
FAMILY_WISH_INCL_DELETED = (
    select(Wish.description).where(Wish.family_id == Family.id, Wish.type == WishType.family).correlate(Family).scalar_subquery()
)

# Delivery person's display name; a deleted user sorts as unassigned (NULL),
# matching the list's name lookup.
DELIVERY_USER_NAME = (
    select(User.display_name).where(User.id == Family.delivery_user_id, User.deleted_at.is_(None)).correlate(Family).scalar_subquery()
)


def active_claim_family_ids(*, donor_user_id: int | None = None, commitment_type: CommitmentType | None = None) -> Select[tuple[int]]:
    """Family ids with an active (non-deleted) claim — i.e. sponsored families.

    At most one active claim exists per family (partial unique index), so
    membership is unambiguous. Optionally scoped to a donor and/or claim
    commitment type; the wish list's sponsored sort uses it unscoped.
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


# List filter helpers (shared by the live and /deleted admin list endpoints
# so the two cannot drift apart)

# Admin families `delivery_method` query param: an enum value, or "unset" for
# families with no method. Shared by both list routes and the filter helper
# so the accepted values cannot drift apart.
DeliveryMethodFilter = DeliveryMethod | Literal["unset"]

# Admin families `delivery_person` query param: a user id, or "assigned" /
# "unassigned" for any / no delivery person. Shared by both list routes and
# the filter helper so the accepted values cannot drift apart.
DeliveryPersonFilter = int | Literal["assigned", "unassigned"]

# Admin families `delivery_time` query param: an enum value, or "unset" for
# families with no delivery time. Shared by both list routes and the filter
# helper so the accepted values cannot drift apart.
DeliveryTimeFilter = DeliveryTime | Literal["unset"]


def apply_family_list_filters(
    query: Query,
    *,
    search: str | None,
    search_name: str | None,
    search_contact: str | None,
    search_phone: str | None,
    search_address: str | None,
    search_wish: str | None,
    verification_status: FamilyVerificationStatus | None,
    wish_approval_status: WishApprovalStatus | None,
    min_person_count: int | None,
    max_person_count: int | None,
    cash_only: bool | None = None,
    delivery_method: DeliveryMethodFilter | None = None,
    delivery_person: DeliveryPersonFilter | None = None,
    delivery_date_from: date | None = None,
    delivery_date_to: date | None = None,
    delivery_time: DeliveryTimeFilter | None = None,
    handed_off: bool | None = None,
    handed_off_at_from: date | None = None,
    handed_off_at_to: date | None = None,
    wish_expr: ColumnElement = FAMILY_WISH,
    person_count_expr: ColumnElement = FAMILY_PERSON_COUNT,
) -> Query:
    """Apply the admin family list filters to *query* (provided filters ANDed;
    ``search`` ORs across name, contact, phone, address, wish, and people).
    *wish_expr* / *person_count_expr* default to the active-only expressions;
    the /deleted list passes the INCL_DELETED variants.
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
                Family.address.ilike(pattern, escape="\\"),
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
    if search_address is not None:
        query = query.filter(Family.address.ilike(f"%{escape_like(search_address)}%", escape="\\"))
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
    if delivery_method is not None:
        if delivery_method == "unset":
            query = query.filter(Family.delivery_method.is_(None))
        else:
            query = query.filter(Family.delivery_method == delivery_method)
    if delivery_person is not None:
        if delivery_person == "assigned":
            query = query.filter(Family.delivery_user_id.isnot(None))
        elif delivery_person == "unassigned":
            query = query.filter(Family.delivery_user_id.is_(None))
        else:
            query = query.filter(Family.delivery_user_id == delivery_person)
    if delivery_date_from is not None:
        query = query.filter(Family.delivery_date >= delivery_date_from)
    if delivery_date_to is not None:
        query = query.filter(Family.delivery_date <= delivery_date_to)
    if delivery_time is not None:
        if delivery_time == "unset":
            query = query.filter(Family.delivery_time.is_(None))
        else:
            query = query.filter(Family.delivery_time == delivery_time)
    if handed_off is not None:
        if handed_off:
            query = query.filter(Family.handed_off_at.isnot(None))
        else:
            query = query.filter(Family.handed_off_at.is_(None))
    # Datetime column: from = start of that Pacific day (inclusive),
    # to = end of that Pacific day (exclusive next-day bound).
    if handed_off_at_from is not None:
        query = query.filter(Family.handed_off_at >= _pacific_day_start(handed_off_at_from))
    if handed_off_at_to is not None:
        query = query.filter(Family.handed_off_at < _pacific_day_start(handed_off_at_to + timedelta(days=1)))
    return query


def _person_wish_match(pattern: str) -> ColumnElement:
    """EXISTS over a person's wishes, active or deleted — the /deleted list
    relies on cascade-soft-deleted wish text matching, so no ``deleted_at``
    filter here."""
    return select(Wish.id).where(Wish.person_id == Person.id, Wish.description.ilike(pattern, escape="\\")).correlate(Person).exists()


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
    """Apply the admin people list's search/age filters to *query* (role matches
    as a whole value, never a substring). Wish conditions are EXISTS subqueries
    (see :func:`_person_wish_match`), so the query needs no Wish join and no
    row dedup.
    """
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(
            or_(
                Person.given_name.ilike(pattern, escape="\\"),
                Person.role.cast(String).ilike(escape_like(search), escape="\\"),
                Person.note.ilike(pattern, escape="\\"),
                _person_wish_match(pattern),
            )
        )
    if search_name is not None:
        query = query.filter(Person.given_name.ilike(f"%{escape_like(search_name)}%", escape="\\"))
    if search_role is not None:
        query = query.filter(Person.role.cast(String).ilike(escape_like(search_role), escape="\\"))
    if search_note is not None:
        query = query.filter(Person.note.ilike(f"%{escape_like(search_note)}%", escape="\\"))
    if search_wish is not None:
        query = query.filter(_person_wish_match(f"%{escape_like(search_wish)}%"))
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


def delivery_time_rank() -> ColumnElement:
    """CASE rank (0-2) for a family's delivery time, in day order.

    Sorts morning, then afternoon, then evening — not the enum's
    alphabetical order. Unset ranks last (3) so ascending keeps unset
    families after set ones.
    """
    return case(
        (Family.delivery_time == DeliveryTime.morning, 0),
        (Family.delivery_time == DeliveryTime.afternoon, 1),
        (Family.delivery_time == DeliveryTime.evening, 2),
        else_=3,
    )


FAMILY_SORT_FIELDS: dict[str, ColumnElement] = {
    "family_name": Family.family_name,
    "id": Family.id,
    "created_at": Family.created_at,
    "verification_status": Family.verification_status,
    "wish_approval_status": family_approval_status_rank(Family),
    "referrer_id": func.coalesce(Family.referrer_id, 0),
    "address": Family.address,
    "person_count": FAMILY_PERSON_COUNT,
    # Cast to text so the sort is alphabetical; enum order is declaration order.
    "delivery_method": Family.delivery_method.cast(String),
    "delivery_user_name": DELIVERY_USER_NAME,
    "delivery_date": Family.delivery_date,
    # Chronological, not alphabetical — see delivery_time_rank().
    "delivery_time": delivery_time_rank(),
    "handed_off_at": Family.handed_off_at,
}

# /deleted variant: person_count reads the full roster (the cascade delete
# soft-deletes the family's people).
FAMILY_SORT_FIELDS_DELETED: dict[str, ColumnElement] = {
    **FAMILY_SORT_FIELDS,
    "person_count": FAMILY_PERSON_COUNT_INCL_DELETED,
}

# Claim lifecycle (admin sponsorships)

# Sponsorship lifecycle sort ranks: fulfilled_at is the only active/fulfilled
# boundary (an unpaid cash sponsorship is still active); deleted_at outranks both.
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
    # Sponsored sorts last ascending (matches the boolean's False < True).
    "family_sponsored": case((owner_family_sponsored(), 1), else_=0),
    "family_wish_approval_status": _owner_approval_status_rank(),
    "referrer_name": WISH_REFERRER.name,
    "referrer_phone_number": WISH_REFERRER.phone_number,
    "referrer_pickup_window": WISH_REFERRER.pickup_window,
    "assigned_to_name": ASSIGNED_USER.display_name,
}

# Purchaser-sortable fields — no family-PII fields, no assigned-to (always self).
# Owner-family fields reuse the admin list's coalesce expressions, so the
# purchaser query joins the same aliases.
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

# Owner-family wish list fields: item field name → Family column attribute.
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

# Closed-vocabulary fields matched as whole values — substring matching would
# surprise ("1" would match ages 10 and 12).
WISH_SEARCH_EXACT_FIELDS: frozenset[str] = frozenset({"person_role", "person_age", "family_verification_status"})


# Per-column date-range search: item field name → column expression.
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
