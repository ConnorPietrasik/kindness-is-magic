"""Email campaigns — creation core and the delivery worker.

A campaign freezes its recipient set when it starts: an unscheduled campaign
resolves at creation or draft activation; a future ``scheduled_for`` campaign
is resolved by the worker at send time. Delivery is paced one recipient per
worker cycle so bulk sends trickle instead of bursting the SMTP account, and
two campaigns' sends are never closer than one idle poll.

Every send goes through ``send_email`` — the unsubscribe gate applies, and
one ``SentEmail`` row (kind ``campaign``) is logged per attempt. Progress is
crash-safe: delivery is at-least-once — a step interrupted after
``send_email``'s mid-step commit re-sends its recipient on restart (both
attempts stay in the log).
"""

import asyncio
import logging
from collections.abc import Callable
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import (
    EMAIL_CAMPAIGN_INTERVAL_SECONDS,
    EMAIL_CAMPAIGN_IDLE_POLL_SECONDS,
    EMAIL_CAMPAIGN_MAX_RECIPIENTS,
)
from app.database import get_db
from app.email_images import image_refs_for_message
from app.mail import CUSTOM_EMAIL_DEFAULT_SUBJECT, render_custom_message_html, send_email
from app.models import (
    CommitmentType,
    EmailCampaign,
    EmailCampaignRecipient,
    EmailCampaignRecipientSource,
    EmailCampaignRecipientStatus,
    EmailCampaignStatus,
    EmailKind,
    Family,
    FamilyClaim,
    Referrer,
    RecipientSegment,
    User,
    UserRole,
    WishLockLevel,
)

logger = logging.getLogger(__name__)


class CampaignResolutionError(Exception):
    """The campaign's selection resolved to an unusable recipient set.

    Raised by ``create_campaign`` / ``activate_campaign`` / ``update_campaign``
    when there are no recipients at all, the set exceeds the cap, or a
    selection edit leaves the campaign with no roles, no segments, and no
    addresses; the route layer converts it to a 422.
    """


class CampaignStateError(Exception):
    """The campaign is in a state that rejects the operation.

    Raised by ``update_campaign`` when the campaign is not editable
    (something already settled, or it is terminal) and by
    ``activate_campaign`` when the campaign is not a draft; the route layer
    converts it to a 409.
    """


# State-segment resolvers — one per RecipientSegment value.


def _families_not_submitted_users(db: Session) -> list[User]:
    """Users of families that haven't submitted for review.

    A family is unsubmitted while it sits at the family lock with no review
    request pending. A referrer rejection sends the family back to that
    state (the request is cleared, the family lock stays) so it matches
    again; an admin rejection keeps the family at the referrer lock until
    its referrer re-submits, so it does not. A family at the referrer/admin
    lock has been submitted. Families with no user account contribute no
    recipients (the join excludes them).
    """
    family_ids = select(Family.id).where(
        Family.deleted_at.is_(None),
        Family.wish_lock_level == WishLockLevel.family,
        Family.wish_review_requested_at.is_(None),
    )
    return db.query(User).filter(User.family_id.in_(family_ids), User.deleted_at.is_(None)).order_by(User.id).all()


def _referrers_families_not_submitted_users(db: Session) -> list[User]:
    """Users of referrers with at least one family not yet submitted.

    A referrer has submitted a family once it leaves the family lock
    (approval promotes it to the referrer lock), so the predicate is simply
    a non-deleted family at the family lock — whether or not the family has
    requested review yet. Families with no referrer attribute to no one;
    soft-deleted referrers are excluded.
    """
    referrer_ids = (
        select(Family.referrer_id)
        .select_from(Family)
        .join(Referrer, Referrer.id == Family.referrer_id)
        .where(
            Family.deleted_at.is_(None),
            Family.referrer_id.isnot(None),
            Family.wish_lock_level == WishLockLevel.family,
            Referrer.deleted_at.is_(None),
        )
        .distinct()
    )
    return db.query(User).filter(User.referrer_id.in_(referrer_ids), User.deleted_at.is_(None)).order_by(User.id).all()


def _donors_unfulfilled_gift_claim_users(db: Session) -> list[User]:
    """Accounts holding an active gift claim that isn't fulfilled yet.

    Any claim-capable role can hold a claim (not only ``donor``), so the
    resolver returns the claim's donor account regardless of its role.
    """
    donor_ids = (
        select(FamilyClaim.donor_user_id)
        .where(
            FamilyClaim.deleted_at.is_(None),
            FamilyClaim.commitment_type == CommitmentType.gifts,
            FamilyClaim.fulfilled_at.is_(None),
        )
        .distinct()
    )
    return db.query(User).filter(User.id.in_(donor_ids), User.deleted_at.is_(None)).order_by(User.id).all()


SEGMENT_RESOLVERS: dict[RecipientSegment, Callable[[Session], list[User]]] = {
    RecipientSegment.families_not_submitted_for_review: _families_not_submitted_users,
    RecipientSegment.referrers_families_not_submitted: _referrers_families_not_submitted_users,
    RecipientSegment.donors_unfulfilled_gift_claims: _donors_unfulfilled_gift_claim_users,
}


def resolve_campaign_recipients(
    db: Session,
    roles: list[UserRole],
    segments: list[RecipientSegment],
    extra_emails: list[str],
) -> list[dict]:
    """Resolve a campaign selection to a snapshot of recipients.

    Send order: role users by id, then segment users in enum-segment order, then
    manual-only addresses. Dedup precedence manual > segment > role — a later
    bucket overwrites the ``source``/``segment`` but keeps the user id, so an
    address in several selections counts once. Soft-deleted users never resolve;
    resolution is deterministic (enum order, not request order).
    """
    resolved: dict[str, dict] = {}
    if roles:
        users = db.query(User).filter(User.role.in_(roles), User.deleted_at.is_(None)).order_by(User.id).all()
        for user in users:
            resolved[user.email] = {
                "email": user.email,
                "user_id": user.id,
                "role": user.role.value,
                "segment": None,
                "source": EmailCampaignRecipientSource.role,
            }
    for segment in RecipientSegment:
        if segment not in segments:
            continue
        for user in SEGMENT_RESOLVERS[segment](db):
            entry = resolved.get(user.email)
            if entry is None:
                resolved[user.email] = {
                    "email": user.email,
                    "user_id": user.id,
                    "role": user.role.value,
                    "segment": segment.value,
                    "source": EmailCampaignRecipientSource.segment,
                }
            else:
                # Segment wins over role as the source; the user id survives.
                entry["segment"] = segment.value
                entry["source"] = EmailCampaignRecipientSource.segment
    for raw in extra_emails:
        email = raw.strip().lower()
        if not email:
            continue
        if email in resolved:
            # Explicit manual entry wins over role/segment resolution; keep
            # the user id so the recipient row can still show the account name.
            resolved[email]["source"] = EmailCampaignRecipientSource.manual
        else:
            resolved[email] = {
                "email": email,
                "user_id": None,
                "role": None,
                "segment": None,
                "source": EmailCampaignRecipientSource.manual,
            }
    return list(resolved.values())


def _normalize_manual_emails(raw: list[str]) -> list[str]:
    """Normalize manual addresses for storage: strip + lowercase, drop
    empties, dedupe (first occurrence wins)."""
    seen: set[str] = set()
    normalized: list[str] = []
    for entry in raw:
        email = entry.strip().lower()
        if email and email not in seen:
            seen.add(email)
            normalized.append(email)
    return normalized


def _resolve_recipients_or_raise(
    db: Session,
    roles: list[UserRole],
    segments: list[RecipientSegment],
    extra_emails: list[str],
) -> list[dict]:
    """Resolve a selection, raising ``CampaignResolutionError`` when it is
    empty or exceeds ``EMAIL_CAMPAIGN_MAX_RECIPIENTS`` (the shared check
    behind create and activate)."""
    recipients = resolve_campaign_recipients(db, roles, segments, extra_emails)
    if not recipients:
        raise CampaignResolutionError("No recipients: select at least one role or state segment, or add an email address")
    if len(recipients) > EMAIL_CAMPAIGN_MAX_RECIPIENTS:
        raise CampaignResolutionError(f"Too many recipients ({len(recipients)} — the limit is {EMAIL_CAMPAIGN_MAX_RECIPIENTS})")
    return recipients


def _resolve_selection_or_defer(
    db: Session,
    roles: list[UserRole],
    segments: list[RecipientSegment],
    extra_emails: list[str],
    scheduled_for: datetime | None,
) -> list[dict] | None:
    """Resolve a selection now, or defer it to the worker at send time.

    A campaign whose ``scheduled_for`` is in the future keeps its raw
    selection instead (returns ``None`` — no recipient rows): the worker
    resolves it when it becomes due, so a state segment matches the users
    in that state *then*. No time, or a time already passed (due now),
    resolves immediately — raising ``CampaignResolutionError`` when the
    selection is empty or over the cap.
    """
    if scheduled_for is not None and scheduled_for > datetime.now(timezone.utc):
        return None
    return _resolve_recipients_or_raise(db, roles, segments, extra_emails)


def _add_recipient_rows(db: Session, campaign: EmailCampaign, recipients: list[dict]) -> None:
    """Create the snapshot rows for a resolved selection."""
    db.add_all(
        EmailCampaignRecipient(
            campaign_id=campaign.id,
            email=r["email"],
            user_id=r["user_id"],
            source=r["source"],
        )
        for r in recipients
    )


def create_campaign(
    db: Session,
    created_by: User,
    subject: str | None,
    message: str,
    roles: list[UserRole],
    segments: list[RecipientSegment],
    extra_emails: list[str],
    scheduled_for: datetime | None = None,
) -> EmailCampaign:
    """Create an activated campaign in the caller's transaction.

    Send-ASAP (or already-due) campaigns resolve recipients now (raising
    ``CampaignResolutionError`` when empty or over the cap) and freeze the
    snapshot; a future ``scheduled_for`` stores the raw selection unresolved —
    the worker resolves it at send time. Does **not** commit.
    """
    recipients = _resolve_selection_or_defer(db, roles, segments, extra_emails, scheduled_for)

    campaign = EmailCampaign(
        created_by=created_by.id,
        subject=(subject or "").strip() or CUSTOM_EMAIL_DEFAULT_SUBJECT,
        message=message,
        roles=[role.value for role in roles],
        segments=[segment.value for segment in segments],
        extra_emails=_normalize_manual_emails(extra_emails),
        scheduled_for=scheduled_for,
        total_recipients=len(recipients or []),
    )
    db.add(campaign)
    if recipients is not None:
        db.flush()  # assign campaign.id for the recipient rows
        _add_recipient_rows(db, campaign, recipients)
    return campaign


def create_draft(
    db: Session,
    created_by: User,
    subject: str | None,
    message: str,
    roles: list[UserRole],
    segments: list[RecipientSegment],
    extra_emails: list[str],
    scheduled_for: datetime | None = None,
) -> EmailCampaign:
    """Create a draft campaign: store the raw (normalized) selection, resolve
    nothing. The snapshot freezes at activation; a draft is valid even if its
    selection would resolve to zero users today. Does **not** commit.
    """
    campaign = EmailCampaign(
        created_by=created_by.id,
        subject=(subject or "").strip() or CUSTOM_EMAIL_DEFAULT_SUBJECT,
        message=message,
        roles=[role.value for role in roles],
        segments=[segment.value for segment in segments],
        extra_emails=_normalize_manual_emails(extra_emails),
        scheduled_for=scheduled_for,
        status=EmailCampaignStatus.draft,
    )
    db.add(campaign)
    return campaign


def activate_campaign(db: Session, campaign: EmailCampaign) -> EmailCampaign:
    """Activate a draft: flip to ``pending`` and freeze the snapshot the same way
    ``create_campaign`` does (immediately, or at send time when a future
    ``scheduled_for`` is stored). Raises ``CampaignStateError`` when the campaign
    is not a draft. Does **not** commit.
    """
    if campaign.status != EmailCampaignStatus.draft:
        raise CampaignStateError("Only drafts can be sent — the campaign is already active")
    recipients = _resolve_selection_or_defer(
        db,
        [UserRole(r) for r in campaign.roles],
        [RecipientSegment(s) for s in campaign.segments],
        campaign.extra_emails,
        campaign.scheduled_for,
    )
    if recipients is not None:
        _add_recipient_rows(db, campaign, recipients)
        campaign.total_recipients = len(recipients)
    campaign.status = EmailCampaignStatus.pending
    return campaign


def update_campaign(
    db: Session,
    campaign: EmailCampaign,
    *,
    subject: str | None = None,
    message: str | None = None,
    roles: list[UserRole] | None = None,
    segments: list[RecipientSegment] | None = None,
    extra_emails: list[str] | None = None,
    scheduled_for: datetime | None = None,
    clear_scheduled_for: bool = False,
) -> EmailCampaign:
    """Apply an admin edit to a not-yet-delivering campaign.

    Editable means draft/pending with nothing settled (``sent_count`` /
    ``failed_count`` both 0) — otherwise ``CampaignStateError``. A selection
    change replaces that dimension of the stored selection and, when the
    campaign's snapshot is frozen (it has recipient rows), re-resolves the
    recipients and replaces its pending rows. ``scheduled_for``: ``None`` =
    no-op, ``clear_scheduled_for`` = clear, a value = set. Does **not** commit —
    the caller owns the transaction and holds the row lock.
    """
    if campaign.status not in (EmailCampaignStatus.draft, EmailCampaignStatus.pending) or campaign.sent_count or campaign.failed_count:
        raise CampaignStateError("Campaign is already delivering — it can no longer be edited")
    if subject is not None:
        campaign.subject = subject.strip() or CUSTOM_EMAIL_DEFAULT_SUBJECT
    if message is not None:
        campaign.message = message
    if clear_scheduled_for:
        campaign.scheduled_for = None
    elif scheduled_for is not None:
        campaign.scheduled_for = scheduled_for
    if roles is not None or segments is not None or extra_emails is not None:
        new_roles = [role.value for role in roles] if roles is not None else list(campaign.roles or [])
        new_segments = [segment.value for segment in segments] if segments is not None else list(campaign.segments or [])
        new_extra = _normalize_manual_emails(extra_emails) if extra_emails is not None else list(campaign.extra_emails or [])
        if not new_roles and not new_segments and not new_extra:
            raise CampaignResolutionError("No recipients: select at least one role or state segment, or add an email address")
        campaign.roles = new_roles
        campaign.segments = new_segments
        campaign.extra_emails = new_extra
        # An unresolved scheduled campaign keeps its stored selection — the
        # worker resolves it at send time.
        if campaign.status == EmailCampaignStatus.pending and _campaign_has_rows(db, campaign.id):
            recipients = _resolve_recipients_or_raise(
                db,
                [UserRole(r) for r in new_roles],
                [RecipientSegment(s) for s in new_segments],
                new_extra,
            )
            # May wait out a worker's in-flight recipient row lock, so an
            # in-flight send is counted but its row is replaced like the rest
            # (no audit row for that one send).
            db.query(EmailCampaignRecipient).filter(
                EmailCampaignRecipient.campaign_id == campaign.id,
                EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending,
            ).delete(synchronize_session=False)
            _add_recipient_rows(db, campaign, recipients)
            campaign.total_recipients = len(recipients)
    return campaign


def cancel_campaign(db: Session, campaign: EmailCampaign) -> EmailCampaign:
    """Cancel a campaign: flip every pending recipient to canceled.

    Idempotent. A campaign that never had recipient rows (canceled unresolved
    scheduled campaign) settles to ``canceled``; when no recipient is pending but
    rows exist, it settles to ``completed`` — everything was actually delivered.
    Does **not** commit.
    """
    if campaign.status in (EmailCampaignStatus.completed, EmailCampaignStatus.canceled):
        return campaign
    canceled = (
        db.query(EmailCampaignRecipient)
        .filter(
            EmailCampaignRecipient.campaign_id == campaign.id,
            EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending,
        )
        .update(
            {EmailCampaignRecipient.status: EmailCampaignRecipientStatus.canceled},
            synchronize_session=False,
        )
    )
    if canceled or not _campaign_has_rows(db, campaign.id):
        # A skipped recipient (or one that never had rows) settles to canceled.
        campaign.status = EmailCampaignStatus.canceled
    else:
        # Rows were settled without a skip — settle as completed, not canceled.
        campaign.status = EmailCampaignStatus.completed
        if campaign.completed_at is None:
            campaign.completed_at = datetime.now(timezone.utc)
    return campaign


async def process_next_campaign_email(db: Session) -> EmailCampaign | None:
    """Deliver the next single recipient of the earliest-due active campaign.

    A due ``pending`` campaign without recipient rows is an unresolved scheduled
    one: its selection resolves now (send time), then settles (nothing matched →
    completed; over the cap → canceled) or queues its rows, of which this step
    sends the first. Otherwise the step claims the earliest-due campaign's
    lowest-id pending recipient (``FOR UPDATE``; a concurrent cancel wins the row
    and the worker claims the next), sends it via the shared ``send_email`` path,
    and marks the campaign ``completed`` when no pending rows remain. Commits
    each step. Returns ``None`` when no due campaign has work.
    """
    now = datetime.now(timezone.utc)
    campaign = (
        db.query(EmailCampaign)
        .filter(
            EmailCampaign.status.in_([EmailCampaignStatus.pending, EmailCampaignStatus.sending]),
            (EmailCampaign.scheduled_for.is_(None)) | (EmailCampaign.scheduled_for <= now),
        )
        .join(EmailCampaignRecipient, EmailCampaignRecipient.campaign_id == EmailCampaign.id)
        .filter(EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending)
        .order_by(func.coalesce(EmailCampaign.scheduled_for, EmailCampaign.created_at).asc(), EmailCampaign.id)
        .first()
    )
    if campaign is None:
        # Nothing with rows to send — a due scheduled campaign may still
        # need its selection resolved (send time).
        campaign = _resolve_due_unresolved_campaign(db, now)
        if campaign is None:
            return None

    if campaign.status == EmailCampaignStatus.pending:
        campaign.status = EmailCampaignStatus.sending

    recipient = (
        db.query(EmailCampaignRecipient)
        .filter(
            EmailCampaignRecipient.campaign_id == campaign.id,
            EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending,
        )
        .order_by(EmailCampaignRecipient.id)
        .with_for_update()
        .first()
    )
    if recipient is None:
        # A cancel flipped every remaining row underneath us.
        campaign.status = EmailCampaignStatus.canceled
        db.commit()
        return campaign

    # The unsubscribe gate inside send_email applies here too.
    result = await send_email(
        to=recipient.email,
        subject=campaign.subject,
        html_body=render_custom_message_html(campaign.message, image_refs_for_message(db, campaign.message)),
        db=db,
        kind=EmailKind.campaign,
        user_id=campaign.created_by,
    )

    now = datetime.now(timezone.utc)
    if result["sent"]:
        recipient.status = EmailCampaignRecipientStatus.sent
        recipient.sent_at = now
        campaign.sent_count += 1
    else:
        recipient.status = EmailCampaignRecipientStatus.failed
        recipient.failure_reason = result.get("reason")
        campaign.failed_count += 1
        # ERROR log only — no admin failure-notice emails: a bulk run would
        # storm the admin inbox. (No email address in the log — PII rule.)
        logger.error("Campaign email failed: campaign_id=%s reason=%s", campaign.id, result.get("reason"))

    # Sessions run with autoflush off — flush so the remaining-pending check
    # below sees this row's settled status.
    db.flush()

    remaining = (
        db.query(EmailCampaignRecipient.id)
        .filter(
            EmailCampaignRecipient.campaign_id == campaign.id,
            EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending,
        )
        .first()
        is not None
    )
    if not remaining and campaign.status in (EmailCampaignStatus.pending, EmailCampaignStatus.sending):
        campaign.status = EmailCampaignStatus.completed
        campaign.completed_at = now

    db.commit()
    logger.info(
        "Campaign email sent: campaign_id=%s progress=%d/%d failed=%d",
        campaign.id,
        campaign.sent_count,
        campaign.total_recipients,
        campaign.failed_count,
    )
    return campaign


def _resolve_due_unresolved_campaign(db: Session, now: datetime) -> EmailCampaign | None:
    """Resolve the earliest-due scheduled campaign that has no rows yet.

    A selection matching nothing settles the campaign to ``completed``; one over
    ``EMAIL_CAMPAIGN_MAX_RECIPIENTS`` settles to ``canceled`` (the cap is never
    silently clamped). Otherwise the rows are added (flushed, not committed) and
    the campaign is returned so the caller sends its first recipient. The campaign
    row is locked so a concurrent edit can't swap the selection mid-resolve.
    """
    campaign_id = (
        db.query(EmailCampaign.id)
        .filter(
            EmailCampaign.status == EmailCampaignStatus.pending,
            (EmailCampaign.scheduled_for.is_(None)) | (EmailCampaign.scheduled_for <= now),
        )
        .outerjoin(EmailCampaignRecipient, EmailCampaignRecipient.campaign_id == EmailCampaign.id)
        .group_by(EmailCampaign.id)
        .having(func.count(EmailCampaignRecipient.id) == 0)
        .order_by(func.coalesce(EmailCampaign.scheduled_for, EmailCampaign.created_at).asc(), EmailCampaign.id)
        .scalar()
    )
    if campaign_id is None:
        return None
    campaign = db.query(EmailCampaign).filter(EmailCampaign.id == campaign_id).with_for_update().first()
    if campaign is None or campaign.status != EmailCampaignStatus.pending:
        # A cancel or edit settled it while it was being picked.
        return None
    recipients = resolve_campaign_recipients(
        db,
        [UserRole(r) for r in campaign.roles],
        [RecipientSegment(s) for s in campaign.segments],
        campaign.extra_emails,
    )
    if not recipients:
        campaign.status = EmailCampaignStatus.completed
        campaign.completed_at = datetime.now(timezone.utc)
        db.commit()
        logger.info("Scheduled campaign %s resolved to no recipients at send time — completed with zero sent", campaign.id)
        return None
    if len(recipients) > EMAIL_CAMPAIGN_MAX_RECIPIENTS:
        campaign.status = EmailCampaignStatus.canceled
        db.commit()
        # The no-email-in-logs scanner flags any log arg named *email*, so the
        # cap goes through a neutral local.
        cap = EMAIL_CAMPAIGN_MAX_RECIPIENTS
        logger.error(
            "Scheduled campaign %s over the recipient cap at send time (%d > %d) — canceled",
            campaign.id,
            len(recipients),
            cap,
        )
        return None
    _add_recipient_rows(db, campaign, recipients)
    campaign.total_recipients = len(recipients)
    db.flush()
    return campaign


def _campaign_has_rows(db: Session, campaign_id: int) -> bool:
    return db.query(EmailCampaignRecipient.id).filter(EmailCampaignRecipient.campaign_id == campaign_id).first() is not None


def _campaign_has_pending_recipients(db: Session, campaign_id: int) -> bool:
    return (
        db.query(EmailCampaignRecipient.id)
        .filter(
            EmailCampaignRecipient.campaign_id == campaign_id,
            EmailCampaignRecipient.status == EmailCampaignRecipientStatus.pending,
        )
        .first()
        is not None
    )


async def _pace_ongoing_campaign(db: Session, campaign_id: int) -> None:
    """Sleep out the post-send interval in idle-poll chunks, returning early the
    moment the campaign has no pending recipients left (an admin cancel is the
    only thing that can clear them while the worker is asleep). A rollback
    before every sleep chunk keeps the long sleeps connection-free.
    """
    elapsed = 0.0
    while elapsed < EMAIL_CAMPAIGN_INTERVAL_SECONDS:
        db.rollback()  # never sleep while holding the check's connection
        chunk = min(EMAIL_CAMPAIGN_IDLE_POLL_SECONDS, EMAIL_CAMPAIGN_INTERVAL_SECONDS - elapsed)
        await asyncio.sleep(chunk)
        elapsed += chunk
        if not _campaign_has_pending_recipients(db, campaign_id):
            return


async def campaign_worker_loop() -> None:
    """Deliver campaign emails one per cycle, paced to avoid SMTP throttling.

    Runs forever in the leader worker (started by the app lifespan,
    disabled in tests via DISABLE_BACKGROUND_TASKS). After a cycle that
    delivered an email of a campaign that still has recipients queued it
    paces the next send (see ``_pace_ongoing_campaign``) and continues
    without extra sleep; after a cycle that settles a campaign — and when
    nothing is due — it waits one idle poll, so two campaign emails are
    never sent closer together than ``EMAIL_CAMPAIGN_IDLE_POLL_SECONDS``.
    DB errors are logged and swallowed (the next cycle retries) — mirroring
    ``deadline_checks_loop``. Cancelled on shutdown by the caller.
    """
    while True:
        sleep_seconds = EMAIL_CAMPAIGN_IDLE_POLL_SECONDS
        try:
            db = next(get_db())
            try:
                campaign = await process_next_campaign_email(db)
                if campaign is not None and campaign.status == EmailCampaignStatus.sending:
                    # Pace in chunks (ends early if canceled), then continue the
                    # same campaign without extra wait.
                    await _pace_ongoing_campaign(db, campaign.id)
                    sleep_seconds = 0
                # A settled campaign keeps the default idle poll, which is also
                # the minimum gap between two campaigns' sends.
            finally:
                db.close()
        except Exception as exc:  # noqa: BLE001
            logger.error("Email campaign worker step failed (will retry): %s", exc, exc_info=True)
        await asyncio.sleep(sleep_seconds)
