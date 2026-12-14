"""Rendered examples of every app email template.

Two consumers read this one registry:

* ``GET /api/admin/emails/templates`` — the admin **Templates** tab, which
  renders each example so staff can see what an email looks like without
  triggering a send.
* ``generate_email_examples.py`` — the CLI that writes the same HTML to a
  folder of files for offline browsing.

Everything here is example data: invented names, codes, and links, rendered
through the real ``build_*`` functions in ``mail.py`` and wrapped with the real
``_wrap_email``, so a preview is byte-for-byte what a recipient would get.
Nothing in this module sends, stores, or reads anything.
"""

import enum
from dataclasses import dataclass
from datetime import datetime, timezone

from app.config import APP_BASE_URL, CASH_CLAIM_GROCERIES_AMOUNT_USD, CASH_CLAIM_PAYMENT_HOURS, LARGE_CASH_CLAIM_NOTIFY_THRESHOLD
from app.mail import (
    _wrap_email,
    build_admin_email_failure_notice,
    build_claim_cancellation_notice,
    build_claim_confirmation_email,
    build_family_invite_email,
    build_family_pending_email,
    build_family_rejected_email,
    build_family_verified_email,
    build_invite_email,
    build_invite_reminder_email,
    build_large_cash_claim_notice,
    build_password_reset_email,
    build_payment_confirmed_email,
    build_payment_email_failure_notice,
    build_payment_expired_email,
    build_payment_request_email,
    build_referrer_approved_email,
    build_referrer_rejected_email,
    commitment_label,
)
from app.models import CommitmentType, EmailKind

# A fake unsubscribe token — real links are signed per recipient
# (``mail._unsubscribe_url``); examples only need to show the footer exists.
_EXAMPLE_UNSUBSCRIBE_URL = f"{APP_BASE_URL}/api/auth/unsubscribe?token=example"


class TemplateAudience(str, enum.Enum):
    """Who receives a template — the admin gallery groups on this."""

    referrer = "referrer"
    family = "family"
    donor = "donor"
    account = "account"
    staff = "staff"


# Group order follows the order the program runs: referrers bring families,
# families get sponsored, anyone with an account can reset a password, and
# staff get the tripwires. ``EMAIL_TEMPLATES`` is sorted by this rank at import
# (stable, so declaration order sets the sequence inside a group) — the gallery
# renders groups in first-appearance order, so this tuple is the single source
# of truth for both the API payload and the tab.
_AUDIENCE_ORDER: tuple[TemplateAudience, ...] = (
    TemplateAudience.referrer,
    TemplateAudience.family,
    TemplateAudience.donor,
    TemplateAudience.account,
    TemplateAudience.staff,
)


@dataclass(frozen=True)
class TemplateExample:
    """One template plus the example data it renders with.

    Entries declare the builder's ``body``; ``html`` is the finished document
    it renders to — brand header, body, and the unsubscribe footer a real send
    would carry — computed on access rather than stored, so there is no second
    copy to fall out of step.
    """

    key: str
    label: str
    kind: EmailKind
    audience: TemplateAudience
    trigger: str
    subject: str
    body: str
    include_unsubscribe_link: bool = True
    notes: str | None = None

    @property
    def html(self) -> str:
        """The full email document, wrapped exactly as ``send_email`` wraps it."""
        unsubscribe_url = _EXAMPLE_UNSUBSCRIBE_URL if self.include_unsubscribe_link else None
        return _wrap_email(self.body, unsubscribe_url)


# Two families share the payment examples (one with the groceries add-on) so
# the cart table, its totals row, and the plural copy are all visible.
_PAYMENT_LINES = [
    {"display_id": "3-2", "includes_groceries": True, "line_total_usd": 600},
    {"display_id": "4-1", "includes_groceries": False, "line_total_usd": 500},
]
_PAYMENT_TOTAL_USD = 1100

# Seventeen families so the large-order display-ID list shows its truncation
# (first 15, then "…and 2 more").
_LARGE_ORDER_IDS = [f"{ref}-{n}" for ref in ("3", "4", "5") for n in range(1, 6)] + ["5-6", "5-7"]


_EXAMPLES: list[TemplateExample] = [
    # ------------------------------------------------------------------
    # Referrers
    # ------------------------------------------------------------------
    TemplateExample(
        key="referrer-invite",
        label="Referrer invite",
        kind=EmailKind.referrer_invite,
        audience=TemplateAudience.referrer,
        trigger="Sent when an admin creates a referrer invite code.",
        subject="You're invited to join Kindness Is Magic",
        body=build_invite_email(
            code="KRI-ABC12DEF",
            family_limit=5,
            expires_at=datetime(2025, 7, 15, 12, 0),
            from_name="Sarah Johnson",
        ),
    ),
    TemplateExample(
        key="referrer-invite-custom",
        label="Referrer invite (personal message)",
        kind=EmailKind.referrer_invite,
        audience=TemplateAudience.referrer,
        trigger="The same send when the admin writes their own message instead of the default prose.",
        subject="You're invited to join Kindness Is Magic",
        notes="The admin's message replaces the greeting, intro, family-limit line, and closing; the code, expiry, and button are unchanged.",
        body=build_invite_email(
            code="KRI-QST45GHI",
            # Required by the builder, but the custom-message variant ignores it
            # (the limit line is part of the prose it replaces).
            family_limit=4,
            expires_at=datetime(2025, 9, 10, 17, 0),
            email_message=(
                "Hi Dana —\n\nWould you help us connect two families this year? You'd get a code to bring them on,\n"
                "and we'd take it from there. No pressure at all if it's not a good season.\n\nThank you,\nThe KIM team"
            ),
        ),
    ),
    TemplateExample(
        key="referrer-invite-locked",
        label="Referrer invite (email-locked)",
        kind=EmailKind.referrer_invite,
        audience=TemplateAudience.referrer,
        trigger="An invite locked to one address — registration must use that email.",
        subject="You're invited to join Kindness Is Magic",
        notes="The Get Started link carries the locked email, and registration is restricted to it.",
        body=build_invite_email(
            code="KRI-XYZ98GHI",
            family_limit=3,
            expires_at=datetime(2025, 8, 1, 9, 30),
            from_name="Michael Chen",
            email="locked@example.com",
        ),
    ),
    TemplateExample(
        key="referrer-invite-reminder",
        label="Referrer invite reminder",
        kind=EmailKind.referrer_invite_reminder,
        audience=TemplateAudience.referrer,
        trigger="Sent from the admin invite list for an invite that hasn't been redeemed yet.",
        subject="Reminder: you're invited to join Kindness Is Magic",
        notes="Re-arms a lapsed invite, so the expiry shown is the new window.",
        body=build_invite_reminder_email(
            code="KRI-XYZ98GHI",
            family_limit=3,
            expires_at=datetime(2025, 8, 1, 9, 30),
            email="locked@example.com",
        ),
    ),
    TemplateExample(
        key="referrer-approved",
        label="Referrer approved",
        kind=EmailKind.referrer_approved,
        audience=TemplateAudience.referrer,
        trigger="An admin approves a referrer's account.",
        subject="Your Kindness Is Magic account has been approved ✨",
        body=build_referrer_approved_email(referrer_name="David Park"),
    ),
    TemplateExample(
        key="referrer-rejected",
        label="Referrer rejected",
        kind=EmailKind.referrer_rejected,
        audience=TemplateAudience.referrer,
        trigger="An admin declines a referrer's account.",
        subject="Update on your Kindness Is Magic account",
        body=build_referrer_rejected_email(referrer_name="David Park"),
    ),
    TemplateExample(
        key="family-pending",
        label="New family pending verification",
        kind=EmailKind.family_pending,
        audience=TemplateAudience.referrer,
        trigger="A family registers with a referrer's family invite code and starts as pending.",
        subject="New family awaiting your verification — The Rodriguez Family",
        notes="Goes to the referrer, not the family — it asks them to confirm the referral.",
        body=build_family_pending_email(family_name="The Rodriguez Family", referrer_name="Sarah Johnson"),
    ),
    # ------------------------------------------------------------------
    # Families
    # ------------------------------------------------------------------
    TemplateExample(
        key="family-invite",
        label="Family invite",
        kind=EmailKind.family_invite,
        audience=TemplateAudience.family,
        trigger="A referrer invites a family to register.",
        subject="You're invited to join Kindness Is Magic",
        body=build_family_invite_email(code="KFI-JKL34MNO", referrer_name="Sarah Johnson", email="family@example.com"),
    ),
    TemplateExample(
        key="family-verified",
        label="Family verified",
        kind=EmailKind.family_verified,
        audience=TemplateAudience.family,
        trigger="The referrer confirms a pending family.",
        subject="Your family has been confirmed — Kindness Is Magic ✨",
        body=build_family_verified_email(family_name="The Rodriguez Family", referrer_name="Sarah Johnson"),
    ),
    TemplateExample(
        key="family-rejected",
        label="Family rejected",
        kind=EmailKind.family_rejected,
        audience=TemplateAudience.family,
        trigger="The referrer does not recognize a pending family.",
        subject="Your family was not confirmed — Kindness Is Magic",
        body=build_family_rejected_email(family_name="The Rodriguez Family", referrer_name="Sarah Johnson"),
    ),
    # ------------------------------------------------------------------
    # Donors / sponsors
    # ------------------------------------------------------------------
    TemplateExample(
        key="claim-confirmation",
        label="Sponsorship confirmation",
        kind=EmailKind.claim_confirmation,
        audience=TemplateAudience.donor,
        trigger="A donor commits to a family's wish list.",
        subject="Sponsorship Confirmation — Family 3-2",
        notes="The donor's record of the commitment, and the route to the printable wish cards.",
        body=build_claim_confirmation_email(
            donor_name="Alex Thompson",
            family_display_id="3-2",
            family_wish="Warm clothes and school supplies",
            family_bio="A family of four looking for winter clothing and school supplies.",
            people=[
                {
                    "given_name": "Emma",
                    "age": 8,
                    "wishes": [
                        {"type": "practical", "description": "A winter coat", "size": "Medium", "color": "Red"},
                        {"type": "fun", "description": "A doll", "size": None, "color": None},
                    ],
                },
                {
                    "given_name": "Liam",
                    "age": 5,
                    "wishes": [
                        {"type": "practical", "description": "Warm boots", "size": "Size 14", "color": None},
                        {"type": "fun", "description": "Lego set", "size": None, "color": None},
                    ],
                },
                {
                    "given_name": "Maria",
                    "age": 34,
                    "wishes": [{"type": "adult", "description": "Winter jacket", "size": "Large", "color": "Navy"}],
                },
            ],
            claim_detail_url=f"{APP_BASE_URL}/donor/claims/42",
            wish_cards_url=f"{APP_BASE_URL}/families/17/wish-cards",
            gift_card_amount_usd=CASH_CLAIM_GROCERIES_AMOUNT_USD,
        ),
    ),
    TemplateExample(
        key="payment-request",
        label="Payment request",
        kind=EmailKind.payment_request,
        audience=TemplateAudience.donor,
        trigger="The please-pay nudge — at cash checkout and on the gifts→cash toggle.",
        subject="Sponsor a family — payment of $1,100 required",
        notes=f"At most one per payment window ({CASH_CLAIM_PAYMENT_HOURS} hours); carries the Zeffy instructions.",
        body=build_payment_request_email(
            donor_name="Alex Thompson",
            lines=_PAYMENT_LINES,
            total_usd=_PAYMENT_TOTAL_USD,
            expires_at=datetime(2025, 7, 31, 12, 0),
            cart_url=f"{APP_BASE_URL}/donor/cart",
        ),
    ),
    TemplateExample(
        key="payment-confirmed",
        label="Payment confirmed",
        kind=EmailKind.payment_confirmed,
        audience=TemplateAudience.donor,
        trigger="A payment is applied — webhook, manual confirm, or admin match.",
        subject="Sponsorship Payment Confirmed — $1,100",
        notes="Off by default (SEND_PAYMENT_CONFIRMED_EMAIL) — Zeffy emails its own receipt.",
        body=build_payment_confirmed_email(
            donor_name="Alex Thompson",
            lines=_PAYMENT_LINES,
            total_usd=_PAYMENT_TOTAL_USD,
        ),
    ),
    TemplateExample(
        key="payment-expired",
        label="Payment expired",
        kind=EmailKind.payment_expired,
        audience=TemplateAudience.donor,
        trigger="Unpaid sponsorships are swept when the payment window closes.",
        subject="Your sponsorship payment window has closed",
        body=build_payment_expired_email(donor_name="Alex Thompson", lines=_PAYMENT_LINES),
    ),
    # ------------------------------------------------------------------
    # Anyone with an account
    # ------------------------------------------------------------------
    TemplateExample(
        key="password-reset",
        label="Password reset",
        kind=EmailKind.password_reset,
        audience=TemplateAudience.account,
        trigger="A password reset is requested.",
        subject="Reset your Kindness Is Magic password",
        include_unsubscribe_link=False,  # transactional — no preference to change
        body=build_password_reset_email(reset_link=f"{APP_BASE_URL}/reset-password?token=eyJhbGciOiJIUzI1NiJ9.example"),
    ),
    # ------------------------------------------------------------------
    # Staff
    # ------------------------------------------------------------------
    TemplateExample(
        key="sponsorship-email-failure",
        label="Sponsorship confirmation email failed",
        kind=EmailKind.admin_failure_notice,
        audience=TemplateAudience.staff,
        trigger="A sponsorship confirmation could not be delivered.",
        subject="[Kindness Is Magic] Sponsorship Confirmation Email Failed",
        include_unsubscribe_link=False,
        body=build_admin_email_failure_notice(
            donor_email="alex.thompson@example.com",
            family_display_id="3-2",
            claim_id=42,
            error_summary="SMTP connection refused",
        ),
    ),
    TemplateExample(
        key="payment-email-failure",
        label="Payment email failed",
        kind=EmailKind.admin_failure_notice,
        audience=TemplateAudience.staff,
        trigger="Any payment-flow email (request, confirmation, expiry) could not be delivered.",
        subject="[Kindness Is Magic] Sponsorship Payment Email Failed (payment_request)",
        include_unsubscribe_link=False,
        body=build_payment_email_failure_notice(
            donor_email="alex.thompson@example.com",
            payment_kind="payment_request",
            error_summary="SMTP connection refused",
        ),
    ),
    TemplateExample(
        key="large-cash-order-notice",
        label="Large cash order",
        kind=EmailKind.large_cash_claim_notice,
        audience=TemplateAudience.staff,
        trigger=f"A donor's pending cash cart passes {LARGE_CASH_CLAIM_NOTIFY_THRESHOLD} families at checkout.",
        subject="[Kindness Is Magic] Large cash sponsorship — 17 families",
        include_unsubscribe_link=False,
        notes="Staff tripwire, not a donor email — cash is uncapped, so this is a review prompt.",
        body=build_large_cash_claim_notice(
            donor_name="Alex Thompson",
            donor_email="alex.thompson@example.com",
            family_count=len(_LARGE_ORDER_IDS),
            total_usd=8500,
            display_ids=_LARGE_ORDER_IDS,
        ),
    ),
    TemplateExample(
        key="sponsorship-cancellation-notice",
        label="Sponsorship cancelled",
        kind=EmailKind.claim_cancellation_notice,
        audience=TemplateAudience.staff,
        trigger="A donor cancels an unpaid sponsorship.",
        subject="[Kindness Is Magic] Sponsorship cancelled — Family 3-2",
        include_unsubscribe_link=False,
        notes="Staff notice, not a donor email — an admin cancelling their own work sends nothing.",
        body=build_claim_cancellation_notice(
            donor_name="Alex Thompson",
            donor_email="alex.thompson@example.com",
            family_display_id="3-2",
            family_name="The Nguyen family",
            claim_id=42,
            commitment=commitment_label(CommitmentType.cash, True),
            sponsored_since=datetime(2026, 11, 18, 21, 5, tzinfo=timezone.utc),
            cancelled_by="Alex Thompson",
            cancelled_by_role="Donor",
        ),
    ),
]


# Sorted into audience order; the sort is stable, so declaration order sets
# the sequence inside each group.
EMAIL_TEMPLATES: list[TemplateExample] = sorted(_EXAMPLES, key=lambda e: _AUDIENCE_ORDER.index(e.audience))


def _keys_by_kind() -> dict[EmailKind, list[str]]:
    """Group the registry by send kind, keeping each group in gallery order."""
    grouped: dict[EmailKind, list[str]] = {}
    for template in EMAIL_TEMPLATES:
        grouped.setdefault(template.kind, []).append(template.key)
    return grouped


# What a logged send maps to in the gallery — the sent-email log's drill-in
# links there instead of showing an empty body (only custom messages keep one).
# A kind can carry several templates (an invite with a personal message, the
# locked re-send), so a row points at the set, not a single entry; freeform
# text (``custom_message``, ``campaign``) has no entry here at all.
TEMPLATE_KEYS_BY_KIND: dict[EmailKind, list[str]] = _keys_by_kind()
