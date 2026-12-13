"""Admin CRUD routes for Referrer Invite Tokens.

All endpoints are guarded with ``require_admin``.
"""

import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import or_ as sql_or
from sqlalchemy.orm import Session

from app.auth import INVITE_EXPIRY_HOURS
from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.mail import build_invite_reminder_email, send_email
from app.models import EmailKind, Referrer, ReferrerInviteToken, User
from app.permissions import require_admin
from app.rate_limit import limiter
from app.response_builders import get_or_404
from app.schemas import InviteListResponse, ReferrerInviteRemindResponse, ReferrerInviteSummary
from app.search_sort import INVITE_SORT_FIELDS, build_sort_clause, escape_like

logger = logging.getLogger(__name__)

invite_admin_router = APIRouter(
    prefix="/api/admin/invites",
    tags=["admin-invites"],
)


def _build_invite_summary(
    invite: ReferrerInviteToken,
    admin_map: dict[int, str],
    referrer_map: dict[int, tuple[str, "Referrer.approval_status"]],
) -> ReferrerInviteSummary:
    """Build a ReferrerInviteSummary from a token row using pre-loaded maps."""
    created_by_name = admin_map.get(invite.created_by_admin_id) if invite.created_by_admin_id else None

    redeemed = invite.redeemed_by_user_id is not None
    referrer_name: str | None = None
    approval_status = None
    if invite.redeemed_by_referrer_id is not None:
        ref_data = referrer_map.get(invite.redeemed_by_referrer_id)
        if ref_data is not None:
            referrer_name, approval_status = ref_data

    return ReferrerInviteSummary(
        id=invite.id,
        code=invite.code,
        family_limit=invite.family_limit,
        locked_email=invite.locked_email,
        expires_at=invite.expires_at,
        created_at=invite.created_at,
        created_by_admin_name=created_by_name,
        redeemed=redeemed,
        redeemed_by_referrer_name=referrer_name,
        referrer_approval_status=approval_status,
    )


def _resolve_invite_relations(invite: ReferrerInviteToken, db: Session):
    """Resolve admin and referrer lookups for a single invite (get/revoke/extend endpoints)."""
    admin_map: dict[int, str] = {}
    if invite.created_by_admin_id is not None:
        admin = db.get(User, invite.created_by_admin_id)
        if admin is not None and admin.deleted_at is None:
            admin_map[invite.created_by_admin_id] = admin.display_name

    referrer_map: dict[int, tuple[str, "Referrer.approval_status"]] = {}
    if invite.redeemed_by_referrer_id is not None:
        ref = db.get(Referrer, invite.redeemed_by_referrer_id)
        if ref is not None and ref.deleted_at is None:
            referrer_map[invite.redeemed_by_referrer_id] = (ref.name, ref.approval_status)

    return admin_map, referrer_map


@invite_admin_router.get("")
def list_invites(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    redeemed: bool | None = Query(None),
    expired: bool | None = Query(None),
    search: str | None = Query(None),
    columns: str | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> InviteListResponse:
    """List all invite tokens with optional filters.

    ``expired`` is about codes that lapsed *unused*: a redeemed token's expiry is
    inert (the code is spent), so redeemed rows never read as expired — the same
    rule the UI's ``isExpiredInvite()`` follows.
    """
    query = db.query(ReferrerInviteToken)

    if redeemed is not None:
        if redeemed:
            query = query.filter(ReferrerInviteToken.redeemed_by_user_id.isnot(None))
        else:
            query = query.filter(ReferrerInviteToken.redeemed_by_user_id.is_(None))

    now = datetime.now(timezone.utc)
    if expired is not None:
        if expired:
            query = query.filter(
                ReferrerInviteToken.redeemed_by_user_id.is_(None),
                ReferrerInviteToken.expires_at < now,
            )
        else:
            query = query.filter(
                sql_or(
                    ReferrerInviteToken.redeemed_by_user_id.isnot(None),
                    ReferrerInviteToken.expires_at >= now,
                )
            )

    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(
            sql_or(
                ReferrerInviteToken.code.ilike(pattern, escape="\\"),
                ReferrerInviteToken.locked_email.ilike(pattern, escape="\\"),
            )
        )

    total = query.count()

    sort_clause = build_sort_clause(sort, INVITE_SORT_FIELDS, ReferrerInviteToken.id.desc())
    invites = query.order_by(sort_clause, ReferrerInviteToken.id).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookups — skip queries for columns the client doesn't need
    cols = ColumnRequest.parse(columns)

    admin_map: dict[int, str] = {}
    if cols.needs("created_by_admin_name"):
        admin_ids = {inv.created_by_admin_id for inv in invites if inv.created_by_admin_id is not None}
        if admin_ids:
            admins = db.query(User).filter(User.id.in_(admin_ids), User.deleted_at.is_(None)).all()
            admin_map = {a.id: a.display_name for a in admins}

    referrer_map: dict[int, tuple[str, Referrer.approval_status]] = {}
    if cols.needs("redeemed_by_referrer_name", "referrer_approval_status"):
        referrer_ids = {inv.redeemed_by_referrer_id for inv in invites if inv.redeemed_by_referrer_id is not None}
        if referrer_ids:
            refs = db.query(Referrer).filter(Referrer.id.in_(referrer_ids), Referrer.deleted_at.is_(None)).all()
            referrer_map = {r.id: (r.name, r.approval_status) for r in refs}

    items = [_build_invite_summary(inv, admin_map, referrer_map) for inv in invites]

    return column_filtered_page(
        items, columns, model=ReferrerInviteSummary, key="invites", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@invite_admin_router.get("/{invite_id}")
def get_invite(
    invite_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerInviteSummary:
    """Get a single invite token by id."""
    invite = get_or_404(db, ReferrerInviteToken, invite_id, "Invite not found")
    admin_map, referrer_map = _resolve_invite_relations(invite, db)
    return _build_invite_summary(invite, admin_map, referrer_map)


@invite_admin_router.post("/{invite_id}/revoke", status_code=200)
def revoke_invite(
    invite_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerInviteSummary:
    """Revoke an unredeemed invite by setting expires_at to now."""
    invite = get_or_404(db, ReferrerInviteToken, invite_id, "Invite not found")

    if invite.redeemed_by_user_id is not None:
        raise HTTPException(status_code=400, detail="This invite has already been used and can't be revoked")

    invite.expires_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(invite)

    logger.info("Admin revoked invite %s (id=%s)", invite.code, invite_id)
    admin_map, referrer_map = _resolve_invite_relations(invite, db)
    return _build_invite_summary(invite, admin_map, referrer_map)


@invite_admin_router.post("/{invite_id}/extend", status_code=200)
def extend_invite(
    invite_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReferrerInviteSummary:
    """Re-arm an unredeemed invite by extending ``expires_at`` to the full invite window.

    The code itself is unchanged, so an invitee can still register with the code
    already printed in their email. Any unredeemed token is eligible: revocation
    and natural expiry are the same stored state, so this doubles as the undo for
    a revoke. Repeatable — each call re-anchors the window at now.

    Named "extend", not "refresh": nothing rotates here — the code is deliberately
    unchanged, only its deadline moves. ("Refresh" is the session-token verb.)
    """
    invite = get_or_404(db, ReferrerInviteToken, invite_id, "Invite not found")

    if invite.redeemed_by_user_id is not None:
        raise HTTPException(status_code=400, detail="This invite has already been used and can't be extended")

    invite.expires_at = datetime.now(timezone.utc) + timedelta(hours=INVITE_EXPIRY_HOURS)
    db.commit()
    db.refresh(invite)

    logger.info("Admin extended invite %s (id=%s)", invite.code, invite_id)
    admin_map, referrer_map = _resolve_invite_relations(invite, db)
    return _build_invite_summary(invite, admin_map, referrer_map)


@invite_admin_router.post("/{invite_id}/remind", status_code=200)
@limiter.limit("5/minute")
async def remind_invite(
    request: Request,
    invite_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> ReferrerInviteRemindResponse:
    """Remind a pending email-locked invitee: re-arm a lapsed code, then re-send the invite email.

    Only meaningful for an unredeemed token with a ``locked_email`` — that
    address is the recipient, and the code + Get Started link are the point
    (400 otherwise). A lapsed or revoked invite is re-armed to the full
    window first (the same rule as extend) so the link the reminder carries
    is live; a still-valid invite keeps its existing expiry. The re-arm
    commits before the send — a registration that follows the email must
    see the new expiry, not the lapsed one.

    The send goes through the shared ``send_email`` path (unsubscribe gate,
    sent-email log, kind ``referrer_invite_reminder``) and never raises:
    a blocked send returns 200 with ``email_error`` (the re-arm still
    applied), mirroring the create flow's soft-failure convention. The
    5/minute guard is for accidental double-clicks — each call is a real
    email.
    """
    invite = get_or_404(db, ReferrerInviteToken, invite_id, "Invite not found")

    if invite.redeemed_by_user_id is not None:
        raise HTTPException(status_code=400, detail="This invite has already been used and can't be reminded")
    if invite.locked_email is None:
        raise HTTPException(status_code=400, detail="This invite has no locked email address to remind")

    now = datetime.now(timezone.utc)
    re_armed = invite.expires_at < now
    if re_armed:
        invite.expires_at = now + timedelta(hours=INVITE_EXPIRY_HOURS)
        db.commit()
        db.refresh(invite)

    html_body = build_invite_reminder_email(
        code=invite.code,
        family_limit=invite.family_limit,
        expires_at=invite.expires_at,
        email=invite.locked_email,
    )
    result = await send_email(
        to=invite.locked_email,
        subject="Reminder: you're invited to join Kindness Is Magic",
        html_body=html_body,
        db=db,
        kind=EmailKind.referrer_invite_reminder,
        user_id=admin.id,
    )
    email_error: str | None = None
    if not result["sent"]:
        if result["reason"] == "unsubscribed":
            email_error = "Email not sent (recipient unsubscribed)."
        else:
            email_error = "Email not sent (SMTP error)."

    # No email address in the log — PII rule; the code identifies the invite.
    logger.info("Admin reminded pending invite %s (id=%s, re_armed=%s)", invite.code, invite_id, re_armed)
    admin_map, referrer_map = _resolve_invite_relations(invite, db)
    summary = _build_invite_summary(invite, admin_map, referrer_map)
    return ReferrerInviteRemindResponse(**summary.model_dump(), email_error=email_error)
