"""Admin CRUD routes for Users and CSV Import.

All endpoints are guarded with ``require_admin``.
"""

import asyncio
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.models import Family, RefreshToken, Referrer, User, UserRole, Wish
from app.permissions import require_admin
from app.response_builders import (
    _CLEAR,
    _resolve_sentinels,
    build_user_detail,
    get_active_or_404,
    get_or_404,
    partial_update,
)
from app.schemas import (
    AdminUserCreate,
    AdminUserUpdate,
    UserDetail,
    UserDropdownItem,
    UserListResponse,
    UserPasswordReset,
)
from app.search_sort import USER_SORT_FIELDS, build_sort_clause, escape_like
from app.user_validation import validate_user_role_consistency

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Admin — CSV Import
# ---------------------------------------------------------------------------

csv_admin_router = APIRouter(
    prefix="/api/admin",
    tags=["admin-csv"],
)


csv_sample = """# referrers
name,family_limit,phone_number
John Smith,10,555-0001
Jane Doe,15,555-0002

# families
referrer_name,family_name,family_wish,contact_name,bio,address,phone_number,fully_approved
John Smith,The Johnsons,A fleece blanket,Mom Johnson,Family of four,123 Oak St,555-1111,yes
Jane Doe,The Smiths,A coffee maker,Dad Smith,Young family,456 Main St,555-2222,

# people
family_name,given_name,age,wish,size,color,fun_wish,role,note
The Johnsons,Mom,34,Black bathrobe,M,Black,,mother,
The Johnsons,Dad,36,Electric shaving kit,,,,father,
The Johnsons,Alice,8,Backpack,,Red,Doll set,daughter,
The Johnsons,Bob,12,Tennis shoes,3Y,,Board game,son,Allergic to peanuts
The Smiths,Dad,38,Home tool kit,,,,father,
The Smiths,Charlie,5,Winter coat,5,Blue,Puzzle,son,

# users
email,password,role,referrer_name_or_id,family_name_or_id,display_name
john@example.com,Password123!,referrer,John Smith,,John S.
jane@example.com,Password123!,referrer,Jane Doe,,Jane D.
mom@example.com,Password123!,family,,The Johnsons,Mom Johnson
dad@example.com,Password123!,family,,The Smiths,Dad Smith
delivery@example.com,Password123!,delivery,,,"""


@csv_admin_router.get("/csv-sample")
def get_csv_sample(_admin: User = Depends(require_admin)):
    """Return a sample CSV template for admin reference."""
    return {"csv_template": csv_sample}


@csv_admin_router.post("/import-csv")
async def import_csv_data(
    request: Request,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict:
    """Import a CSV file (raw body) to bulk-create referrers, families, people, and users.

    The CSV uses section headers (``# referrers``, ``# families``, ``# people``,
    ``# users``) to group rows by entity type.
    """
    raw = await request.body()
    if not raw.strip():
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        content = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        content = raw.decode("latin-1")

    from app.csv_import import import_csv as do_import

    summary = await asyncio.to_thread(do_import, db, content, admin_id=_admin.id)
    logger.info(
        "Admin %s imported CSV — R:%d F:%d P:%d U:%d (errors: R:%d F:%d P:%d U:%d)",
        _admin.id,
        summary.referrers_created,
        summary.families_created,
        summary.people_created,
        summary.users_created,
        summary.referrers_errors,
        summary.families_errors,
        summary.people_errors,
        summary.users_errors,
    )
    if summary.unknown_sections:
        logger.warning(
            "Admin %s CSV import skipped unrecognized section(s): %s",
            _admin.id,
            ", ".join(summary.unknown_sections),
        )
    return summary.to_dict()


# ---------------------------------------------------------------------------
# Admin — Users
# ---------------------------------------------------------------------------

user_admin_router = APIRouter(
    prefix="/api/admin/users",
    tags=["admin-users"],
)


def _active_admin_count(db: Session) -> int:
    """Count active (non-soft-deleted) admin users."""
    return db.query(User).filter(User.role == UserRole.admin, User.deleted_at.is_(None)).count()


def _apply_role_filter(query, roles: str | None):
    """Apply role filtering to a user query.

    ``roles`` is comma-separated for multi-role filtering
    (e.g. ``roles=admin,purchaser``).
    """
    if roles is not None:
        role_values = []
        for raw in roles.split(","):
            name = raw.strip()
            if not name:
                continue
            try:
                role_values.append(UserRole(name))
            except ValueError:
                raise HTTPException(status_code=422, detail=f"Invalid role: {name}")
        if role_values:
            query = query.filter(User.role.in_(role_values))
    return query


def _apply_user_search(query, search: str | None):
    """Apply the admin user list's email/display-name search to *query*."""
    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(
            or_(
                User.email.ilike(pattern, escape="\\"),
                User.display_name.ilike(pattern, escape="\\"),
            )
        )
    return query


@user_admin_router.get("/dropdown")
def get_users_dropdown(
    roles: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[UserDropdownItem]:
    """Return all active users as minimal {id, display_name} entries.

    Optional ``roles`` query param filters by comma-separated role names
    (e.g. ``roles=delivery`` or ``roles=admin,purchaser``).
    """
    query = db.query(User).filter(User.deleted_at.is_(None))
    query = _apply_role_filter(query, roles)
    users = query.order_by(User.id).all()
    return [UserDropdownItem(id=u.id, display_name=u.display_name) for u in users]


@user_admin_router.get("", response_model_exclude_unset=True)
def list_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    roles: str | None = Query(None),
    search: str | None = Query(None),
    columns: str | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserListResponse:
    """List active (non-deleted) users.

    ``roles`` is an optional comma-separated role filter
    (e.g. ``roles=admin,purchaser``).
    """
    query = db.query(User).filter(User.deleted_at.is_(None))
    query = _apply_role_filter(query, roles)
    query = _apply_user_search(query, search)
    total = query.count()

    sort_clause = build_sort_clause(sort, USER_SORT_FIELDS, User.id.asc())
    users = query.order_by(sort_clause, User.id).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookups — skip queries for columns the client doesn't need
    cols = ColumnRequest.parse(columns)

    referrer_map: dict[int, str] = {}
    if cols.needs("referrer_name"):
        referrer_ids = {u.referrer_id for u in users if u.referrer_id is not None}
        if referrer_ids:
            for ref in db.query(Referrer).filter(Referrer.id.in_(referrer_ids), Referrer.deleted_at.is_(None)).all():
                referrer_map[ref.id] = ref.name

    family_map: dict[int, str] = {}
    if cols.needs("family_name"):
        family_ids = {u.family_id for u in users if u.family_id is not None}
        if family_ids:
            for fam in db.query(Family).filter(Family.id.in_(family_ids), Family.deleted_at.is_(None)).all():
                family_map[fam.id] = fam.family_name

    items = [UserDetail(**build_user_detail(u, db, referrer_map=referrer_map, family_map=family_map)) for u in users]

    return column_filtered_page(
        items, columns, model=UserDetail, key="users", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@user_admin_router.get("/deleted", response_model_exclude_unset=True)
def list_deleted_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    roles: str | None = Query(None),
    search: str | None = Query(None),
    columns: str | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserListResponse:
    """List soft-deleted users.

    ``roles`` is an optional comma-separated role filter. Accepts the same
    search/sort params as the live list.
    """
    query = db.query(User).filter(User.deleted_at.isnot(None))
    query = _apply_role_filter(query, roles)
    query = _apply_user_search(query, search)
    total = query.count()
    sort_clause = build_sort_clause(sort, USER_SORT_FIELDS, User.deleted_at.desc())
    users = query.order_by(sort_clause, User.id).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookups
    cols = ColumnRequest.parse(columns)

    referrer_map: dict[int, str] = {}
    if cols.needs("referrer_name"):
        referrer_ids = {u.referrer_id for u in users if u.referrer_id is not None}
        if referrer_ids:
            for ref in db.query(Referrer).filter(Referrer.id.in_(referrer_ids), Referrer.deleted_at.is_(None)).all():
                referrer_map[ref.id] = ref.name

    family_map: dict[int, str] = {}
    if cols.needs("family_name"):
        family_ids = {u.family_id for u in users if u.family_id is not None}
        if family_ids:
            for fam in db.query(Family).filter(Family.id.in_(family_ids), Family.deleted_at.is_(None)).all():
                family_map[fam.id] = fam.family_name

    items = [UserDetail(**build_user_detail(u, db, referrer_map=referrer_map, family_map=family_map)) for u in users]

    return column_filtered_page(
        items, columns, model=UserDetail, key="users", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@user_admin_router.get("/{user_id}")
def get_user(
    user_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserDetail:
    user = get_active_or_404(db, User, user_id, "User not found")
    return UserDetail(**build_user_detail(user, db))


@user_admin_router.post("", status_code=201)
def create_user(
    body: AdminUserCreate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserDetail:
    # Role-FK consistency
    errors = validate_user_role_consistency(body.role, body.referrer_id, body.family_id)
    if errors:
        raise HTTPException(status_code=422, detail=errors)

    # FK targets must exist and not be soft-deleted
    if body.referrer_id is not None:
        ref = get_or_404(db, Referrer, body.referrer_id, "Referrer not found")
        if ref.deleted_at is not None:
            raise HTTPException(status_code=422, detail="Referrer has already been deleted")
    if body.family_id is not None:
        fam = get_or_404(db, Family, body.family_id, "Family not found")
        if fam.deleted_at is not None:
            raise HTTPException(status_code=422, detail="Family has already been deleted")

    # Check for duplicate email
    existing = db.query(User).filter(User.email == body.email).first()
    if existing:
        raise HTTPException(status_code=409, detail="Email already in use")

    user = User(
        email=body.email,
        hashed_password=get_password_hash(body.password),
        role=body.role,
        display_name=body.display_name,
        referrer_id=body.referrer_id,
        family_id=body.family_id,
        deleted_at=None,
    )
    db.add(user)
    db.flush()

    # Override with referrer name if this is a referrer user and no explicit display_name
    if body.role == UserRole.referrer and body.referrer_id and not body.display_name:
        ref = db.get(Referrer, body.referrer_id)
        if ref:
            user.display_name = ref.name

    db.commit()
    db.refresh(user)
    logger.info("Admin created user (id=%s)", user.id)
    return UserDetail(**build_user_detail(user, db))


@user_admin_router.patch("/{user_id}")
def update_user(
    user_id: int,
    body: AdminUserUpdate,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserDetail:
    # Intentionally uses get_or_404 (not get_active_or_404) so admins can modify soft-deleted users.
    user = get_or_404(db, User, user_id, "User not found")

    # Never allow the last active admin to be demoted away from the admin role.
    if (
        body.role is not None
        and body.role != UserRole.admin
        and user.role == UserRole.admin
        and user.deleted_at is None
        and _active_admin_count(db) == 1
    ):
        raise HTTPException(
            status_code=409,
            detail="Cannot demote the last active admin. Create or promote another admin first.",
        )

    # Resolve sentinels so validation sees the effective values (0/'' → _CLEAR).
    update_data = body.model_dump(exclude_unset=True)
    resolved = _resolve_sentinels(user, update_data)
    raw_ref = resolved.get("referrer_id", user.referrer_id) if "referrer_id" in resolved else user.referrer_id
    raw_fam = resolved.get("family_id", user.family_id) if "family_id" in resolved else user.family_id
    new_referrer_id = None if raw_ref is _CLEAR else raw_ref
    new_family_id = None if raw_fam is _CLEAR else raw_fam

    # Validate role-FK consistency whenever role or FK fields touch.
    # Use the effective role (updated or current) against the effective FK values.
    effective_role = body.role if body.role is not None else user.role
    if body.role is not None or "referrer_id" in update_data or "family_id" in update_data:
        errors = validate_user_role_consistency(effective_role, new_referrer_id, new_family_id)
        if errors:
            raise HTTPException(status_code=422, detail=errors)

    # FK targets must exist and not be soft-deleted
    if new_referrer_id is not None:
        ref = get_or_404(db, Referrer, new_referrer_id, "Referrer not found")
        if ref.deleted_at is not None:
            raise HTTPException(status_code=422, detail="Referrer has already been deleted")
    if new_family_id is not None:
        fam = get_or_404(db, Family, new_family_id, "Family not found")
        if fam.deleted_at is not None:
            raise HTTPException(status_code=422, detail="Family has already been deleted")

    partial_update(user, body)
    db.commit()
    db.refresh(user)
    logger.info("Admin updated user (id=%s)", user_id)
    return UserDetail(**build_user_detail(user, db))


@user_admin_router.post("/{user_id}/restore", status_code=200)
def restore_user(
    user_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserDetail:
    user = get_or_404(db, User, user_id, "User not found")
    if user.deleted_at is None:
        raise HTTPException(status_code=400, detail="User hasn't been deleted")
    user.deleted_at = None
    db.commit()
    db.refresh(user)
    logger.info("Admin restored user (id=%s)", user_id)
    return UserDetail(**build_user_detail(user, db))


@user_admin_router.post("/{user_id}/reset-password", status_code=200)
def reset_user_password(
    user_id: int,
    body: UserPasswordReset,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> UserDetail:
    user = get_or_404(db, User, user_id, "User not found")
    user.hashed_password = get_password_hash(body.password)

    # Invalidate all refresh tokens (force re-login on all devices)
    db.query(RefreshToken).filter(
        RefreshToken.user_id == user.id,
    ).delete(synchronize_session="fetch")

    db.commit()
    db.refresh(user)
    logger.info("Admin reset password for user (id=%s)", user_id)
    return UserDetail(**build_user_detail(user, db))


@user_admin_router.delete("/{user_id}", status_code=204)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> Response:
    user = get_active_or_404(db, User, user_id, "User not found")

    # Never allow the last active admin to be deleted (it would leave the app
    # with no way to manage users, and the bootstrap seeder won't revive the
    # soft-deleted ADMIN_EMAIL row).
    if user.role == UserRole.admin and _active_admin_count(db) == 1:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete the last active admin. Create or promote another admin first.",
        )

    user.deleted_at = datetime.now(timezone.utc)
    # Invalidate all refresh tokens (force re-login on all devices), so a
    # later restore cannot silently re-activate pre-disable sessions.
    db.query(RefreshToken).filter(
        RefreshToken.user_id == user_id,
    ).delete(synchronize_session="fetch")
    # Unassign delivery families so they are not orphaned — capture the
    # affected ids first so each cleared assignment is auditable.
    unassigned_delivery_family_ids = [fam_id for (fam_id,) in db.query(Family.id).filter(Family.delivery_user_id == user_id).all()]
    db.query(Family).filter(Family.delivery_user_id == user_id).update({Family.delivery_user_id: None}, synchronize_session=False)
    # Unassign purchaser wishes so they are not orphaned — capture the
    # affected ids first so the bulk unassignment is auditable.
    unassigned_wish_ids = [wish_id for (wish_id,) in db.query(Wish.id).filter(Wish.assigned_to_id == user_id).all()]
    db.query(Wish).filter(Wish.assigned_to_id == user_id).update({Wish.assigned_to_id: None}, synchronize_session=False)
    db.commit()
    logger.info("Admin soft-deleted user (id=%s)", user_id)
    for fam_id in unassigned_delivery_family_ids:
        logger.info(
            "Family delivery assignment changed",
            extra={
                "event": "family_delivery_assigned",
                "family_id": fam_id,
                "from_delivery_user": user_id,
                "to_delivery_user": None,
                "reason": "user_deleted",
            },
        )
    if unassigned_wish_ids:
        logger.info(
            "Wish assignments cleared",
            extra={
                "event": "wishes_unassigned",
                "reason": "user_deleted",
                "wish_ids": sorted(unassigned_wish_ids),
                "count": len(unassigned_wish_ids),
            },
        )
    return Response(status_code=204)
