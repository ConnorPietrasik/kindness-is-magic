"""Email sending infrastructure via fastapi-mail (Gmail SMTP)."""

import logging
import os
import re
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import urlencode

import jwt
from fastapi_mail import ConnectionConfig, FastMail, MessageSchema
from pydantic import BaseModel, NameEmail, ValidationError
from sqlalchemy.orm import Session

from app.auth import SECRET_KEY, ALGORITHM
from app.config import APP_BASE_URL, CASH_CLAIM_AMOUNT_USD, CASH_CLAIM_GROCERIES_AMOUNT_USD, OPS_NOTIFICATION_EMAIL
from app.display_ids import compute_display_ids
from app.email_images import IMAGE_MARKER_RE, ImageRef
from app.models import (
    CommitmentType,
    EmailKind,
    EmailPreference,
    EmailStatus,
    Family,
    FamilyClaim,
    Person,
    SentEmail,
    User,
    UserRole,
)
from app.response_builders import batch_load_family_wishes, batch_load_person_wishes

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Configuration (from environment)
# ---------------------------------------------------------------------------

ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "")

MAIL_SERVER = os.environ.get("MAIL_SERVER", "smtp.gmail.com")
MAIL_PORT = int(os.environ.get("MAIL_PORT", "587"))
MAIL_USERNAME = os.environ.get("MAIL_USERNAME", "")
MAIL_PASSWORD = os.environ.get("MAIL_PASSWORD", "")
MAIL_FROM = os.environ.get("MAIL_FROM", os.environ.get("MAIL_USERNAME", "no-reply@kindnessismagic.love"))
MAIL_FROM_NAME = os.environ.get("MAIL_FROM_NAME", "Kindness Is Magic")

# SUPPRESS_SEND defaults to DEBUG so emails are suppressed in dev.
# Override by setting SUPPRESS_SEND explicitly in .env.
# Tests set this independently — do not rely on DEBUG coupling.
_SUPPRESS_RAW = os.environ.get("SUPPRESS_SEND", os.environ.get("DEBUG", "false")).lower()
SUPPRESS_SEND: bool = _SUPPRESS_RAW in ("1", "true")

# ---------------------------------------------------------------------------
# Singleton MailManager
# ---------------------------------------------------------------------------

conf = ConnectionConfig(
    MAIL_SERVER=MAIL_SERVER,
    MAIL_PORT=MAIL_PORT,
    MAIL_USERNAME=MAIL_USERNAME,
    MAIL_PASSWORD=MAIL_PASSWORD,
    MAIL_FROM=MAIL_FROM,
    MAIL_FROM_NAME=MAIL_FROM_NAME,
    MAIL_STARTTLS=True,
    MAIL_SSL_TLS=False,
    USE_CREDENTIALS=True,
    VALIDATE_CERTS=True,
    SUPPRESS_SEND=SUPPRESS_SEND,
)

mail_manager: FastMail = FastMail(conf)


# ---------------------------------------------------------------------------
# Unsubscribe helpers
# ---------------------------------------------------------------------------


# How long an unsubscribe link stays valid — a forwarded email shouldn't
# be able to mute someone indefinitely.
UNSUBSCRIBE_TOKEN_TTL_DAYS = 30

# Default subject for admin-written emails (single custom send and email
# campaigns) when the admin leaves the subject blank. Mirrored by the
# frontend as a placeholder/preview — keep in sync.
CUSTOM_EMAIL_DEFAULT_SUBJECT = "A message from Kindness Is Magic ✨"


def _unsubscribe_url(email: str) -> str:
    """Generate a signed, purpose-scoped JWT token embedding the email.

    The token carries ``type: "unsubscribe"`` (the endpoint rejects tokens
    of any other type) and a 30-day ``exp`` so an old forwarded email can't
    unsubscribe forever.

    Produces a URL like ``GET /api/auth/unsubscribe?token=...``.
    """
    token = jwt.encode(
        {
            "email": email,
            "type": "unsubscribe",
            "exp": datetime.now(timezone.utc) + timedelta(days=UNSUBSCRIBE_TOKEN_TTL_DAYS),
        },
        SECRET_KEY,
        algorithm=ALGORITHM,
    )
    base = APP_BASE_URL
    path = "/api/auth/unsubscribe"
    params = urlencode({"token": token})
    return f"{base}{path}?{params}"


def _unsubscribe_enter_url() -> str:
    """Link to the public enter-your-email unsubscribe page.

    A single shared message carries one footer, so a per-recipient token
    link (which binds exactly one address) is wrong whenever the envelope
    has CC/BCC recipients — the link would only cover the To address and
    would unsubscribe the wrong person for everyone else. Those emails link
    here instead, and the recipient types their own address.
    """
    return f"{APP_BASE_URL}/api/auth/unsubscribe/enter"


# ---------------------------------------------------------------------------
# Send email
# ---------------------------------------------------------------------------


def _record_sent_email(
    db: Session,
    to_addr: str,
    kind: EmailKind,
    user_id: int | None,
    status: EmailStatus,
    failure_reason: str | None,
    *,
    subject: str | None = None,
    body_html: str | None = None,
    cc_emails: list[str] | None = None,
    bcc_emails: list[str] | None = None,
    include_unsubscribe_link: bool = True,
) -> int:
    """Insert + commit one ``SentEmail`` row for a send attempt; returns its id.

    Exception to the "no ``commit()`` in helper functions" rule: ``send_email``
    owns the send outcome, and the log row must persist independently of the
    caller's transaction (e.g. a failed send that the route turns into a 500).

    ``subject`` / ``body_html`` / ``cc_emails`` / ``bcc_emails`` record the
    email itself (body as passed to ``send_email`` — pre brand-chrome — and
    the requested envelope, normalized) so the admin history view can show
    what was (attempted to be) sent. Only ``custom_message`` rows carry
    these: the other kinds hold fixed template bodies, and persisting a copy
    of every one is just space. ``send_email`` passes them on every attempt
    of a custom send, blocked ones included. An empty envelope (nothing
    requested) is stored as NULL, like the never-requested columns of the
    other kinds — the history API reports both as ``[]``.
    """
    # Only custom (freeform admin) emails record the email itself — the
    # other kinds' bodies are fixed templates (see docstring).
    if kind != EmailKind.custom_message:
        subject = None
        body_html = None
        cc_emails = None
        bcc_emails = None

    db.add(
        row := SentEmail(
            user_id=user_id,
            recipient_email=to_addr,
            kind=kind,
            status=status,
            failure_reason=failure_reason,
            subject=subject,
            body_html=body_html,
            cc_emails=cc_emails or None,
            bcc_emails=bcc_emails or None,
            include_unsubscribe_link=include_unsubscribe_link,
        )
    )
    db.commit()
    return row.id


def _normalize_cc_bcc(addresses: list[str]) -> list[str]:
    """Normalize a CC/BCC list: strip + lowercase, drop empties, dedupe
    (first occurrence wins) — same convention as campaign ``extra_emails``."""
    seen: set[str] = set()
    normalized: list[str] = []
    for address in addresses:
        email = address.strip().lower()
        if email and email not in seen:
            seen.add(email)
            normalized.append(email)
    return normalized


def _unsubscribed_addresses(addresses: list[str], db: Session) -> list[str]:
    """Return the addresses on the unsubscribe blocklist (input order, deduped).

    One query over the union — the gate checks the whole envelope (To +
    CC + BCC), not just the primary recipient. A row blocks only when
    ``unsubscribed_at`` is set.
    """
    unique = list(dict.fromkeys(addresses))
    if not unique:
        return []
    blocked = {
        row[0]
        for row in db.query(EmailPreference.email)
        .filter(EmailPreference.email.in_(unique), EmailPreference.unsubscribed_at.is_not(None))
        .all()
    }
    return [address for address in unique if address in blocked]


class _NameEmailProbe(BaseModel):
    """Run the mail layer's strict address check (``NameEmail``) on one address.

    This is the same validator ``MessageSchema`` applies to recipients/cc/bcc
    at construction — a probe that passes means construction cannot fail on
    that address (e.g. special-use domains like ``.test`` are rejected here
    and there, while the app's own looser ``validate_email`` accepts them).
    """

    address: NameEmail


def _invalid_envelope_addresses(
    to_addr: str,
    cc_addrs: list[str],
    bcc_addrs: list[str],
) -> list[tuple[str, str, str]]:
    """Check the whole envelope (To + CC + BCC) against strict address validation.

    Returns ``(part, address, message)`` for every address the mail layer
    would reject, in To → CC → BCC order — ``[]`` when the whole envelope is
    valid. The message names the syntax/domain class, never the address
    (PII rule: it may go in logs).
    """
    offenders: list[tuple[str, str, str]] = []
    for part, addresses in (("to", [to_addr]), ("cc", cc_addrs), ("bcc", bcc_addrs)):
        for address in addresses:
            try:
                _NameEmailProbe(address=address)
            except ValidationError as exc:
                offenders.append((part, address, exc.errors()[0]["msg"] if exc.errors() else "unknown"))
    return offenders


def _invalid_address_reason(offenders: list[tuple[str, str, str]]) -> str:
    """The ``failure_reason`` for an envelope validation failure.

    A lone To failure stays bare ``invalid_address`` — the row's
    ``recipient_email`` column already names that address. Otherwise the
    first non-To offender is named so the log row shows which envelope field
    failed (part + one address fits the String(255) column); every offender
    is named in the response, and so in the toast.
    """
    for part, address, _ in offenders:
        if part != "to":
            return f"invalid_address ({part}: {address})"
    return "invalid_address"


def _construction_offenders(exc: ValidationError) -> list[tuple[str, str]]:
    """Best-effort ``(part, address)`` pairs from a ``MessageSchema`` ValidationError.

    Fallback for the defensive catch in ``send_email``: the up-front
    envelope check runs the same ``NameEmail`` validation the schema applies,
    so this only runs if construction ever fails on something the check
    didn't see (e.g. a fastapi_mail change). Maps pydantic's ``loc`` field
    back to the envelope part and takes the offending string from
    ``input``; errors on non-envelope fields are skipped, so the result is
    ``[]`` when the failure can't be attributed.
    """
    parts = {"recipients": "to", "cc": "cc", "bcc": "bcc"}
    offenders: list[tuple[str, str]] = []
    for error in exc.errors():
        loc = error.get("loc") or ()
        part = parts.get(loc[0]) if loc else None
        address = error.get("input")
        if part is not None and isinstance(address, str):
            offenders.append((part, address))
    return offenders


async def send_email(
    to: str,
    subject: str,
    html_body: str,
    db: Session,
    kind: EmailKind,
    user_id: int | None = None,
    exempt_unsubscribe: bool = False,
    include_unsubscribe_link: bool = True,
    cc: list[str] = (),
    bcc: list[str] = (),
    headers: dict[str, str] | None = None,
) -> dict:
    """Send an email via SMTP.

    * ``cc`` / ``bcc`` are extra envelope addresses, normalized internally
      (strip + lower, deduped). The unsubscribe gate covers **all** of To +
      CC + BCC — an explicit opt-out beats a forgotten CC: when any of them
      is unsubscribed the whole send is blocked (nothing is built or sent)
      and the result names the matching addresses in ``unsubscribed_emails``
      so the caller can tell the admin what to fix. Transactional callers
      pass no cc/bcc, so their gate behavior is unchanged.
    * Checks unsubscribe unless ``exempt_unsubscribe=True``.
    * Wraps body with a branded header and optional unsubscribe footer. The
      footer's link is per-recipient (a signed token bound to the To address)
      — except when the envelope has CC/BCC recipients, where one shared
      footer can't be per-recipient, so it links the enter-your-email page
      and each recipient unsubscribes their own address.
    * Records one ``SentEmail`` log row per attempt (``user_id`` is the actor
      whose action triggered the send, NULL when unauthenticated). Custom
      (freeform admin) sends also record the subject, the body as passed
      here (pre brand-chrome), and the requested envelope — on every attempt,
      blocked ones included; the other kinds store NULL (their bodies are
      templates).
    * ``headers`` — extra message headers (e.g. ``In-Reply-To`` /
      ``References`` for replies to received email, so the reply threads in
      the recipient's client). Never pass ``message-id``: the mail layer
      would adopt it as the outgoing message's own Message-ID.
    * Never raises: the whole envelope (To + CC + BCC) is checked against
      the mail layer's strict validation before anything is built — an
      address it rejects (e.g. special-use domains like ``.test``, which the
      app's own looser validation accepts) is recorded as failed with reason
      ``invalid_address`` and named (part + address) in the result's
      ``invalid_emails``; SMTP failures are logged at ERROR level and
      recorded with reason ``smtp_error``. If message construction itself
      fails (which the up-front check makes essentially impossible), it is
      recorded the same way, naming the offender best-effort from pydantic's
      error info. Escaping an exception here would wedge the campaign
      delivery worker on one recipient forever.
    * Returns ``{"sent": bool, "reason": str | None, "unsubscribed_emails":
      list[str], "invalid_emails": list[{"part", "address"}],
      "sent_email_id": int | None}`` — ``unsubscribed_emails`` is non-empty
      only for an unsubscribed block, ``invalid_emails`` only for an
      envelope validation failure, and ``sent_email_id`` is the logged
      ``SentEmail`` row's id on success (None on every failure path) so a
      caller can link the attempt (e.g. a reply pointing at its log row).
    """
    to_addr = to.lower()
    cc_addrs = _normalize_cc_bcc(cc)
    bcc_addrs = _normalize_cc_bcc(bcc)

    # Unsubscribe gate (skip for exempt emails like password resets). No
    # address in the log — PII rule.
    if not exempt_unsubscribe:
        blocked = _unsubscribed_addresses([to_addr, *cc_addrs, *bcc_addrs], db)
        if blocked:
            logger.info("Email suppressed (unsubscribed): kind=%s", kind)
            _record_sent_email(
                db,
                to_addr,
                kind,
                user_id,
                EmailStatus.failed,
                "unsubscribed",
                subject=subject,
                body_html=html_body,
                cc_emails=cc_addrs,
                bcc_emails=bcc_addrs,
                include_unsubscribe_link=include_unsubscribe_link,
            )
            return {"sent": False, "reason": "unsubscribed", "unsubscribed_emails": blocked, "invalid_emails": [], "sent_email_id": None}

    # Strict envelope validation — the same NameEmail check MessageSchema
    # runs at construction, run up front so a failing CC/BCC is named as such
    # (blaming the recipient would be wrong: the To address may be fine).
    offenders = _invalid_envelope_addresses(to_addr, cc_addrs, bcc_addrs)
    if offenders:
        # No address in the log — PII rule (the msg names the domain class).
        logger.error(
            "Envelope address failed mail validation (kind=%s, parts=%s): %s",
            kind,
            "/".join(dict.fromkeys(part for part, _, _ in offenders)),
            offenders[0][2],
        )
        _record_sent_email(
            db,
            to_addr,
            kind,
            user_id,
            EmailStatus.failed,
            _invalid_address_reason(offenders),
            subject=subject,
            body_html=html_body,
            cc_emails=cc_addrs,
            bcc_emails=bcc_addrs,
            include_unsubscribe_link=include_unsubscribe_link,
        )
        return {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": part, "address": address} for part, address, _ in offenders],
            "sent_email_id": None,
        }

    # Build full HTML with branded header and optional unsubscribe footer.
    # With CC/BCC on the envelope the shared footer can't carry a
    # per-recipient token link — it would only cover the To address — so
    # everyone gets the enter-your-email page instead.
    if not include_unsubscribe_link:
        unsubscribe_url = None
    elif cc_addrs or bcc_addrs:
        unsubscribe_url = _unsubscribe_enter_url()
    else:
        unsubscribe_url = _unsubscribe_url(to_addr)
    full_html = _wrap_email(html_body, unsubscribe_url)

    try:
        # MessageSchema's strict EmailStr is validated as part of construction
        # — it is inside the try on purpose: an escaping ValidationError would
        # retry the same failing step forever (see the docstring above).
        message = MessageSchema(
            subject=subject,
            recipients=[to_addr],
            body=full_html,
            subtype="html",
            cc=cc_addrs,
            bcc=bcc_addrs,
            headers=headers,
        )
        await mail_manager.send_message(message)
        logger.info("Email sent: kind=%s", kind)
        sent_email_id = _record_sent_email(
            db,
            to_addr,
            kind,
            user_id,
            EmailStatus.sent,
            None,
            subject=subject,
            body_html=html_body,
            cc_emails=cc_addrs,
            bcc_emails=bcc_addrs,
            include_unsubscribe_link=include_unsubscribe_link,
        )
        return {"sent": True, "reason": None, "unsubscribed_emails": [], "invalid_emails": [], "sent_email_id": sent_email_id}
    except ValidationError as exc:
        # Defensive fallback — the up-front envelope check runs the same
        # NameEmail validation MessageSchema applies, so this only fires if
        # construction fails on something the check didn't see (e.g. a
        # fastapi_mail change). Name the offending envelope field from
        # pydantic's error info when it is on one (``[]`` otherwise) —
        # never blame the To address outright.
        first = exc.errors()[0] if exc.errors() else {}
        # No address in the log — PII rule (the msg names the domain class).
        logger.error("Message construction failed (kind=%s): %s", kind, first.get("msg", "unknown"))
        _record_sent_email(
            db,
            to_addr,
            kind,
            user_id,
            EmailStatus.failed,
            "invalid_address",
            subject=subject,
            body_html=html_body,
            cc_emails=cc_addrs,
            bcc_emails=bcc_addrs,
            include_unsubscribe_link=include_unsubscribe_link,
        )
        return {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": part, "address": address} for part, address in _construction_offenders(exc)],
            "sent_email_id": None,
        }
    except Exception as exc:  # noqa: BLE001
        logger.error("SMTP error sending email (kind=%s): %s", kind, exc)
        _record_sent_email(
            db,
            to_addr,
            kind,
            user_id,
            EmailStatus.failed,
            "smtp_error",
            subject=subject,
            body_html=html_body,
            cc_emails=cc_addrs,
            bcc_emails=bcc_addrs,
            include_unsubscribe_link=include_unsubscribe_link,
        )
        return {"sent": False, "reason": "smtp_error", "unsubscribed_emails": [], "invalid_emails": [], "sent_email_id": None}


# ---------------------------------------------------------------------------
# HTML wrappers
# ---------------------------------------------------------------------------

_BRAND_COLOR = "#4c1d95"  # brand-dark (matches frontend palette)


def _wrap_email(body_html: str, unsubscribe_url: str | None) -> str:
    """Wrap body content with a branded header and optional unsubscribe footer."""
    header = f"""<div style="font-family:Arial,sans-serif;background-color:{_BRAND_COLOR};color:#ffffff;padding:16px 24px;text-align:center;">\n  <h1 style="margin:0;font-size:20px;">Kindness Is Magic</h1>\n</div>"""

    content = f"""<div style="font-family:Arial,sans-serif;padding:24px;color:#333333;">\n{body_html}\n</div>"""

    footer = ""
    if unsubscribe_url:
        footer = f"""<div style="font-family:Arial,sans-serif;padding:16px 24px;text-align:center;font-size:12px;color:#999999;border-top:1px solid #eeeeee;">\n  If you no longer wish to receive these emails, <a href="{unsubscribe_url}" style="color:#999999;">click here to unsubscribe</a>.\n</div>"""

    return f"""<html><body style="margin:0;padding:0;background-color:#f9f9f9;">\n<table style="max-width:600px;margin:0 auto;background-color:#ffffff;width:100%;border-collapse:collapse;" cellpadding="0" cellspacing="0">\n<tr><td>\n{header}\n{content}\n{footer}\n</td></tr>\n</table>\n</body></html>"""


# ---------------------------------------------------------------------------
# Template helpers
#
# User-provided values (names, bios, wish text) reach these builders after
# ``sanitize_plain_text``, which only rejects *terminated* tags — an
# unterminated payload like ``<img src=x onerror=...`` slips through and is
# completed by the template's own ``>``. So every user-provided
# interpolation below is HTML-escaped.
# ---------------------------------------------------------------------------


def render_custom_message_html(message: str, image_refs: Mapping[str, ImageRef] | None = None) -> str:
    """Render a plain-text message as escaped HTML paragraphs (shared renderer).

    Input is plain text, never HTML — every line is escaped. Line-break
    rendering (shared with the frontend preview): normalize ``\r\n`` to
    ``\n`` first, then blank lines split paragraphs and single newlines
    within a paragraph become ``<br/>``.

    A line that is exactly an image marker (``{{image:<token>}}`` — see
    ``email_images.IMAGE_MARKER_RE``) renders as that library picture instead
    of as text — but only when ``image_refs`` is passed. The referrer invite's
    custom message is the one caller that omits it, and a marker stays plain
    text to it. With a mapping, it maps
    the referenced tokens to their URL and alt text
    (``email_images.image_refs_for_message`` builds it from the database);
    a marker whose token isn't in the mapping renders as nothing rather than
    as an error — delivery must never break on content. The ``<img>`` is
    generated here from the token and the row's label, so the only unescaped
    text in the output is our own markup; the alt text is escaped like any
    other user-provided value.
    """
    text = message.replace("\r\n", "\n")
    paragraphs = [p for p in re.split(r"\n\s*\n", text) if p.strip()]
    rendered = []
    for para in paragraphs:
        lines = _render_paragraph_lines(para, image_refs)
        rendered.append(f"<p>{lines}</p>")
    return "\n".join(rendered)


def _render_paragraph_lines(paragraph: str, refs: Mapping[str, ImageRef] | None) -> str:
    """One paragraph's lines, escaped, with marker lines swapped for pictures.

    A marker resolves to an inline ``<img>`` at its line's position, so a
    paragraph that is nothing but a marker reads as a standalone picture (the
    paragraph's own margin supplies the spacing) and one that mixes a marker
    with text flows it in with that text. With ``refs`` None the markers are
    plain text (see ``render_custom_message_html``).
    """
    parts = []
    for line in paragraph.split("\n"):
        match = IMAGE_MARKER_RE.match(line.strip()) if refs is not None else None
        ref = refs.get(match.group(1)) if match and refs is not None else None
        if match and ref is None:
            # An unknown token is dropped, not shown as raw text — the write
            # paths reject one before it can be stored (see
            # assert_message_images_exist), so this branch is defensive.
            continue
        parts.append(_image_html(ref) if match else escape(line))
    return "<br/>".join(parts)


def _image_html(ref: ImageRef) -> str:
    """The ``<img>`` a marker renders as.

    ``max-width:100%`` keeps a phone photo inside the 600px wrap the branded
    chrome uses; ``height:auto`` preserves the aspect ratio. Alt text is what
    a recipient sees when their client blocks remote pictures (Outlook for
    Mac and Apple Mail do until allowed), so the library label carries it.
    """
    return (
        f'<img src="{escape(ref.url, quote=True)}" alt="{escape(ref.alt)}" '
        'style="max-width:100%;height:auto;border-radius:4px;margin:8px 0;">'
    )


def _invite_email_functional_block(code: str, expires_at: datetime, email: str | None, limit_line: str) -> str:
    """Functional block shared by the default and custom-message invite emails.

    Always renders: the invite code, the locked-email note (when ``email``
    is set), the expiry line, and the "Get Started" CTA. ``limit_line`` holds
    the default variant's "connect up to N families" prose — the
    custom-message variant replaces the personal prose, so it passes "";
    an empty ``limit_line`` contributes no line at all (no blank line).
    """
    expires_str = expires_at.strftime("%B %d, %Y at %I:%M %p UTC") if expires_at else "Not specified"
    base = APP_BASE_URL
    # Build the register link — include email query param when locked
    register_path = "/register-referrer"
    email_locked_note = ""
    if email:
        register_path += f"?{urlencode({'code': code, 'email': email})}"
        email_locked_note = f'<p style="font-size:14px;color:#666666;">This invite is locked to <strong>{email}</strong>. You\'ll register using this email address.</p>'
    # An empty limit_line is skipped entirely. email_locked_note keeps its
    # slot even when empty: the long-standing no-email default output has a
    # blank line there, and this refactor must not change that email.
    block = [
        f'<p style="text-align:center;font-size:24px;font-weight:bold;letter-spacing:2px;padding:16px;background-color:#f0f4f0;border:1px dashed {_BRAND_COLOR};">{code}</p>',
        email_locked_note,
    ]
    if limit_line:
        block.append(limit_line)
    block.append(f"<p>This invite expires on <strong>{expires_str}</strong>.</p>")
    block.append(
        f'<p style="text-align:center;"><a href="{base}{register_path}" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Get Started</a></p>'
    )
    return "\n".join(block)


def build_invite_email(
    code: str,
    family_limit: int,
    expires_at: datetime,
    from_name: str | None = None,
    unsubscribe_url: str | None = None,
    email: str | None = None,
    email_message: str | None = None,
) -> str:
    """Build the HTML body for a referrer invite email.

    ``email_message`` is optional plain text written by the generating admin.
    When set, it replaces the personal prose (greeting, intro,
    family-limit line, closing) and is HTML-escaped; the functional block
    (code, locked-email note, expiry, CTA) renders in both variants.
    """
    if email_message:
        return f"""{render_custom_message_html(email_message)}
{_invite_email_functional_block(code, expires_at, email, "")}"""

    from_line = (
        f"<p>You've been invited by <strong>{escape(from_name)}</strong> to help make a difference with <strong>Kindness Is Magic</strong> ✨</p>"
        if from_name
        else "<p>You're invited to help make a difference with <strong>Kindness Is Magic</strong> ✨</p>"
    )
    family_word = "family" if family_limit == 1 else "families"
    limit_line = f"<p>As a referrer, you'll be able to connect up to <strong>{family_limit}</strong> {family_word}. They deserve the kindness they need most.</p>"
    return f"""{from_line}
<p>We'd love your help connecting {family_word} in need with the support and joy they deserve. Here's your unique invite code to get started:</p>
{_invite_email_functional_block(code, expires_at, email, limit_line)}
<p style="margin-top:16px;">Thank you for being part of something wonderful. Together, we can make kindness magical.</p>"""


def build_invite_reminder_email(
    code: str,
    family_limit: int,
    expires_at: datetime,
    email: str | None = None,
) -> str:
    """Build the HTML body for a referrer invite reminder email.

    Reminder variant of ``build_invite_email`` for an email-locked invite
    that hasn't been redeemed yet: reminder prose (no inviter name — the
    original invite already said who invited them — and no custom message)
    plus the same functional block, so the Get Started link re-opens
    registration with the code and locked email. The expiry shown is the
    one the endpoint passed in, i.e. the re-armed window when the invite
    had lapsed.
    """
    family_word = "family" if family_limit == 1 else "families"
    return f"""<p>You've been invited to help make a difference with <strong>Kindness Is Magic</strong> ✨, but you haven't registered yet.</p>
<p>We wanted to make sure you didn't miss it. As a referrer, you'll be able to connect up to <strong>{family_limit}</strong> {family_word}. They deserve the kindness they need most. Here's your unique invite code again:</p>
{_invite_email_functional_block(code, expires_at, email, "")}
<p style="margin-top:16px;">If you've already registered, or no longer wish to join, this email is safe to ignore.</p>"""


def build_password_reset_email(reset_link: str) -> str:
    """Build the HTML body for a password reset email."""
    return f"""<p>We received a request to reset your password for <strong>Kindness Is Magic</strong>.</p>
<p style="text-align:center;"><a href="{reset_link}" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Reset Password</a></p>
<p>If you didn't request this, you can safely ignore this email. Your password will not change.</p>
<p>This link expires in 24 hours.</p>"""


def build_family_pending_email(family_name: str, referrer_name: str) -> str:
    """Build the HTML body for a "new family pending verification" notification to the referrer."""
    base = APP_BASE_URL
    return f"""<p>Hi <strong>{escape(referrer_name)}</strong>,</p>
<p>A new family, <strong>{escape(family_name)}</strong>, has registered using your family invite code. Please confirm this is a family you intended to refer.</p>
<p style="text-align:center;"><a href="{base}/referrer/pending-families" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Verify Pending Families</a></p>
<p>They can start adding family members while they wait for your confirmation. You can confirm or reject them from your dashboard.</p>"""


def build_family_verified_email(family_name: str, referrer_name: str) -> str:
    """Build the HTML body for a "family verified" notification to the family contact."""
    base = APP_BASE_URL
    return f"""<p>Great news, <strong>{escape(family_name)}</strong>!</p>
<p>Your family has been <strong>confirmed</strong> by <strong>{escape(referrer_name)}</strong> ✨ You're now fully connected on Kindness Is Magic.</p>
<p style="text-align:center;"><a href="{base}/family" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to Dashboard</a></p>"""


def build_family_rejected_email(family_name: str, referrer_name: str) -> str:
    """Build the HTML body for a "family rejected by referrer" notification to the family contact."""
    return f"""<p>Hi <strong>{escape(family_name)}</strong>,</p>
<p><strong>{escape(referrer_name)}</strong> did not recognize you, so your family has not been confirmed on Kindness Is Magic.</p>
<p>If you believe this was a mistake, please contact <strong>{escape(referrer_name)}</strong> to sort it out.</p>"""


def build_family_invite_email(code: str, referrer_name: str, email: str) -> str:
    """Build the HTML body for a family invite email sent by a referrer.

    The email carries just the invitation, the code, and the "Get Started"
    CTA; wish-writing tips and examples live on the public wish list guide
    page, which the closing line links to.
    """
    base = APP_BASE_URL
    register_path = f"{base}/register-family?{urlencode({'code': code, 'email': email})}"
    return f"""<p>Hi there,</p>
<p>This is an invitation to join <strong>Kindness Is Magic</strong>, a program where supporters give holiday gifts to families. <strong>{escape(referrer_name)}</strong> has invited your family to take part.</p>
<p>Use the invite code below to register:</p>
<p style="text-align:center;font-size:24px;font-weight:bold;letter-spacing:2px;padding:16px;background-color:#f0f4f0;border:1px dashed {_BRAND_COLOR};">{code}</p>
<p style="text-align:center;"><a href="{register_path}" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Get Started</a></p>
<p style="margin-top:16px;font-size:14px;color:#666666;">When you're ready to share your wishes, our <a href="{base}/wish-list-guide" style="color:{_BRAND_COLOR};text-decoration:underline;">wish list guide</a> has tips and plenty of great examples to inspire you.</p>"""


def build_referrer_approved_email(referrer_name: str) -> str:
    """Build the HTML body for a referrer approval notification."""
    base = APP_BASE_URL
    return f"""<p>Hi <strong>{escape(referrer_name)}</strong>,</p>
<p>Great news — your Kindness Is Magic account has been <strong>approved</strong> ✨</p>
<p>You can now send family invite emails and connect families in need with the support and joy they deserve.</p>
<p style="text-align:center;"><a href="{base}/referrer" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to Dashboard</a></p>
<p style="margin-top:16px;">Thank you for being part of something wonderful.</p>"""


def build_referrer_rejected_email(referrer_name: str) -> str:
    """Build the HTML body for a referrer rejection notification."""
    return f"""<p>Hi <strong>{escape(referrer_name)}</strong>,</p>
<p>Thank you for your interest in helping with Kindness Is Magic.</p>
<p>After review, we've decided not to move forward with your account at this time. We appreciate your willingness to contribute and wish you the best.</p>"""


# ---------------------------------------------------------------------------
# Donor claim confirmation email
# ---------------------------------------------------------------------------


def _format_wish_text(desc: str, size: str | None, color: str | None) -> str:
    """Format a wish as ``Description (size, color)``.

    Present parts are joined with ``", "`` inside the parentheses; the
    parentheses are omitted when both size and color are empty.
    """
    parts = [escape(p) for p in (size, color) if p]
    text = escape(desc)
    return f"{text} ({', '.join(parts)})" if parts else text


def _build_wish_table_rows(people: list[dict]) -> str:
    """Build HTML table rows for people and their wishes.

    Each person dict has: given_name, age, wishes (list of
    {type, description, size, color}).
    Children (age < 18) get practical + fun columns.
    Adults (age >= 18) get a single 'Wish' column.
    """
    rows = ""
    for person in people:
        name = escape(person["given_name"])
        age = person["age"]
        wishes = {w["type"]: w for w in person.get("wishes", [])}

        if age >= 18:
            # Adult: single wish column
            adult_wish = wishes.get("adult", {})
            adult_text = _format_wish_text(adult_wish.get("description", ""), adult_wish.get("size"), adult_wish.get("color"))
            rows += f"""<tr>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">{name} (age {age})</td>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">{adult_text}</td>
</tr>"""
        else:
            # Child: practical + fun columns
            practical = wishes.get("practical", {})
            fun = wishes.get("fun", {})
            p_text = _format_wish_text(practical.get("description", ""), practical.get("size"), practical.get("color"))
            f_text = _format_wish_text(fun.get("description", ""), fun.get("size"), fun.get("color"))
            rows += f"""<tr>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">{name} (age {age})</td>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">{p_text}</td>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">{f_text}</td>
</tr>"""

    return rows


def _build_wish_table_header(has_children: bool) -> str:
    """Build the table header row."""
    if has_children:
        return """<tr style="background-color:#f5f0fc;">
  <th style="padding:8px 12px;text-align:left;font-size:13px;color:#4c1d95;">Person</th>
  <th style="padding:8px 12px;text-align:left;font-size:13px;color:#4c1d95;">Practical Wish</th>
  <th style="padding:8px 12px;text-align:left;font-size:13px;color:#4c1d95;">Fun Wish</th>
</tr>"""
    else:
        return """<tr style="background-color:#f5f0fc;">
  <th style="padding:8px 12px;text-align:left;font-size:13px;color:#4c1d95;">Person</th>
  <th style="padding:8px 12px;text-align:left;font-size:13px;color:#4c1d95;">Wish</th>
</tr>"""


def build_claim_confirmation_email(
    donor_name: str,
    family_display_id: str,
    family_wish: str,
    family_bio: str | None,
    people: list[dict],
    claim_detail_url: str,
    wish_cards_url: str,
    gift_card_amount_usd: int,
) -> str:
    """Build the HTML body for a donor claim confirmation email.

    Args:
        donor_name: The donor's display name.
        family_display_id: The family's display ID (e.g. "1-3").
        family_wish: The family's overall wish (e.g. "Warm clothes").
        family_bio: Optional family bio text.
        people: List of person dicts with given_name, age, and wishes.
            Each wish has type, description, and optional size.
        claim_detail_url: Full URL to the claim detail page.
        wish_cards_url: Full URL to the printable wish-card sheet.
        gift_card_amount_usd: Suggested amount (USD) of the optional Walmart
            gift card for the family's Christmas dinner.
    """
    has_children = any(p["age"] < 18 for p in people)

    bio_line = f"<p>{escape(family_bio)}</p>" if family_bio else ""

    family_wish_html = f"""<div style="background-color:#f5f0fc;padding:12px 16px;border-radius:4px;margin-bottom:12px;"><strong>Family wish:</strong> {escape(family_wish)}</div>"""

    if people:
        table_html = f"""<table style="width:100%;border-collapse:collapse;margin:16px 0;">
{_build_wish_table_header(has_children)}
{_build_wish_table_rows(people)}
</table>"""
    else:
        table_html = """<p style="color:#666666;font-style:italic;">No family members have been added to this family yet. You can check back later or contact the organization for details.</p>"""

    return f"""<p>Hi <strong>{escape(donor_name)}</strong>,</p>
<p>Thank you for sponsoring <strong>Family {family_display_id}</strong> on Kindness Is Magic ✨</p>
{bio_line}
<h2 style="font-size:16px;color:{_BRAND_COLOR};margin-top:20px;">Wish List</h2>
{family_wish_html}
{table_html}
<p style="text-align:center;margin-top:24px;">
<a href="{claim_detail_url}" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;margin:0 4px 8px;">View Your Sponsorship</a>
<a href="{wish_cards_url}" style="display:inline-block;padding:12px 24px;border:2px solid {_BRAND_COLOR};color:{_BRAND_COLOR};text-decoration:none;border-radius:4px;font-weight:bold;margin:0 4px;">Print Wish Cards</a>
</p>
<p style="margin-top:16px;color:#666666;">To avoid gift envy, please try to keep gifts between $25&ndash;50 each.</p>
<p style="margin-top:16px;color:#666666;">If you'd like, you're also welcome to include an optional {_format_usd(gift_card_amount_usd)} Walmart gift card to provide a nice Christmas dinner.</p>
<p style="margin-top:16px;color:#666666;">This email is your record of the commitment you made. You can use it as a reference while shopping for gifts. Print the wish cards and attach them to the gifts you buy.</p>"""


def build_payment_email_failure_notice(donor_email: str, payment_kind: str, error_summary: str) -> str:
    """Build the HTML body for an admin notification about a failed payment-flow email."""
    base = APP_BASE_URL
    return f"""<p>An error occurred while sending a sponsorship payment email to a donor.</p>
<table style="width:100%;border-collapse:collapse;margin:16px 0;">
<tr><td style="padding:6px 12px;font-weight:bold;width:140px;color:#4c1d95;">Donor email</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(donor_email)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Email type</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(payment_kind)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Error</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(error_summary)}</td></tr>
</table>
<p style="text-align:center;"><a href="{base}/admin" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to Admin Dashboard</a></p>"""


def build_admin_email_failure_notice(
    donor_email: str,
    family_display_id: str,
    claim_id: int,
    error_summary: str,
) -> str:
    """Build the HTML body for an admin notification about a failed confirmation email."""
    base = APP_BASE_URL
    return f"""<p>An error occurred while sending the sponsorship confirmation email to a donor.</p>
<table style="width:100%;border-collapse:collapse;margin:16px 0;">
<tr><td style="padding:6px 12px;font-weight:bold;width:140px;color:#4c1d95;">Donor email</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(donor_email)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Family</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(family_display_id)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Sponsorship ID</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{claim_id}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Error</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(error_summary)}</td></tr>
</table>
<p style="text-align:center;"><a href="{base}/admin" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to Admin Dashboard</a></p>"""


# How many family display IDs the large-order notice lists before trailing
# off (a 200-family checkout shouldn't produce a 200-line email).
_LARGE_ORDER_EMAIL_ID_LIMIT = 15


def build_large_cash_claim_notice(
    donor_name: str,
    donor_email: str,
    family_count: int,
    total_usd: int,
    display_ids: list[str],
) -> str:
    """Build the HTML body for the large-cash-order notice (staff tripwire).

    ``display_ids`` are server-computed (not user-provided); donor name and
    email are, so they are escaped.
    """
    base = APP_BASE_URL
    shown = display_ids[:_LARGE_ORDER_EMAIL_ID_LIMIT]
    extra = family_count - len(shown)
    families_cell = ", ".join(shown) + (f" …and {extra} more" if extra > 0 else "")
    return f"""<p>A donor's sponsorship cart now covers <strong>{family_count} families</strong> — more than the usual. Cash sponsorships have no cap, so this may be a generous donor worth a quick thank-you, or a cart to review and cancel.</p>
<table style="width:100%;border-collapse:collapse;margin:16px 0;">
<tr><td style="padding:6px 12px;font-weight:bold;width:140px;color:#4c1d95;">Donor</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(donor_name)} ({escape(donor_email)})</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Families</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{family_count}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Family display IDs</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{families_cell}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Total requested</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{_format_usd(total_usd)}</td></tr>
</table>
<p style="text-align:center;"><a href="{base}/admin" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to Admin Dashboard</a></p>"""


def commitment_label(commitment_type: CommitmentType, includes_groceries: bool) -> str:
    """Human-readable commitment for a claim — cash shows its cart price."""
    if commitment_type != CommitmentType.cash:
        return "Gifts"
    total = CASH_CLAIM_AMOUNT_USD + (CASH_CLAIM_GROCERIES_AMOUNT_USD if includes_groceries else 0)
    return f"Cash ({_format_usd(total)}{', incl. groceries' if includes_groceries else ''})"


def build_claim_cancellation_notice(
    donor_name: str,
    donor_email: str,
    family_display_id: str,
    family_name: str,
    claim_id: int,
    commitment: str,
    sponsored_since: datetime,
    cancelled_by: str,
    cancelled_by_role: str,
) -> str:
    """Build the HTML body for the sponsorship-cancellation notice.

    Lets staff see a family coming back into the pool without watching the
    sponsorships page. Donor and family names are user-provided and escaped;
    the display ID and the commitment line are computed server-side by the
    caller.
    """
    base = APP_BASE_URL
    sponsored_since_str = sponsored_since.strftime("%B %d, %Y at %I:%M %p UTC")
    return f"""<p>A sponsorship was cancelled, so <strong>Family {escape(family_display_id)}</strong> is available for someone else to sponsor again.</p>
<table style="width:100%;border-collapse:collapse;margin:16px 0;">
<tr><td style="padding:6px 12px;font-weight:bold;width:140px;color:#4c1d95;">Donor</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(donor_name)} ({escape(donor_email)})</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Family</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(family_display_id)} — {escape(family_name)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Sponsorship ID</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{claim_id}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Commitment</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(commitment)}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Sponsored since</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{sponsored_since_str}</td></tr>
<tr><td style="padding:6px 12px;font-weight:bold;color:#4c1d95;">Cancelled by</td><td style="padding:6px 12px;border-bottom:1px solid #eeeeee;">{escape(cancelled_by)} ({escape(cancelled_by_role)})</td></tr>
</table>
<p style="text-align:center;"><a href="{base}/admin/sponsorships" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">View Sponsorships</a></p>"""


async def send_admin_notification(
    subject: str,
    body_html: str,
    db: Session,
    kind: EmailKind,
    user_id: int | None = None,
) -> dict:
    """Send a notification email to the admin address.

    Skips silently if ADMIN_EMAIL is not configured.
    Returns the same dict format as send_email.
    """
    if not ADMIN_EMAIL:
        logger.warning("Admin notification skipped: ADMIN_EMAIL not configured")
        return {"sent": False, "reason": "no_admin_email"}

    return await send_email(
        to=ADMIN_EMAIL,
        subject=f"[Kindness Is Magic] {subject}",
        html_body=body_html,
        db=db,
        kind=kind,
        user_id=user_id,
        exempt_unsubscribe=True,
        include_unsubscribe_link=False,
    )


async def send_large_cash_claim_notice(db: Session, user: User, claims: list[FamilyClaim]) -> None:
    """Notify the configured recipient that a donor's pending cash cart
    exceeds ``LARGE_CASH_CLAIM_NOTIFY_THRESHOLD`` families at checkout.

    Best-effort: an unconfigured recipient skips silently, and a send
    failure is already logged (and recorded as a failed ``SentEmail`` row)
    by ``send_email`` without raising — the checkout never fails because of
    this. ``user`` is the checkout actor (the donor's own cart, for any
    claim-capable role). The caller (``cart_checkout``) dedupes to at most
    one notice per payment window via ``large_order_notice_already_sent``.
    """
    if not OPS_NOTIFICATION_EMAIL:
        logger.warning("Large cash claim notice skipped: OPS_NOTIFICATION_EMAIL not configured")
        return

    family_ids = [c.family_id for c in claims]
    fams = db.query(Family).filter(Family.id.in_(family_ids)).all()
    display_id_map = compute_display_ids(db, "family", list(fams), scope=None)
    # "0" is the codebase placeholder for a family outside the active
    # enumeration (e.g. soft-deleted out from under a pending claim);
    # compute_display_ids holds an entry for every looked-up family, so the
    # fallback is purely defensive.
    display_ids = [display_id_map.get(cid, "0") for cid in family_ids]
    # Sort like the admin listings (numeric segments, so "3-10" follows
    # "3-9") before the builder truncates, so the IDs shown are the first
    # in list order.
    display_ids.sort(key=lambda d: tuple(int(part) for part in d.split("-")))
    total_usd = sum(CASH_CLAIM_AMOUNT_USD + (CASH_CLAIM_GROCERIES_AMOUNT_USD if c.includes_groceries else 0) for c in claims)

    await send_email(
        to=OPS_NOTIFICATION_EMAIL,
        subject=f"[Kindness Is Magic] Large cash sponsorship — {len(claims)} families",
        html_body=build_large_cash_claim_notice(user.display_name, user.email, len(claims), total_usd, display_ids),
        db=db,
        kind=EmailKind.large_cash_claim_notice,
        user_id=user.id,
        exempt_unsubscribe=True,
        include_unsubscribe_link=False,
    )


def large_order_notice_already_sent(donor_user_id: int, window_anchor: datetime, db: Session) -> bool:
    """True if a large-order notice for this donor was already sent after
    *window_anchor*.

    Same at-most-once-per-window rule as the payment-request nudge: the
    anchor is the ``min(created_at)`` of the donor's pending cash claims, so
    topping up an already-flagged cart doesn't re-alert, while a fresh large
    cart in a new window does. Keyed on ``user_id`` (the checkout actor)
    rather than the recipient — the staff address is shared by every donor.
    Only ``sent`` rows count (a failed send doesn't block a retry in the
    same window). Served by the existing user+sent_at index.

    ``>=`` (not ``>``): the notice is always recorded after its claims are
    created, and ``>=`` stays correct when both timestamps collapse to the
    same instant (e.g. one long database transaction).
    """
    return (
        db.query(SentEmail.id)
        .filter(
            SentEmail.user_id == donor_user_id,
            SentEmail.kind == EmailKind.large_cash_claim_notice,
            SentEmail.status == EmailStatus.sent,
            SentEmail.sent_at >= window_anchor,
        )
        .first()
        is not None
    )


# ---------------------------------------------------------------------------
# Sponsorship cancellation — staff notice
# ---------------------------------------------------------------------------


async def send_claim_cancellation_notice(db: Session, claim: FamilyClaim, actor: User) -> None:
    """Notify the ops address that a sponsorship was just cancelled.

    Best-effort: the cancellation is already committed and this runs on the
    endpoint's 204 path, so nothing here may raise. Two silent skips, both
    before any lookup — an admin cancelling (the recipient learning about
    their own action; the audit log and the sponsorships row already record
    it) and an unconfigured ``OPS_NOTIFICATION_EMAIL``.

    The donor and family are read without a soft-delete check on purpose: a
    family deleted out from under the claim still frees up, and the notice
    should still say so.
    """
    if actor.role == UserRole.admin or not OPS_NOTIFICATION_EMAIL:
        return

    try:
        donor = db.get(User, claim.donor_user_id)
        family = db.get(Family, claim.family_id)
        # "0" is the codebase placeholder for a family outside the active
        # enumeration (e.g. soft-deleted); the fallback is defensive, the way
        # the large-order notice treats it.
        display_ids = compute_display_ids(db, "family", [family], scope=None) if family else {}
        display_id = display_ids.get(claim.family_id, "0")
        await send_email(
            to=OPS_NOTIFICATION_EMAIL,
            subject=f"[Kindness Is Magic] Sponsorship cancelled — Family {display_id}",
            html_body=build_claim_cancellation_notice(
                donor_name=donor.display_name if donor else "Unknown donor",
                donor_email=donor.email if donor else "unknown",
                family_display_id=display_id,
                family_name=family.family_name if family else "Unknown family",
                claim_id=claim.id,
                commitment=commitment_label(claim.commitment_type, claim.includes_groceries),
                sponsored_since=claim.created_at,
                cancelled_by=actor.display_name,
                cancelled_by_role=actor.role.value.capitalize(),
            ),
            db=db,
            kind=EmailKind.claim_cancellation_notice,
            user_id=actor.id,
            exempt_unsubscribe=True,
            include_unsubscribe_link=False,
        )
    except Exception:  # noqa: BLE001
        logger.error("Could not send cancellation notice for claim %s", claim.id, exc_info=True)


# ---------------------------------------------------------------------------
# Gift claim confirmation — send flow (shared by the claim endpoint and the
# cash→gifts commitment toggle)
# ---------------------------------------------------------------------------


async def send_claim_confirmation(claim: FamilyClaim, fam: Family, user: User, db: Session) -> str | None:
    """Send the gift-claim confirmation email to the donor.

    Returns an error message string if the email failed, or None on success
    (unsubscribe suppression counts as success).
    """
    # Build display_id early so the except block can reference it
    display_id = compute_display_ids(db, "family", [fam], scope=None).get(fam.id, "0")

    try:
        # Load people + wishes for the email body
        people = db.query(Person).filter(Person.family_id == fam.id, Person.deleted_at.is_(None)).order_by(Person.id).all()
        person_ids = [p.id for p in people]
        wishes_by_person = batch_load_person_wishes(db, person_ids)

        # Build people data for the template
        people_data = [
            {
                "given_name": p.given_name,
                "age": p.age,
                "wishes": [
                    {"type": w.type.value, "description": w.description, "size": w.size, "color": w.color}
                    for w in wishes_by_person.get(p.id, [])
                ],
            }
            for p in people
        ]

        base = APP_BASE_URL
        claim_detail_url = f"{base}/donor/claims/{claim.id}"
        wish_cards_url = f"{base}/families/{fam.id}/wish-cards"

        body = build_claim_confirmation_email(
            donor_name=user.display_name,
            family_display_id=display_id,
            family_wish=batch_load_family_wishes(db, [fam.id]).get(fam.id, ""),
            family_bio=fam.bio,
            people=people_data,
            claim_detail_url=claim_detail_url,
            wish_cards_url=wish_cards_url,
            gift_card_amount_usd=CASH_CLAIM_GROCERIES_AMOUNT_USD,
        )

        result = await send_email(
            to=user.email,
            subject=f"Sponsorship Confirmation — Family {display_id}",
            html_body=body,
            db=db,
            kind=EmailKind.claim_confirmation,
            user_id=user.id,
        )

        if result["sent"]:
            return None
        if result.get("reason") == "unsubscribed":
            # Unsubscribe suppression is not an error
            return None

        # SMTP failure or other send failure
        logger.error(
            "Claim confirmation email failed: claim_id=%s donor_id=%s family_display_id=%s reason=%s",
            claim.id,
            user.id,
            display_id,
            result.get("reason"),
        )
        return await _send_admin_failure_notice(db, user.email, f"Family {display_id}", claim.id, result.get("reason", "unknown"), user.id)

    except Exception:  # noqa: BLE001
        # Safety net for template rendering or other unexpected errors
        logger.error("Unexpected error sending claim confirmation for claim %s", claim.id, exc_info=True)
        return await _send_admin_failure_notice(db, user.email, f"Family {display_id}", claim.id, "unexpected error", user.id)


async def _send_admin_failure_notice(
    db: Session, donor_email: str, family_display_id: str, claim_id: int, error_summary: str, user_id: int | None
) -> str:
    """Attempt the admin failure notice (non-blocking) and return the error string."""
    try:
        admin_body = build_admin_email_failure_notice(
            donor_email=donor_email,
            family_display_id=family_display_id,
            claim_id=claim_id,
            error_summary=error_summary,
        )
        await send_admin_notification(
            subject="Sponsorship Confirmation Email Failed",
            body_html=admin_body,
            db=db,
            kind=EmailKind.admin_failure_notice,
            user_id=user_id,
        )
    except Exception:  # noqa: BLE001
        logger.error("Admin notification also failed for claim %s", claim_id, exc_info=True)
    return "Confirmation email failed to send"


# ---------------------------------------------------------------------------
# Cash sponsorship payment emails (Zeffy flow)
# ---------------------------------------------------------------------------

# Settled donor-reassurance copy — shown wherever a cash claim is unpaid so a
# donor whose payment doesn't auto-match never thinks the processor ate their
# money.
PAYMENT_REASSURANCE_LINE = "If your payment doesn't match automatically, an admin will review it within a day."


def _format_usd(amount_usd: int) -> str:
    """Format whole-dollar USD as ``$500`` (cart prices are whole dollars)."""
    return f"${amount_usd:,.0f}"


def _payment_cart_table(lines: list[dict]) -> str:
    """HTML table rows for cart lines.

    Each line dict: ``display_id`` (str), ``includes_groceries`` (bool),
    ``line_total_usd`` (int).
    """
    rows = ""
    for line in lines:
        groceries = " + groceries" if line.get("includes_groceries") else ""
        rows += f"""<tr>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;">Family {line["display_id"]}{groceries}</td>
  <td style="padding:8px 12px;border-bottom:1px solid #eeeeee;text-align:right;">{_format_usd(line["line_total_usd"])}</td>
</tr>"""
    return rows


def _payment_table(rows: str) -> str:
    """Wrap cart rows (``_payment_cart_table``) in the cart table's chrome.

    The ``<tr>`` rows alone are invalid outside a table — browsers drop or
    relocate them, scrambling everything around them — so every consumer must
    go through this wrapper.
    """
    return f"""<table style="width:100%;border-collapse:collapse;margin:16px 0;">
{rows}
</table>"""


def _build_payment_table(lines: list[dict], total_usd: int) -> str:
    """Cart table with a bolded total row."""
    total_row = f"""<tr>
  <td style="padding:8px 12px;font-weight:bold;">Total</td>
  <td style="padding:8px 12px;text-align:right;font-weight:bold;">{_format_usd(total_usd)}</td>
</tr>"""
    return _payment_table(f"{_payment_cart_table(lines)}\n{total_row}")


def build_payment_request_email(
    donor_name: str,
    lines: list[dict],
    total_usd: int,
    expires_at: datetime,
    cart_url: str,
) -> str:
    """Build the HTML body for the "please pay" nudge email.

    Sent at checkout and at the gifts→cash toggle (at most once per payment
    window). Carries the cart families, the total, the expiry date, a link to
    the cart page, and the reassurance line below the content.

    Carries the how-to-pay instructions, since the Zeffy form can't
    pre-fill the amount: the donor must enter the exact total by hand, and
    the optional 11% "keep Zeffy free" tip (which goes to Zeffy, not the
    family) should be set to $0 via its "Other" option — with a screenshot
    (served from ``{APP_BASE_URL}/zeffy-tip-zero.png``) of how.
    """
    expires_str = expires_at.strftime("%B %d, %Y at %I:%M %p UTC") if expires_at else "the end of the payment window"
    n = len(lines)
    family_word = "family" if n == 1 else "families"
    return f"""<p>Hi <strong>{escape(donor_name)}</strong>,</p>
<p>Thank you for sponsoring {n} {family_word} on Kindness Is Magic ✨ Your sponsorship is reserved, but the {family_word} are only yours once payment lands.</p>
{_build_payment_table(lines, total_usd)}
<p style="text-align:center;margin-top:24px;"><a href="{cart_url}" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">Go to your cart &amp; pay</a></p>
<p><strong>How to pay on Zeffy:</strong></p>
<ol style="margin:8px 0;padding-left:20px;">
  <li style="margin:6px 0;">Enter <strong>{_format_usd(total_usd)}</strong> exactly as the donation amount. The Zeffy form can't pre-fill it — and the exact total is what lets us match your payment to these {family_word} automatically.</li>
  <li style="margin:6px 0;">Set the optional <strong>"Help keep Zeffy free"</strong> tip to <strong>$0</strong>: choose <em>Other</em> in the tip dropdown and enter 0. The 11% default tip goes to Zeffy, not the family. We use Zeffy because it's fee-free, so every penny of your donation goes to the family — the tip is the only extra charge on the page.</li>
</ol>
<img src="{APP_BASE_URL}/zeffy-tip-zero.png" alt="Zeffy form: the 'Help keep Zeffy free' tip dropdown showing 11% — choose Other and enter $0" style="max-width:100%;border:1px solid #dddddd;border-radius:4px;margin:8px 0 4px;">
<p style="font-size:12px;color:#888888;text-align:center;">Choose "Other" in the tip dropdown and enter $0.</p>
<p>Your payment window closes on <strong>{expires_str}</strong>. If a sponsorship is still unpaid when the window closes, it is released back to the browse list.</p>
<p style="margin-top:16px;font-size:14px;color:#666666;">{PAYMENT_REASSURANCE_LINE}</p>"""


def build_payment_confirmed_email(
    donor_name: str,
    lines: list[dict],
    total_usd: int,
) -> str:
    """Build the HTML body for the payment-confirmed email.

    Sent from the shared apply path (confirm / webhook / Zeffy match) and
    admin mark-paid, so every payment — however recorded — gets exactly one
    confirmation. Only sent when ``SEND_PAYMENT_CONFIRMED_EMAIL`` is enabled
    (off by default — Zeffy already emails the donor its receipt). Notes the
    groceries add-ons and that Zeffy itself sends the tax receipt.
    """
    return f"""<p>Hi <strong>{escape(donor_name)}</strong>,</p>
<p>Your payment of <strong>{_format_usd(total_usd)}</strong> has been received — your sponsorship is confirmed ✨</p>
{_build_payment_table(lines, total_usd)}
<p>What happens next: the organization will purchase the families' wishes. <strong>Zeffy will email your tax receipt separately</strong> — no action is needed from you.</p>
<p style="text-align:center;margin-top:24px;"><a href="{APP_BASE_URL}/donor/claims" style="display:inline-block;padding:12px 24px;background-color:{_BRAND_COLOR};color:#ffffff;text-decoration:none;border-radius:4px;font-weight:bold;">View your sponsorships</a></p>"""


def build_payment_expired_email(
    donor_name: str,
    lines: list[dict],
) -> str:
    """Build the HTML body for the expiry notice.

    Also carries the reassurance line: a donor who paid but didn't
    auto-match watches their claim expire and must be told the money is being
    handled, not lost.
    """
    return f"""<p>Hi <strong>{escape(donor_name)}</strong>,</p>
<p>The following sponsorships in your cart were still unpaid when the payment window closed, so they have been released back to the browse list:</p>
{_payment_table(_payment_cart_table(lines))}
<p>If you paid but your payment didn't match automatically, <strong>your money has not been lost</strong> — it is being handled.</p>
<p style="margin-top:16px;font-size:14px;color:#666666;">{PAYMENT_REASSURANCE_LINE}</p>"""


def payment_request_already_sent(donor_email: str, window_anchor: datetime, db: Session) -> bool:
    """True if a "please pay" nudge was already sent after *window_anchor*.

    The window anchor is the ``min(created_at)`` of the donor's pending cash
    claims — the same derivation as the cart's displayed earliest expiry.
    Only ``sent`` rows count (a failed send doesn't block a retry in the same
    window). Served by the existing recipient+sent_at index.

    ``>=`` (not ``>``): the nudge is always recorded after its claims are
    created, and ``>=`` stays correct when both timestamps collapse to the
    same instant (e.g. one long database transaction).
    """
    return (
        db.query(SentEmail.id)
        .filter(
            SentEmail.recipient_email == donor_email.strip().lower(),
            SentEmail.kind == EmailKind.payment_request,
            SentEmail.status == EmailStatus.sent,
            SentEmail.sent_at >= window_anchor,
        )
        .first()
        is not None
    )
