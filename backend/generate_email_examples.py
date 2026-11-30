#!/usr/bin/env python3
"""Generate standalone HTML examples of all email types (no sending required).

Usage:
    python3 generate_email_examples.py [--output-dir /path/to/dir]

Outputs one HTML file per email type. Open them in a browser to preview.
"""

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

# Ensure we can import from app/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.mail import (
    _wrap_email,
    build_admin_email_failure_notice,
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
)
from app.config import CASH_CLAIM_GROCERIES_AMOUNT_USD

# ---------------------------------------------------------------------------
# Example data
# ---------------------------------------------------------------------------

EXAMPLES = [
    {
        "filename": "01-referrer-invite.html",
        "label": "Referrer Invite",
        "body": build_invite_email(
            code="KRI-ABC12DEF",
            family_limit=5,
            expires_at=datetime(2025, 7, 15, 12, 0),
            from_name="Sarah Johnson",
        ),
        "unsubscribe": True,
    },
    {
        # Real sends always pass from_name (admins fall back to "Kindness Fairy")
        "filename": "02-referrer-invite-locked.html",
        "label": "Referrer Invite (email-locked)",
        "body": build_invite_email(
            code="KRI-XYZ98GHI",
            family_limit=3,
            expires_at=datetime(2025, 8, 1, 9, 30),
            from_name="Michael Chen",
            email="locked@example.com",
        ),
        "unsubscribe": True,
    },
    {
        # The reminder counterpart to the locked invite above: same code,
        # limit, and recipient — only the reminder prose differs.
        "filename": "03-referrer-invite-reminder.html",
        "label": "Referrer Invite Reminder",
        "body": build_invite_reminder_email(
            code="KRI-XYZ98GHI",
            family_limit=3,
            expires_at=datetime(2025, 8, 1, 9, 30),
            email="locked@example.com",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "04-password-reset.html",
        "label": "Password Reset",
        "body": build_password_reset_email(reset_link="https://kindnessismagic.love/reset-password?token=eyJhbGciOiJIUzI1NiJ9.example"),
        "unsubscribe": False,  # exempt from unsubscribe
    },
    {
        "filename": "05-family-pending.html",
        "label": "Family Pending Verification (to referrer)",
        "body": build_family_pending_email(
            family_name="The Rodriguez Family",
            referrer_name="Sarah Johnson",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "06-family-verified.html",
        "label": "Family Verified (to family)",
        "body": build_family_verified_email(
            family_name="The Rodriguez Family",
            referrer_name="Sarah Johnson",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "07-family-rejected.html",
        "label": "Family Rejected (to family)",
        "body": build_family_rejected_email(
            family_name="The Rodriguez Family",
            referrer_name="Sarah Johnson",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "08-family-invite.html",
        "label": "Family Invite (from referrer)",
        "body": build_family_invite_email(
            code="KFI-JKL34MNO",
            referrer_name="Sarah Johnson",
            email="family@example.com",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "09-referrer-approved.html",
        "label": "Referrer Approved",
        "body": build_referrer_approved_email(
            referrer_name="David Park",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "10-referrer-rejected.html",
        "label": "Referrer Rejected",
        "body": build_referrer_rejected_email(
            referrer_name="David Park",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "11-claim-confirmation.html",
        "label": "Donor Claim Confirmation",
        "body": build_claim_confirmation_email(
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
                    "wishes": [
                        {"type": "adult", "description": "Winter jacket", "size": "Large", "color": "Navy"},
                    ],
                },
            ],
            claim_detail_url="https://kindnessismagic.love/donor/claims/42",
            wish_cards_url="https://kindnessismagic.love/families/17/wish-cards",
            gift_card_amount_usd=CASH_CLAIM_GROCERIES_AMOUNT_USD,
        ),
        "unsubscribe": True,
    },
    {
        "filename": "12-admin-email-failure.html",
        "label": "Admin Email Failure Notice",
        "body": build_admin_email_failure_notice(
            donor_email="alex.thompson@example.com",
            family_display_id="3-2",
            claim_id=42,
            error_summary="SMTP connection refused",
        ),
        "unsubscribe": False,
    },
    # Payment-flow emails share a two-family cart (one with the groceries
    # add-on) so the line table, totals row, and plural copy are all visible.
    {
        "filename": "13-payment-request.html",
        "label": "Payment Request (please-pay nudge)",
        "body": build_payment_request_email(
            donor_name="Alex Thompson",
            lines=[
                {"display_id": "3-2", "includes_groceries": True, "line_total_usd": 600},
                {"display_id": "4-1", "includes_groceries": False, "line_total_usd": 500},
            ],
            total_usd=1100,
            expires_at=datetime(2025, 7, 31, 12, 0),
            cart_url="https://kindnessismagic.love/donor/cart",
        ),
        "unsubscribe": True,
    },
    {
        "filename": "14-payment-confirmed.html",
        "label": "Payment Confirmed (off by default — Zeffy sends its own receipt)",
        "body": build_payment_confirmed_email(
            donor_name="Alex Thompson",
            lines=[
                {"display_id": "3-2", "includes_groceries": True, "line_total_usd": 600},
                {"display_id": "4-1", "includes_groceries": False, "line_total_usd": 500},
            ],
            total_usd=1100,
        ),
        "unsubscribe": True,
    },
    {
        "filename": "15-payment-expired.html",
        "label": "Payment Expired (window closed)",
        "body": build_payment_expired_email(
            donor_name="Alex Thompson",
            lines=[
                {"display_id": "3-2", "includes_groceries": True, "line_total_usd": 600},
                {"display_id": "4-1", "includes_groceries": False, "line_total_usd": 500},
            ],
        ),
        "unsubscribe": True,
    },
    {
        "filename": "16-admin-payment-failure.html",
        "label": "Admin Payment Email Failure Notice",
        "body": build_payment_email_failure_notice(
            donor_email="alex.thompson@example.com",
            payment_kind="payment_request",
            error_summary="SMTP connection refused",
        ),
        "unsubscribe": False,
    },
    # Staff tripwire: the donor's pending cash cart crossed
    # LARGE_CASH_CLAIM_NOTIFY_THRESHOLD (5) at checkout. Seventeen families
    # are shown so the display-ID list's truncation (first 15 + "…and 2
    # more") is visible in the preview.
    {
        "filename": "17-large-cash-claim-notice.html",
        "label": "Large Cash Order Notice (staff tripwire)",
        "body": build_large_cash_claim_notice(
            donor_name="Alex Thompson",
            donor_email="alex.thompson@example.com",
            family_count=17,
            total_usd=8500,
            display_ids=[
                "3-1",
                "3-2",
                "3-3",
                "3-4",
                "3-5",
                "4-1",
                "4-2",
                "4-3",
                "4-4",
                "4-5",
                "5-1",
                "5-2",
                "5-3",
                "5-4",
                "5-5",
                "5-6",
                "5-7",
            ],
        ),
        "unsubscribe": False,  # staff notification — no unsubscribe link
    },
]


def main():
    parser = argparse.ArgumentParser(description="Generate email HTML examples")
    parser.add_argument(
        "--output-dir",
        default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "email_examples"),
        help="Output directory for HTML files (default: email_examples/)",
    )
    args = parser.parse_args()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"Generating email examples into: {output_dir}\n")

    for example in EXAMPLES:
        unsubscribe_url = "https://kindnessismagic.love/api/auth/unsubscribe?token=example" if example["unsubscribe"] else None
        full_html = _wrap_email(example["body"], unsubscribe_url)

        filepath = output_dir / example["filename"]
        filepath.write_text(full_html, encoding="utf-8")
        print(f"  ✓ {example['filename']}  —  {example['label']}")

    print("\nDone. Open the files in a browser to preview.")
    print(f"  Example: open {output_dir / '01-referrer-invite.html'}")


if __name__ == "__main__":
    main()
