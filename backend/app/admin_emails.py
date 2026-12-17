"""Admin routes for the email admin surface.

The sent-email log, the received-email inbox (mirrored from the org mailbox
by the ingestion poller — see ``received_emails.py``), the unsubscribe
blocklist, and the email template gallery (``email_examples.py``). All
endpoints are guarded with ``require_admin``.
"""

import logging
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.column_filter import ColumnRequest, column_filtered_page
from app.config import MAX_PAGE_SIZE
from app.database import get_db
from app.email_examples import EMAIL_TEMPLATES, TEMPLATE_KEYS_BY_KIND
from app.email_images import assert_message_images_exist
from app.mail import CUSTOM_EMAIL_DEFAULT_SUBJECT, MAIL_FROM, MAIL_FROM_NAME, render_custom_message_html, send_email
from app.models import EmailKind, EmailPreference, EmailStatus, ReceivedEmail, SentEmail, User
from app.permissions import require_admin
from app.rate_limit import limiter
from app.response_builders import get_or_404
from app.schemas import (
    AdminReplyEmailRequest,
    AdminResubscribeRequest,
    AdminSendEmailRequest,
    AdminSendEmailResult,
    EmailListResponse,
    EmailPreferenceListResponse,
    EmailPreferenceSummary,
    EmailSenderInfo,
    EmailTemplateExample,
    EmailTemplateListResponse,
    ReceivedEmailDetail,
    ReceivedEmailListResponse,
    ReceivedEmailSummary,
    ReceivedReadResponse,
    ReceivedUnreadSummary,
    SentEmailDetail,
    SentEmailSummary,
)
from app.search_sort import (
    EMAIL_PREFERENCE_SORT_FIELDS,
    EMAIL_SORT_FIELDS,
    RECEIVED_EMAIL_SORT_FIELDS,
    build_sort_clause,
    escape_like,
)

logger = logging.getLogger(__name__)

# SentEmail log column widths the reply path must respect (see
# reply_to_received_email).
_SENT_RECIPIENT_MAX = 120
_SENT_SUBJECT_MAX = 200
# Existing thread prefixes ("Re:", "RE:", "Re[2]:") — a generated reply
# subject must not stack another "Re: " on top.
_REPLY_PREFIX_RE = re.compile(r"(?i)^\s*re(\[\d+\])?\s*:")

email_admin_router = APIRouter(
    prefix="/api/admin/emails",
    tags=["admin-emails"],
)


@email_admin_router.get("", response_model_exclude_unset=True)
def list_sent_emails(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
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

    A message may carry picture markers (``{{image:<token>}}``); they are
    checked against the library before anything sends, so a stale marker is
    fixed here rather than dropping a picture at delivery time.
    """
    recipient = body.recipient_email.strip().lower()
    subject = (body.subject or "").strip() or CUSTOM_EMAIL_DEFAULT_SUBJECT
    image_refs = assert_message_images_exist(db, body.message)
    html_body = render_custom_message_html(body.message, image_refs)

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
    # Consume the mail layer's internal sent_email_id (the reply endpoint is
    # its only consumer) — the freeform response doesn't model it.
    result.pop("sent_email_id", None)
    return AdminSendEmailResult(**result)


# ---------------------------------------------------------------------------
# Received-email inbox
#
# Registered before the /{email_id} sent-log route at the bottom of this
# module — that route's int param would swallow the static /received
# segment (the same ordering trap /unsubscribes and /sender avoid).
# ---------------------------------------------------------------------------


@email_admin_router.get("/received", response_model_exclude_unset=True)
def list_received_emails(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    columns: str | None = Query(None),
    search: str | None = Query(None),
    unread: bool | None = Query(None, description="Only unread / only read (default: both)"),
    sort: str | None = Query(None),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReceivedEmailListResponse:
    """List the received-email inbox (newest first by default)."""
    query = db.query(ReceivedEmail)

    if search is not None:
        pattern = f"%{escape_like(search)}%"
        query = query.filter(ReceivedEmail.from_email.ilike(pattern, escape="\\") | ReceivedEmail.subject.ilike(pattern, escape="\\"))

    if unread is True:
        query = query.filter(ReceivedEmail.read_at.is_(None))
    elif unread is False:
        query = query.filter(ReceivedEmail.read_at.isnot(None))

    total = query.count()

    sort_clause = build_sort_clause(sort, RECEIVED_EMAIL_SORT_FIELDS, ReceivedEmail.received_at.desc())
    emails = query.order_by(sort_clause, ReceivedEmail.id.desc()).offset((page - 1) * page_size).limit(page_size).all()

    items = [ReceivedEmailSummary.model_validate(e) for e in emails]

    # read_at / replied_at drive the row's chips and actions, and from_name
    # is the display half of the From cell (no column toggle controls it) —
    # always_include guarantees them regardless of the column selection (a
    # missing read_at would read as "unread" client-side and break the
    # Unseen UI; a missing from_name would silently blank every sender name).
    return column_filtered_page(
        items,
        columns,
        model=ReceivedEmailSummary,
        key="emails",
        total=total,
        page=page,
        page_size=page_size,
        always_include={"id", "from_name", "read_at", "replied_at"},
    )


@email_admin_router.get("/received/unread-summary", response_model=ReceivedUnreadSummary)
def received_unread_summary(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReceivedUnreadSummary:
    """How many received emails are unread plus the newest — the admin
    dashboard banner (the received-email analogue of the Zeffy
    unmatched-summary)."""
    count = db.query(func.count(ReceivedEmail.id)).filter(ReceivedEmail.read_at.is_(None)).scalar() or 0
    newest = (
        db.query(ReceivedEmail)
        .filter(ReceivedEmail.read_at.is_(None))
        .order_by(ReceivedEmail.received_at.desc(), ReceivedEmail.id.desc())
        .first()
    )
    return ReceivedUnreadSummary(count=count, newest=ReceivedEmailSummary.model_validate(newest) if newest else None)


@email_admin_router.get("/received/{email_id}", response_model=ReceivedEmailDetail)
def get_received_email(
    email_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReceivedEmailDetail:
    """One received email in full — the inbox drill-in.

    The plain-text body is the only body stored, so it is the only one the UI
    can render.
    """
    email = get_or_404(db, ReceivedEmail, email_id, "Received email not found")
    return ReceivedEmailDetail.model_validate(email)


@email_admin_router.post("/received/{email_id}/read", response_model=ReceivedReadResponse)
def mark_received_email_read(
    email_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReceivedReadResponse:
    """Mark a received email read — clears it from the dashboard banner.

    Idempotent: re-marking keeps the first read timestamp.
    """
    email = get_or_404(db, ReceivedEmail, email_id, "Received email not found")
    if email.read_at is None:
        email.read_at = datetime.now(timezone.utc)
        db.commit()
    return ReceivedReadResponse(id=email.id, read_at=email.read_at)


@email_admin_router.delete("/received/{email_id}/read", response_model=ReceivedReadResponse)
def clear_received_email_read(
    email_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> ReceivedReadResponse:
    """Clear the read acknowledgment — the email re-enters the banner as
    unread. Idempotent: clearing a fresh email is a no-op."""
    email = get_or_404(db, ReceivedEmail, email_id, "Received email not found")
    if email.read_at is not None:
        email.read_at = None
        db.commit()
    return ReceivedReadResponse(id=email.id, read_at=email.read_at)


@email_admin_router.post("/received/{email_id}/reply")
@limiter.limit("10/minute")
async def reply_to_received_email(
    request: Request,
    email_id: int,
    body: AdminReplyEmailRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> AdminSendEmailResult:
    """Reply to a received email.

    Reuses the custom-send path (kind ``custom_message``; plain-text message
    rendered to escaped HTML) with ``In-Reply-To``/``References`` threading
    headers so the reply lands in the sender's original thread. Differences
    from the freeform /send: the unsubscribe gate is exempt (the sender
    initiated the conversation — they wrote to us), and no unsubscribe link
    is appended (external senders are not app users). On success the row's
    ``replied_at`` is stamped and linked to the reply's ``SentEmail`` log
    row; a failed send changes nothing.
    """
    email = get_or_404(db, ReceivedEmail, email_id, "Received email not found")

    # The SentEmail log caps the recipient at 120 chars and the subject at
    # 200. An admin-typed subject is schema-capped, but the generated
    # "Re: <subject>" is built from a subject of up to 998 chars and the
    # mirrored sender address of up to 320 — and a log-insert failure *after*
    # a successful SMTP send would misreport the reply and let a retry send
    # it twice, so both are guarded up front.
    if len(email.from_email) > _SENT_RECIPIENT_MAX:
        raise HTTPException(
            status_code=400,
            detail="The sender's address is too long for the sent-email log — the reply was not sent.",
        )
    subject = (body.subject or "").strip()
    if not subject:
        if email.subject:
            # Don't double-prefix a subject that is already threaded.
            subject = email.subject if _REPLY_PREFIX_RE.match(email.subject) else f"Re: {email.subject}"
        else:
            # Keep replies in "Re:" form even without an original subject —
            # the custom-send default would read as a fresh cold email.
            subject = "Re: (no subject)"
    subject = subject[:_SENT_SUBJECT_MAX]
    image_refs = assert_message_images_exist(db, body.message)
    html_body = render_custom_message_html(body.message, image_refs)

    # Threading headers only for a well-formed Message-ID — ingestion falls
    # back to a "uid-N" placeholder for messages without one, which is not
    # a valid header value.
    headers = None
    if email.message_id.startswith("<") and email.message_id.endswith(">"):
        headers = {"In-Reply-To": email.message_id, "References": email.message_id}

    result = await send_email(
        to=email.from_email,
        subject=subject,
        html_body=html_body,
        db=db,
        kind=EmailKind.custom_message,
        user_id=admin.id,
        headers=headers,
        exempt_unsubscribe=True,
        include_unsubscribe_link=False,
    )
    # Consume and drop the mail layer's internal sent_email_id before the
    # response is built — AdminSendEmailResult doesn't model it, and the
    # link above is the only consumer.
    sent_email_id = result.pop("sent_email_id", None)
    if result["sent"]:
        email.replied_at = datetime.now(timezone.utc)
        email.replied_sent_email_id = sent_email_id
        db.commit()
    return AdminSendEmailResult(**result)


# ---------------------------------------------------------------------------
# Unsubscribe blocklist
# ---------------------------------------------------------------------------


@email_admin_router.get("/unsubscribes", response_model_exclude_unset=True)
def list_unsubscribes(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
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


@email_admin_router.get("/templates", response_model=EmailTemplateListResponse)
def list_email_templates(_admin: User = Depends(require_admin)) -> EmailTemplateListResponse:
    """Every app email template, rendered with example data — the Templates tab.

    Static registry (``email_examples.py``), not a query: the whole list comes
    back in one payload, pre-sorted into the gallery's groups, with each
    template's finished HTML document. Nothing is sent and nothing is read
    from the DB. Freeform sends (``custom_message``) and campaigns have no
    template to show — they carry admin-written text.
    """
    return EmailTemplateListResponse(
        templates=[
            EmailTemplateExample(
                key=t.key,
                label=t.label,
                kind=t.kind,
                audience=t.audience.value,
                trigger=t.trigger,
                subject=t.subject,
                include_unsubscribe_link=t.include_unsubscribe_link,
                html=t.html,
                notes=t.notes,
            )
            for t in EMAIL_TEMPLATES
        ]
    )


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
    kinds (and rows logged before recording began) report null/empty and name
    their gallery templates in ``template_keys`` instead.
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
        include_unsubscribe_link=email.include_unsubscribe_link,
        template_keys=list(TEMPLATE_KEYS_BY_KIND.get(email.kind, [])),
    )
