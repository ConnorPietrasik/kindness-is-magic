"""Admin routes for the sent-email log.

All endpoints are guarded with ``require_admin``.
"""

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.column_filter import ColumnRequest, column_filtered_page
from app.database import get_db
from app.mail import CUSTOM_EMAIL_DEFAULT_SUBJECT, MAIL_FROM, MAIL_FROM_NAME, render_custom_message_html, send_email
from app.models import EmailKind, EmailPreference, EmailStatus, SentEmail, User
from app.permissions import require_admin
from app.rate_limit import limiter
from app.response_builders import get_or_404
from app.schemas import (
    AdminResubscribeRequest,
    AdminSendEmailRequest,
    AdminSendEmailResult,
    EmailListResponse,
    EmailPreferenceListResponse,
    EmailPreferenceSummary,
    EmailSenderInfo,
    SentEmailDetail,
    SentEmailSummary,
)
from app.search_sort import EMAIL_PREFERENCE_SORT_FIELDS, EMAIL_SORT_FIELDS, build_sort_clause, escape_like

logger = logging.getLogger(__name__)

email_admin_router = APIRouter(
    prefix="/api/admin/emails",
    tags=["admin-emails"],
)


@email_admin_router.get("", response_model_exclude_unset=True)
def list_sent_emails(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    kind: EmailKind | None = Query(None),
    status: EmailStatus | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> EmailListResponse:
    """List the full sent-email log with optional filters (newest first by default)."""
    query = db.query(SentEmail)

    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(SentEmail.recipient_email.ilike(pattern, escape="\\"))

    if kind is not None:
        query = query.filter(SentEmail.kind == kind)

    if status is not None:
        query = query.filter(SentEmail.status == status)

    total = query.count()

    sort_clause = build_sort_clause(sort, EMAIL_SORT_FIELDS, SentEmail.sent_at.desc())
    emails = query.order_by(sort_clause, SentEmail.id.desc()).offset((page - 1) * page_size).limit(page_size).all()

    # Conditional lookup — skip the users query for columns the client doesn't need.
    # Soft-delete-aware: a deleted actor shows sender_name=None.
    cols = ColumnRequest.parse(columns)

    sender_map: dict[int, str] = {}
    if cols.needs("sender_name"):
        user_ids = {e.user_id for e in emails if e.user_id is not None}
        if user_ids:
            users = db.query(User).filter(User.id.in_(user_ids), User.deleted_at.is_(None)).all()
            sender_map = {u.id: u.display_name for u in users}

    items = [
        SentEmailSummary(
            id=e.id,
            recipient_email=e.recipient_email,
            subject=e.subject,
            kind=e.kind,
            status=e.status,
            failure_reason=e.failure_reason,
            sent_at=e.sent_at,
            sender_name=sender_map.get(e.user_id) if e.user_id is not None else None,
        )
        for e in emails
    ]

    return column_filtered_page(
        items, columns, model=SentEmailSummary, key="emails", total=total, page=page, page_size=page_size, always_include={"id"}
    )


@email_admin_router.post("/send")
@limiter.limit("5/minute")
async def send_custom_email(
    request: Request,
    body: AdminSendEmailRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> AdminSendEmailResult:
    """Send a freeform email to any recipient.

    Reuses the shared ``send_email`` path as-is: the unsubscribe gate
    covers the whole envelope (To + Cc + Bcc — any unsubscribed address
    blocks the send and the response names the matching addresses), the
    branded wrap + unsubscribe footer are included, and one ``SentEmail``
    row (kind ``custom_message``) records the attempt with the acting
    admin as the user — including the subject, body, and envelope, so the
    history page can show what was (attempted to be) sent.
    """
    recipient = body.recipient_email.strip().lower()
    subject = (body.subject or "").strip() or CUSTOM_EMAIL_DEFAULT_SUBJECT
    html_body = render_custom_message_html(body.message)

    result = await send_email(
        to=recipient,
        subject=subject,
        html_body=html_body,
        db=db,
        kind=EmailKind.custom_message,
        user_id=admin.id,
        cc=body.cc_emails,
        bcc=body.bcc_emails,
    )
    return AdminSendEmailResult(**result)


# ---------------------------------------------------------------------------
# Unsubscribe blocklist
# ---------------------------------------------------------------------------


@email_admin_router.get("/unsubscribes", response_model_exclude_unset=True)
def list_unsubscribes(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> EmailPreferenceListResponse:
    """List the unsubscribe blocklist (newest first by default)."""
    query = db.query(EmailPreference)

    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(EmailPreference.email.ilike(pattern, escape="\\"))

    total = query.count()

    sort_clause = build_sort_clause(sort, EMAIL_PREFERENCE_SORT_FIELDS, EmailPreference.unsubscribed_at.desc())
    preferences = query.order_by(sort_clause, EmailPreference.email).offset((page - 1) * page_size).limit(page_size).all()

    items = [EmailPreferenceSummary(email=p.email, unsubscribed_at=p.unsubscribed_at) for p in preferences]

    return column_filtered_page(
        items,
        columns,
        model=EmailPreferenceSummary,
        key="preferences",
        total=total,
        page=page,
        page_size=page_size,
        always_include={"email"},
    )


@email_admin_router.post("/unsubscribes/resubscribe", status_code=204)
def resubscribe(
    body: AdminResubscribeRequest,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Remove a recipient's unsubscribe record, restoring all app emails.

    Hard delete (the table has no soft-delete column). The acting admin is
    captured by the request log; if the recipient unsubscribes again they
    simply reappear. 404 when the address has no record.
    """
    pref = db.query(EmailPreference).filter(EmailPreference.email == body.email).first()
    if pref is None:
        raise HTTPException(status_code=404, detail="No unsubscribe record for this email")
    db.delete(pref)
    db.commit()


# ---------------------------------------------------------------------------
# Sender identity + single-row detail
#
# Both routes are static/parameter paths that must stay registered AFTER
# the /unsubscribes routes above — a {email_id} int param registered first
# would swallow them (the same ordering trap /preview avoids in
# admin_campaigns).
# ---------------------------------------------------------------------------


@email_admin_router.get("/sender")
def get_email_sender(_admin: User = Depends(require_admin)) -> EmailSenderInfo:
    """The configured sending identity — the From line of every app email.

    Environment-driven (``MAIL_FROM`` / ``MAIL_FROM_NAME``), so the
    previews read it from the server instead of hardcoding it.
    """
    return EmailSenderInfo(from_name=MAIL_FROM_NAME, from_email=MAIL_FROM)


@email_admin_router.get("/{email_id}")
def get_sent_email(
    email_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> SentEmailDetail:
    """One log row in full — the saved subject, body, and envelope.

    The history view's drill-in: ``body_html`` is the rendered body pre
    brand-chrome (the UI renders it inside the shared preview frame).
    Only custom-message rows carry a saved subject/body/envelope; the other
    kinds (and rows logged before recording began) report null/empty.
    """
    email = get_or_404(db, SentEmail, email_id, "Email not found")

    # Soft-delete-aware sender name, like the list endpoint.
    sender_name = None
    if email.user_id is not None:
        user = db.query(User).filter(User.id == email.user_id, User.deleted_at.is_(None)).first()
        sender_name = user.display_name if user else None

    return SentEmailDetail(
        id=email.id,
        recipient_email=email.recipient_email,
        subject=email.subject,
        kind=email.kind,
        status=email.status,
        failure_reason=email.failure_reason,
        sent_at=email.sent_at,
        sender_name=sender_name,
        body_html=email.body_html,
        cc_emails=list(email.cc_emails or []),
        bcc_emails=list(email.bcc_emails or []),
    )
