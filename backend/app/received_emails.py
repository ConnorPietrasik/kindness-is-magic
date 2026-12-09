"""Received-email ingestion — poll the org mailbox over IMAP and mirror new mail.

The org address only ever *sends* through SMTP (see ``mail.py``); this
module is the inbound half. A background loop (started by the app lifespan
in the leader worker, disabled in tests via ``DISABLE_BACKGROUND_TASKS``)
polls the mailbox every ``RECEIVED_EMAIL_POLL_SECONDS`` and stores each new
message in ``received_emails`` for the admin inbox UI.

Design notes:

* **Watermark, not flags.** Each poll fetches messages with a UID above the
  persisted ``EmailInboxState.last_uid`` and advances it — the mailbox is
  never modified (no ``\\Seen`` flag changes), and messages fetched but
  deliberately skipped still advance the watermark, so they are never
  re-fetched.
* **No backfill.** On the first poll (no state row) the mailbox's current
  highest UID is recorded as the baseline and nothing is stored — mail that
  predates the feature is never imported.
* **Loop prevention.** Messages sent by the org's own addresses are skipped
  (our sends mirror back into the mailbox), as are auto-replies (any
  ``Auto-Submitted`` header other than ``no``: vacation responders, bounce
  notices).
* **Dedupe on Message-ID** (unique column; a UID-derived fallback for the
  rare message without one), so an overlapping poll can't double-insert —
  and so a retried message lands at most once.
* **PII:** log counts and errors only — never bodies, sender addresses, or
  subjects.
* Every stored value is clamped to its column width: senders control these
  headers, and one over-long field must never break the poll batch (each
  message commits on its own transaction; a failing row is logged and
  skipped while the rest proceed — and the watermark is held below the
  failed message so the next poll retries it instead of losing it).
"""

import asyncio
import logging
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parseaddr

from sqlalchemy.orm import Session

from app import mail
from app.database import get_db
from app.models import EmailInboxState, ReceivedEmail

logger = logging.getLogger(__name__)

RECEIVED_EMAIL_POLL_SECONDS = int(os.environ.get("RECEIVED_EMAIL_POLL_SECONDS", "60"))
IMAP_HOST = os.environ.get("MAIL_IMAP_HOST", "imap.gmail.com")
IMAP_PORT = int(os.environ.get("MAIL_IMAP_PORT", "993"))
# IMAP over TLS (the default). "0"/"false" selects plaintext IMAP — only for
# the bundled e2e mock mailbox; real providers must keep TLS on.
IMAP_SSL = os.environ.get("MAIL_IMAP_SSL", "true").strip().lower() not in ("0", "false", "no", "off")

# Clamp widths mirror the ReceivedEmail column definitions.
_MESSAGE_ID_MAX = 998
_FROM_EMAIL_MAX = 320
_FROM_NAME_MAX = 200
_TO_EMAIL_MAX = 120
_SUBJECT_MAX = 998


@dataclass(frozen=True)
class ParsedEmail:
    """A mailbox message normalized for storage (None fields allowed)."""

    uid: int
    message_id: str
    from_email: str
    from_name: str | None
    to_email: str
    subject: str | None
    text_body: str | None
    html_body: str | None
    received_at: datetime


def _own_sender_addresses() -> set[str]:
    """The org's own addresses (lowercased), read at call time so tests can patch."""
    addresses: set[str] = set()
    for raw in (mail.MAIL_FROM, mail.MAIL_USERNAME):
        if not raw or not raw.strip():
            continue
        # MAIL_FROM may carry a display name ("Kindness Is Magic <no-reply@x>")
        # — parse it so loop prevention compares addresses, not raw header
        # text; a value parseaddr can't make sense of falls back to itself.
        _, addr = parseaddr(raw)
        addr = (addr or raw).strip().lower()
        if addr:
            addresses.add(addr)
    return addresses


def _header(msg, name: str) -> str:
    """First value of a header; imap-tools stores every value as a tuple."""
    value = msg.headers.get(name)
    if value is None:
        return ""
    if isinstance(value, tuple | list):
        value = value[0] if value else ""
    return str(value)


def parse_message(msg) -> ParsedEmail | None:
    """Normalize one imap-tools message; None means "skip this message".

    Reads only the documented ``MailMessage`` surface (``uid``, ``headers``,
    ``from_values``/``to_values``, ``subject``, ``text``/``html``, ``date``)
    so tests can pass stand-ins. ``msg.headers`` is a lowercase-keyed dict;
    ``from_values`` is a single ``EmailAddress`` (or None), ``to_values`` a
    tuple.
    """
    auto_submitted = _header(msg, "auto-submitted").strip()
    if auto_submitted and auto_submitted.lower() != "no":
        logger.debug("Received-email sync: skipped an auto-submitted message (uid=%s)", msg.uid)
        return None

    from_addr = msg.from_values
    if from_addr is not None:
        from_name, from_email = from_addr.name, from_addr.email
    else:
        from_name, from_email = parseaddr(_header(msg, "from"))
    from_email = from_email.strip().lower()
    if not from_email:
        logger.debug("Received-email sync: skipped a message with no usable sender (uid=%s)", msg.uid)
        return None
    if from_email in _own_sender_addresses():
        # Our own send mirrored back into the mailbox (or a reply-to-self).
        logger.debug("Received-email sync: skipped an own-address message (uid=%s)", msg.uid)
        return None

    to_values = msg.to_values or ()
    to_email = (to_values[0].email if to_values else "").strip().lower()
    if not to_email:
        # Fall back to the org's own address — the sync loop only runs when
        # MAIL_USERNAME is set, so this never stores an empty recipient.
        to_email = (mail.MAIL_FROM or mail.MAIL_USERNAME).strip().lower()

    message_id = _header(msg, "message-id").strip() or f"uid-{msg.uid}"
    # imap-tools' parse_email_date returns a naive 1900-01-01 sentinel for
    # unparseable Date headers (None only occurs for test stand-ins) — treat
    # both as "no usable date" so a broken header can't sink the row to 1900.
    received_at = msg.date
    if received_at is None or received_at.year < 1901:
        received_at = datetime.now(timezone.utc)
    elif received_at.tzinfo is None:
        # A Date header without zone info parses naive — interpret it as UTC;
        # a naive datetime stored into timestamptz comes back in the DB
        # session's timezone instead.
        received_at = received_at.replace(tzinfo=timezone.utc)

    return ParsedEmail(
        uid=int(msg.uid),
        message_id=message_id[:_MESSAGE_ID_MAX],
        from_email=from_email[:_FROM_EMAIL_MAX],
        from_name=(from_name or "").strip()[:_FROM_NAME_MAX] or None,
        to_email=to_email[:_TO_EMAIL_MAX],
        subject=(msg.subject or "")[:_SUBJECT_MAX] or None,
        text_body=msg.text,
        html_body=msg.html,
        received_at=received_at,
    )


def ingest_parsed_emails(db: Session, parsed: list[ParsedEmail]) -> tuple[int, int | None]:
    """Store parsed messages, skipping Message-IDs already in the mirror.

    Commits per message (this function owns the transaction, like the
    ``SentEmail`` log writer in ``mail.py``): a row that fails to insert is
    logged and skipped, and the rest of the batch still lands. Returns
    ``(inserted, lowest_failed_uid)`` — *lowest_failed_uid* lets the caller
    hold the IMAP watermark below the first failed message so the next poll
    retries it (dedupe makes the retry safe); None when everything stored
    or was already present.
    """
    if not parsed:
        return 0, None
    existing = {
        message_id
        for (message_id,) in db.query(ReceivedEmail.message_id).filter(ReceivedEmail.message_id.in_([p.message_id for p in parsed])).all()
    }
    inserted = 0
    lowest_failed_uid: int | None = None
    for p in parsed:
        if p.message_id in existing:
            continue
        db.add(
            ReceivedEmail(
                imap_uid=p.uid,
                message_id=p.message_id,
                from_email=p.from_email,
                from_name=p.from_name,
                to_email=p.to_email,
                subject=p.subject,
                text_body=p.text_body,
                html_body=p.html_body,
                received_at=p.received_at,
            )
        )
        try:
            db.commit()
        except Exception:
            db.rollback()
            logger.warning("Received-email sync: a message failed to store (uid=%s) — will retry next poll", p.uid, exc_info=True)
            if lowest_failed_uid is None or p.uid < lowest_failed_uid:
                lowest_failed_uid = p.uid
            continue
        existing.add(p.message_id)
        inserted += 1
    return inserted, lowest_failed_uid


def _fetch_messages(since_uid: int | None) -> tuple[list, int]:
    """Fetch mailbox messages via IMAP; returns (messages, highest UID seen).

    ``since_uid=None`` searches the whole mailbox for its UIDs (the baseline
    poll — callers use only the returned highest UID, so a bare UID SEARCH
    beats fetching every message's headers just to read one). Otherwise only
    messages above the watermark are fetched, with bodies, and flags are
    never modified. Gmail's UID SEARCH is quirky — ``UID n:*`` returns the
    highest-UID message even when ``n`` exceeds every assigned UID (the
    imap-tools ``UidRange`` doc warns about this) — so results are filtered
    client-side to keep the watermark a strict lower bound.
    """
    from imap_tools import MailBox, MailBoxUnencrypted

    mailbox_cls = MailBox if IMAP_SSL else MailBoxUnencrypted
    with mailbox_cls(IMAP_HOST, port=IMAP_PORT) as mbox:
        mbox.login(mail.MAIL_USERNAME, mail.MAIL_PASSWORD, initial_folder="INBOX")
        if since_uid is None:
            return [], max((int(uid) for uid in mbox.uids("ALL")), default=0)
        messages = [m for m in mbox.fetch(f"UID {since_uid + 1}:*", mark_seen=False) if int(m.uid) > since_uid]
    highest_uid = max((int(m.uid) for m in messages), default=0)
    return messages, highest_uid


def sync_received_emails(db: Session) -> int:
    """Run one poll cycle; returns the number of messages newly stored.

    Raises on IMAP/DB failure — the loop logs and retries at the next poll.
    """
    if not mail.MAIL_USERNAME or not mail.MAIL_PASSWORD:
        return 0

    state = db.get(EmailInboxState, 1)
    messages, highest_uid = _fetch_messages(None if state is None else state.last_uid)

    if state is None:
        # Baseline poll: record the mailbox's current state, store nothing.
        db.add(EmailInboxState(id=1, last_uid=highest_uid))
        db.commit()
        logger.info("Received-email sync: baseline recorded (highest UID %d) — no backfill", highest_uid)
        return 0

    if not messages:
        return 0

    parsed_messages = [p for p in (parse_message(m) for m in messages) if p is not None]
    inserted, lowest_failed_uid = ingest_parsed_emails(db, parsed_messages)

    # Advance to the highest fetched UID — except past a message that failed
    # to store: hold the watermark just below it so the next poll retries
    # that message (and re-sees the ones after it; dedupe makes those a
    # no-op). Without this a transient DB error would drop mail forever.
    watermark = highest_uid
    if lowest_failed_uid is not None:
        watermark = min(watermark, lowest_failed_uid - 1)
    state.last_uid = max(state.last_uid, watermark)
    db.commit()
    return inserted


async def received_email_poll_loop() -> None:
    """Poll the org mailbox for new mail, then sleep, forever.

    Runs in the leader worker (started by the app lifespan, disabled in
    tests via ``DISABLE_BACKGROUND_TASKS``). Skips quietly while mail is
    unconfigured (the dev/e2e default state); IMAP/DB errors are logged and
    swallowed — the next poll retries. Mirrors ``zeffy_payment_sync_loop``.
    """
    # Prod-misconfiguration guard: the committed .env.example points at the
    # bundled e2e mock with plaintext IMAP. A production deploy that copied
    # it without editing would otherwise poll a nonexistent host, surfacing
    # only as a recurring per-poll failure warning — say it once, loudly, at
    # startup instead.
    if "imap-mock" in IMAP_HOST:
        logger.warning(
            "Received-email sync: MAIL_IMAP_HOST=%s is the e2e mock's service name — "
            "a real deployment must set its provider's IMAP host/port (see .env.example)",
            IMAP_HOST,
        )
    if not IMAP_SSL:
        logger.warning(
            "Received-email sync: MAIL_IMAP_SSL is off (plaintext IMAP) — only the bundled "
            "e2e mock speaks plaintext; a real deployment must keep TLS on",
        )
    while True:
        if mail.MAIL_USERNAME and mail.MAIL_PASSWORD:
            try:
                db = next(get_db())
                try:
                    new_count = await asyncio.to_thread(sync_received_emails, db)
                    if new_count:
                        logger.info("Received-email sync: %d new", new_count)
                finally:
                    db.close()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Received-email sync failed (will retry at the next poll): %s", exc)
        await asyncio.sleep(RECEIVED_EMAIL_POLL_SECONDS)
