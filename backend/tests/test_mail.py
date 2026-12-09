"""Tests for mail infrastructure (Phase 1): mail helpers, unsubscribe endpoint, EmailPreference model."""

from datetime import datetime, timedelta, timezone
from unittest.mock import patch, MagicMock

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import SECRET_KEY, ALGORITHM
from app.models import EmailKind

# ---------------------------------------------------------------------------
# Mail module unit tests
# ---------------------------------------------------------------------------


class TestUnsubscribeUrl:
    def test_generates_valid_jwt_token(self):
        from app.mail import _unsubscribe_url

        url = _unsubscribe_url("test@example.com")
        assert "/api/auth/unsubscribe?token=" in url

        # Extract token and decode
        token = url.split("token=")[1]
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        assert payload["email"] == "test@example.com"

    def test_token_is_purpose_scoped_and_expiring(self):
        """Tokens carry type=unsubscribe and an exp ~30 days out."""
        from app.mail import _unsubscribe_url

        url = _unsubscribe_url("test@example.com")
        token = url.split("token=")[1]
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        assert payload["type"] == "unsubscribe"
        assert payload["exp"] > datetime.now(timezone.utc).timestamp()
        ttl_days = (payload["exp"] - datetime.now(timezone.utc).timestamp()) / 86400
        assert 29 < ttl_days <= 30

    def test_url_uses_app_base_url(self, monkeypatch):
        from app import mail as mail_mod

        # mail.py imports APP_BASE_URL at module level, so we patch the binding on mail_mod directly
        monkeypatch.setattr(mail_mod, "APP_BASE_URL", "http://custom.example.com")
        url = mail_mod._unsubscribe_url("test@example.com")
        assert url.startswith("http://custom.example.com/api/auth/unsubscribe?token=")


class TestSendEmail:
    async def test_returns_sent_true_on_success(self, monkeypatch):
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        # MagicMock db — the unsubscribe gate's query returns no rows, so
        # the send is never blocked in these unit tests.
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            result = await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.password_reset,
            )

        assert result["sent"] is True
        assert result["reason"] is None
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []

    async def test_returns_unsubscribed_when_blocked(self, db: Session):
        from app.mail import send_email
        from app.models import EmailPreference

        db.add(EmailPreference(email="test@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)) as mock_send:
            result = await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.password_reset,
            )

        assert result == {
            "sent": False,
            "reason": "unsubscribed",
            "unsubscribed_emails": ["test@example.com"],
            "invalid_emails": [],
            "sent_email_id": None,
        }
        mock_send.assert_not_called()  # nothing is built or sent

    async def test_exempt_bypasses_unsubscribe_check(self, monkeypatch):
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            result = await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.password_reset,
                exempt_unsubscribe=True,
            )

        assert result["sent"] is True
        assert result["reason"] is None
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []

    async def test_smtp_error_returns_failure(self, monkeypatch):
        from app.mail import send_email

        async def _raise(*args, **kwargs):
            raise Exception("Connection refused")

        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", side_effect=_raise):
            result = await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.password_reset,
            )

        assert result["sent"] is False
        assert result["reason"] == "smtp_error"
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []
        assert result["sent_email_id"] is None

    async def test_wraps_body_with_branding(self, monkeypatch):
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Custom Body</p>",
                mock_db,
                kind=EmailKind.family_invite,
            )

        # Verify the HTML passed to send_message includes branding
        call_args = mock_send.call_args
        html = call_args[0][0].body
        assert "Kindness Is Magic" in html
        assert "Custom Body" in html
        assert "unsubscribe" in html.lower()

    async def test_exempt_omits_unsubscribe_link(self, monkeypatch):
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            await send_email(
                "test@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.admin_failure_notice,
                user_id=1,
                exempt_unsubscribe=True,
                include_unsubscribe_link=False,
            )

        html = mock_send.call_args[0][0].body
        assert "unsubscribe" not in html.lower()

    async def test_footer_link_is_per_recipient_without_cc_bcc(self, monkeypatch):
        """No CC/BCC: the footer carries the token link bound to the To address."""
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            await send_email(
                "to@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.custom_message,
            )

        html = mock_send.call_args[0][0].body
        assert "/api/auth/unsubscribe?token=" in html
        assert "/api/auth/unsubscribe/enter" not in html

    @pytest.mark.parametrize("cc_bcc", [(True, False), (False, True), (True, True)])
    async def test_footer_link_is_enter_email_page_with_cc_or_bcc(self, monkeypatch, cc_bcc):
        """One shared footer can't carry a per-recipient token: with CC or
        BCC on the envelope the link is the enter-your-email page, so each
        recipient unsubscribes their own address (not the To's)."""
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            await send_email(
                "to@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.custom_message,
                cc=["cc@example.com"] if cc_bcc[0] else (),
                bcc=["bcc@example.com"] if cc_bcc[1] else (),
            )

        html = mock_send.call_args[0][0].body
        assert "/api/auth/unsubscribe/enter" in html
        assert "/api/auth/unsubscribe?token=" not in html

    @pytest.mark.parametrize(
        ("envelope", "invalid"),
        [
            ({"cc": ["bad@example.test"]}, [("cc", "bad@example.test")]),
            ({"bcc": ["bad@example.invalid"]}, [("bcc", "bad@example.invalid")]),
            (
                {"cc": ["ok@example.com", "bad@example.test"], "bcc": ["also@example.localhost"]},
                [("cc", "bad@example.test"), ("bcc", "also@example.localhost")],
            ),
        ],
    )
    async def test_invalid_cc_bcc_address_named_per_part_and_not_sent(self, monkeypatch, envelope, invalid):
        """A CC/BCC the app's looser validation accepts but the mail layer
        rejects (special-use domains) blocks the send and is named with its
        envelope part — the To address may be perfectly fine, so blaming the
        recipient would be wrong. Nothing is built or sent."""
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            result = await send_email(
                "to@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.custom_message,
                **envelope,
            )

        assert result == {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": part, "address": address} for part, address in invalid],
            "sent_email_id": None,
        }
        mock_send.assert_not_called()  # nothing is built or sent

    async def test_invalid_to_address_named_as_to(self, monkeypatch):
        """A To address the mail layer rejects is named with part "to" —
        same as the old behavior, now explicit."""
        from app.mail import send_email

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.mail_manager.send_message", mock_send):
            result = await send_email(
                "bad@example.test",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.custom_message,
            )

        assert result == {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": "to", "address": "bad@example.test"}],
            "sent_email_id": None,
        }
        mock_send.assert_not_called()

    async def test_construction_failure_fallback_names_offender_from_error_info(self, monkeypatch):
        """Defensive fallback: if MessageSchema construction fails after the
        up-front envelope check passed (only possible if the two ever
        disagree — e.g. a fastapi_mail change), the response names the
        offending envelope field from pydantic's error info instead of
        blaming the recipient, and nothing is built or sent."""
        from fastapi_mail import MessageSchema
        from pydantic import ValidationError

        from app.mail import send_email

        # A real ValidationError with the loc on the cc field — generated
        # by the mail layer itself, so the test exercises the same error
        # shape send_email would see.
        construction_error: ValidationError | None = None
        try:
            MessageSchema(recipients=["to@example.com"], body="b", subtype="html", cc=["bad@example.test"])
            pytest.fail("expected MessageSchema to reject the cc address")
        except ValidationError as exc:
            construction_error = exc
        assert construction_error is not None

        async def _no_op(*args, **kwargs):
            return None

        mock_send = MagicMock(side_effect=_no_op)
        mock_db = MagicMock()
        with patch("app.mail.MessageSchema", side_effect=construction_error), patch("app.mail.mail_manager.send_message", mock_send):
            result = await send_email(
                "to@example.com",
                "Test Subject",
                "<p>Body</p>",
                mock_db,
                kind=EmailKind.custom_message,
                cc=["ok@example.com"],
            )

        assert result == {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": "cc", "address": "bad@example.test"}],
            "sent_email_id": None,
        }
        mock_send.assert_not_called()


class TestEmailTemplates:
    def test_invite_email_contains_code(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-ABC123",
            family_limit=10,
            expires_at=datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc),
        )
        assert "KMG-ABC123" in html
        assert "10" in html

    def test_invite_email_contains_expiry(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-XYZ789",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
        )
        assert "June 15, 2026" in html

    def test_invite_email_singular_family(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-SING",
            family_limit=1,
            expires_at=datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc),
        )
        assert "family." in html
        assert "families" not in html

    def test_invite_email_with_from_name(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-NAMED",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            from_name="Jane Smith",
        )
        assert "Jane Smith" in html
        assert "invited by" in html

    def test_invite_email_without_from_name(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-GENERIC",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
        )
        assert "invited by" not in html
        assert "You're invited" in html

    def test_password_reset_email_contains_link(self):
        from app.mail import build_password_reset_email

        html = build_password_reset_email("http://localhost:3000/reset?token=abc123")
        assert "http://localhost:3000/reset?token=abc123" in html
        assert "Reset Password" in html

    def test_password_reset_email_no_unsubscribe(self):
        from app.mail import build_password_reset_email

        html = build_password_reset_email("http://localhost:3000/reset?token=abc123")
        assert "unsubscribe" not in html.lower()

    def test_invite_email_with_email_param_contains_link(self):
        """When email param is provided, the Get Started link includes code+email."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-ABC123",
            family_limit=10,
            expires_at=datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc),
            email="test@example.com",
        )
        assert "register-referrer?code=KMG-ABC123&email=test%40example.com" in html

    def test_invite_email_without_email_param_has_plain_link(self):
        """When email param is not provided, the Get Started link is plain."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-ABC123",
            family_limit=10,
            expires_at=datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc),
        )
        assert '/register-referrer"' in html or "/register-referrer>" in html
        assert "?code=" not in html

    def test_invite_email_custom_message_rendered_escaped(self):
        """Custom message is plain text — HTML in it renders as escaped text."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-CUST",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            email="newref@example.com",
            email_message="Please watch <script>alert('x')</script> before registering",
        )
        assert "<script>" not in html
        assert "&lt;script&gt;" in html
        assert "alert(&#x27;x&#x27;)" in html

    def test_invite_email_custom_message_keeps_paragraph_and_line_structure(self):
        """Blank lines split paragraphs; single newlines within a paragraph become <br/>."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-TIME",
            family_limit=3,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            email_message="Hi there!\n\nTimeline:\n- Monday: intro call\n- Tuesday: site visit\n\nWarm regards,\nJane",
        )
        assert "<p>Hi there!</p>" in html
        assert "<p>Timeline:<br/>- Monday: intro call<br/>- Tuesday: site visit</p>" in html
        assert "<p>Warm regards,<br/>Jane</p>" in html

    def test_invite_email_custom_message_normalizes_crlf(self):
        """Windows line endings split paragraphs the same way."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-CRLF",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            email_message="Line one\r\n\r\nLine two",
        )
        assert "<p>Line one</p>" in html
        assert "<p>Line two</p>" in html

    def test_invite_email_custom_message_keeps_functional_block(self):
        """Code, locked-email note, expiry, and CTA still render with a custom message."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-FUNC",
            family_limit=2,
            expires_at=datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc),
            email="locked@example.com",
            email_message="Custom prose here.",
        )
        assert "Custom prose here." in html
        assert "KMG-FUNC" in html
        assert "locked to <strong>locked@example.com</strong>" in html
        assert "December 25, 2026" in html
        assert "Get Started" in html

    def test_invite_email_custom_message_replaces_default_prose(self):
        """Greeting, intro, family-limit line, and closing are gone when custom is set."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-CUST2",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            from_name="Jane Smith",
            email="newref@example.com",
            email_message="Custom prose here.",
        )
        assert "Custom prose here." in html
        assert "invited by" not in html
        assert "We'd love your help" not in html
        assert "connect up to" not in html
        assert "Thank you for being part of something wonderful" not in html

    def test_invite_email_custom_message_no_blank_line_without_limit_line(self):
        """The custom variant has no family-limit line — it must not leave a blank line in the block."""
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-BLANK",
            family_limit=2,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            email="locked@example.com",
            email_message="Custom prose here.",
        )
        assert "\n\n" not in html

    def test_invite_reminder_email_contains_code_and_expiry(self):
        from app.mail import build_invite_reminder_email

        html = build_invite_reminder_email(
            code="KMG-RMD001",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            email="ref@example.com",
        )
        assert "KMG-RMD001" in html
        assert "June 15, 2026" in html
        assert "Get Started" in html

    def test_invite_reminder_email_link_contains_code_and_email(self):
        """The Get Started link re-opens registration with code+email, like the original invite."""
        from app.mail import build_invite_reminder_email

        html = build_invite_reminder_email(
            code="KMG-RMD002",
            family_limit=10,
            expires_at=datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc),
            email="test@example.com",
        )
        assert "register-referrer?code=KMG-RMD002&email=test%40example.com" in html

    def test_invite_reminder_email_reads_as_reminder_not_invite(self):
        """Reminder prose, no inviter name, no custom-message slot — the original invite carried both."""
        from app.mail import build_invite_reminder_email

        html = build_invite_reminder_email(
            code="KMG-RMD003",
            family_limit=3,
            expires_at=datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc),
            email="ref@example.com",
        )
        assert "haven't registered yet" in html
        assert "invited by" not in html
        # The original invite's default prose is not repeated
        assert "Thank you for being part of something wonderful" not in html

    def test_invite_reminder_email_singular_family(self):
        from app.mail import build_invite_reminder_email

        html = build_invite_reminder_email(
            code="KMG-RMD004",
            family_limit=1,
            expires_at=datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc),
        )
        assert "<strong>1</strong> family." in html
        assert "families" not in html

    def test_family_invite_email_contains_code_and_name(self):
        from app.mail import build_family_invite_email

        html = build_family_invite_email(code="KFI-ABC123", referrer_name="Jane Smith", email="family@example.com")
        assert "KFI-ABC123" in html
        assert "Jane Smith" in html
        assert "register-family?code=KFI-ABC123&email=family%40example.com" in html

    def test_family_invite_email_url_encodes_special_chars(self):
        """A + in the address must stay %2B (raw + would decode to a space)."""
        from app.mail import build_family_invite_email

        html = build_family_invite_email(code="KFI-ABC123", referrer_name="Jane Smith", email="jane+gift@example.com")
        assert "email=jane%2Bgift%40example.com" in html

    def test_family_invite_email_has_get_started_button(self):
        from app.mail import build_family_invite_email

        html = build_family_invite_email(code="KFI-XYZ789", referrer_name="John Doe", email="family@example.com")
        assert "Get Started" in html

    def test_family_invite_email_links_wish_list_guide(self, monkeypatch):
        """The slimmed email points at the public wish list guide off APP_BASE_URL."""
        from app import mail as mail_mod
        from app.mail import build_family_invite_email

        monkeypatch.setattr(mail_mod, "APP_BASE_URL", "http://custom.example.com")
        html = build_family_invite_email(code="KFI-ABC123", referrer_name="Jane Smith", email="family@example.com")
        assert 'href="http://custom.example.com/wish-list-guide"' in html
        assert "wish list guide" in html

    # --- HTML escaping ---
    # Names/text reach the builders from self-registration through a rejector
    # that only catches *terminated* tags, so unterminated payloads pass
    # validation — the builders must escape before interpolating into HTML.

    IMG_PAYLOAD = "<img src=x onerror=alert(1)"

    def test_invite_email_escapes_from_name(self):
        from app.mail import build_invite_email

        html = build_invite_email(
            code="KMG-ESC",
            family_limit=5,
            expires_at=datetime(2026, 6, 15, 9, 30, tzinfo=timezone.utc),
            from_name=self.IMG_PAYLOAD,
        )
        assert "<img" not in html
        assert "&lt;img src=x onerror=alert(1)" in html

    def test_family_invite_email_escapes_referrer_name(self):
        from app.mail import build_family_invite_email

        html = build_family_invite_email(code="KFI-ESC", referrer_name=self.IMG_PAYLOAD, email="family@example.com")
        assert "<img" not in html
        assert "&lt;img src=x onerror=alert(1)" in html

    def test_family_pending_email_escapes_names(self):
        from app.mail import build_family_pending_email

        html = build_family_pending_email(self.IMG_PAYLOAD, "Ref <svg/onload=alert(2)")
        assert "<img" not in html
        assert "<svg" not in html
        assert "&lt;img src=x onerror=alert(1)" in html
        assert "&lt;svg/onload=alert(2)" in html

    def test_family_verified_email_escapes_names(self):
        from app.mail import build_family_verified_email

        html = build_family_verified_email(self.IMG_PAYLOAD, "Ref <svg/onload=alert(2)")
        assert "<img" not in html
        assert "<svg" not in html
        assert "&lt;img src=x onerror=alert(1)" in html
        assert "&lt;svg/onload=alert(2)" in html

    def test_family_rejected_email_escapes_names(self):
        from app.mail import build_family_rejected_email

        html = build_family_rejected_email(self.IMG_PAYLOAD, "Ref <svg/onload=alert(2)")
        assert "<img" not in html
        assert "<svg" not in html
        assert html.count("&lt;svg/onload=alert(2)") == 2  # referrer name appears twice

    def test_referrer_approved_email_escapes_name(self):
        from app.mail import build_referrer_approved_email

        html = build_referrer_approved_email(self.IMG_PAYLOAD)
        assert "<img" not in html
        assert "&lt;img src=x onerror=alert(1)" in html

    def test_referrer_rejected_email_escapes_name(self):
        from app.mail import build_referrer_rejected_email

        html = build_referrer_rejected_email(self.IMG_PAYLOAD)
        assert "<img" not in html
        assert "&lt;img src=x onerror=alert(1)" in html

    def test_payment_request_email_escapes_donor_name(self):
        from app.mail import build_payment_request_email

        html = build_payment_request_email(
            donor_name=self.IMG_PAYLOAD,
            lines=[{"display_id": "1-1", "includes_groceries": False, "line_total_usd": 100}],
            total_usd=100,
            expires_at=datetime(2026, 12, 25, tzinfo=timezone.utc),
            cart_url="http://localhost/donor/cart",
        )
        assert self.IMG_PAYLOAD not in html
        assert "&lt;img src=x onerror=alert(1)" in html


# ---------------------------------------------------------------------------
# Unsubscribe endpoint tests
# ---------------------------------------------------------------------------


class TestUnsubscribeEndpoint:
    def _make_token(
        self,
        email: str,
        token_type: str | None = "unsubscribe",
        exp_delta: timedelta = timedelta(days=30),
    ) -> str:
        """Create an unsubscribe JWT token for a given email (default: valid)."""
        claims: dict = {"email": email, "exp": datetime.now(timezone.utc) + exp_delta}
        if token_type is not None:
            claims["type"] = token_type
        return jwt.encode(claims, SECRET_KEY, algorithm=ALGORITHM)

    # -- GET /unsubscribe: confirmation page, no mutation -------------------

    def test_get_returns_confirm_page(self, test_client: TestClient, db: Session):
        token = self._make_token("user@example.com")
        resp = test_client.get(f"/api/auth/unsubscribe?token={token}")
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["cache-control"] == "no-store"  # credential + PII page, never cache
        assert "user@example.com" in resp.text
        # The page posts to the confirm endpoint carrying the token
        assert f"/api/auth/unsubscribe/confirm?token={token}" in resp.text

    def test_get_does_not_write_preference(self, test_client: TestClient, db: Session):
        """A bare GET (prefetcher / scanner) must never unsubscribe anyone."""
        from app.models import EmailPreference

        token = self._make_token("prefetched@example.com")
        resp = test_client.get(f"/api/auth/unsubscribe?token={token}")
        assert resp.status_code == 200
        assert db.query(EmailPreference).count() == 0

    def test_get_no_auth_required(self, test_client: TestClient):
        """The confirm page should render without authentication."""
        token = self._make_token("noauth@example.com")
        resp = test_client.get(f"/api/auth/unsubscribe?token={token}")
        assert resp.status_code == 200

    # -- POST /unsubscribe/confirm: performs the unsubscribe ----------------

    def test_confirm_creates_preference(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        token = self._make_token("new@example.com")
        resp = test_client.post(f"/api/auth/unsubscribe/confirm?token={token}")
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["cache-control"] == "no-store"  # credential + PII page, never cache
        assert "new@example.com" in resp.text

        pref = db.query(EmailPreference).filter(EmailPreference.email == "new@example.com").first()
        assert pref is not None
        assert pref.unsubscribed_at is not None

    def test_confirm_updates_existing(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference
        import time

        # Pre-create preference
        old_time = datetime(2020, 1, 1, tzinfo=timezone.utc)
        pref = EmailPreference(email="existing@example.com", unsubscribed_at=old_time)
        db.add(pref)
        db.commit()

        time.sleep(0.1)  # Ensure different timestamp

        token = self._make_token("existing@example.com")
        resp = test_client.post(f"/api/auth/unsubscribe/confirm?token={token}")
        assert resp.status_code == 200

        db.refresh(pref)
        assert pref.unsubscribed_at > old_time

    def test_confirm_no_auth_required(self, test_client: TestClient, db: Session):
        """Unsubscribe should work without authentication."""
        token = self._make_token("noauth2@example.com")
        resp = test_client.post(f"/api/auth/unsubscribe/confirm?token={token}")
        assert resp.status_code == 200

    def test_confirm_email_normalised(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        token = self._make_token("UPPER@EXAMPLE.COM")
        resp = test_client.post(f"/api/auth/unsubscribe/confirm?token={token}")
        assert resp.status_code == 200

        pref = db.query(EmailPreference).filter(EmailPreference.email == "upper@example.com").first()
        assert pref is not None

    # -- /unsubscribe/enter: email-entry flow for CC/BCC footers -----------

    def test_enter_get_renders_form_and_writes_nothing(self, test_client: TestClient, db: Session):
        """The CC/BCC footer page: a form to type one's own address; GET never unsubscribes."""
        from app.models import EmailPreference

        resp = test_client.get("/api/auth/unsubscribe/enter")
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["cache-control"] == "no-store"
        # The form posts the typed address back to the same path
        assert 'name="email"' in resp.text
        assert db.query(EmailPreference).count() == 0

    def test_enter_post_unsubscribes_and_normalises(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        resp = test_client.post("/api/auth/unsubscribe/enter", data={"email": "Enter@Example.com "})
        assert resp.status_code == 200
        assert "text/html" in resp.headers["content-type"]
        assert resp.headers["cache-control"] == "no-store"
        assert "enter@example.com" in resp.text  # done page names the address

        pref = db.query(EmailPreference).filter(EmailPreference.email == "enter@example.com").first()
        assert pref is not None
        assert pref.unsubscribed_at is not None

    def test_enter_post_updates_existing(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        # 2020 is far enough in the past that the handler's now() must differ
        old_time = datetime(2020, 1, 1, tzinfo=timezone.utc)
        pref = EmailPreference(email="again@example.com", unsubscribed_at=old_time)
        db.add(pref)
        db.commit()

        resp = test_client.post("/api/auth/unsubscribe/enter", data={"email": "again@example.com"})
        assert resp.status_code == 200

        db.refresh(pref)
        assert pref.unsubscribed_at > old_time

    def test_enter_post_invalid_email_rejected(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        resp = test_client.post("/api/auth/unsubscribe/enter", data={"email": "not-an-email"})
        assert resp.status_code == 400
        assert db.query(EmailPreference).count() == 0

    def test_enter_post_missing_email_rejected(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        resp = test_client.post("/api/auth/unsubscribe/enter", data={})
        assert resp.status_code == 400
        assert db.query(EmailPreference).count() == 0

    def test_enter_post_non_utf8_body_rejected_400(self, test_client: TestClient, db: Session):
        """A malformed (non-UTF-8) body is a 400, not a 500."""
        from app.models import EmailPreference

        resp = test_client.post("/api/auth/unsubscribe/enter", content=b"\xff\xfeemail=x@example.com")
        assert resp.status_code == 400
        assert db.query(EmailPreference).count() == 0

    # -- Token validation ----------------------------------------------------

    def test_get_invalid_token(self, test_client: TestClient):
        resp = test_client.get("/api/auth/unsubscribe?token=invalid-token-value")
        assert resp.status_code == 400
        assert "no longer valid" in resp.json()["detail"]

    def test_get_missing_token(self, test_client: TestClient):
        resp = test_client.get("/api/auth/unsubscribe")
        assert resp.status_code in (400, 422)

    def test_confirm_invalid_token(self, test_client: TestClient, db: Session):
        from app.models import EmailPreference

        resp = test_client.post("/api/auth/unsubscribe/confirm?token=invalid-token-value")
        assert resp.status_code == 400
        assert db.query(EmailPreference).count() == 0

    def test_confirm_missing_token(self, test_client: TestClient):
        resp = test_client.post("/api/auth/unsubscribe/confirm")
        assert resp.status_code in (400, 422)

    def test_expired_token_rejected(self, test_client: TestClient):
        """Expired tokens are rejected with a distinct message on both steps."""
        token = self._make_token("old@example.com", exp_delta=timedelta(hours=-1))

        resp = test_client.get(f"/api/auth/unsubscribe?token={token}")
        assert resp.status_code == 400
        assert "expired" in resp.json()["detail"].lower()

        resp = test_client.post(f"/api/auth/unsubscribe/confirm?token={token}")
        assert resp.status_code == 400
        assert "expired" in resp.json()["detail"].lower()

    def test_token_without_type_rejected(self, test_client: TestClient):
        """A valid session-style token (sub claim, no type) is not an unsubscribe token."""
        token = jwt.encode({"sub": "123", "role": "donor"}, SECRET_KEY, algorithm=ALGORITHM)
        assert test_client.get(f"/api/auth/unsubscribe?token={token}").status_code == 400
        assert test_client.post(f"/api/auth/unsubscribe/confirm?token={token}").status_code == 400

    def test_token_without_email_rejected(self, test_client: TestClient):
        """A valid unsubscribe-typed JWT but without the email claim should be rejected."""
        token = jwt.encode({"type": "unsubscribe", "exp": datetime.now(timezone.utc) + timedelta(days=1)}, SECRET_KEY, algorithm=ALGORITHM)
        assert test_client.get(f"/api/auth/unsubscribe?token={token}").status_code == 400
        assert test_client.post(f"/api/auth/unsubscribe/confirm?token={token}").status_code == 400

    @pytest.mark.filterwarnings("ignore:The HMAC key is \\d+ bytes long")
    def test_tampered_token_rejected(self, test_client: TestClient):
        """A token signed with a different key should be rejected."""
        bad_token = jwt.encode({"email": "hacker@example.com", "type": "unsubscribe"}, "wrong-secret", algorithm=ALGORITHM)
        assert test_client.get(f"/api/auth/unsubscribe?token={bad_token}").status_code == 400
        assert test_client.post(f"/api/auth/unsubscribe/confirm?token={bad_token}").status_code == 400


class TestSendEmailLogging:
    """send_email records one SentEmail row per attempt."""

    def _make_actor(self, db: Session):
        from app.models import User, UserRole
        from app.auth import get_password_hash

        user = User(
            email="actor@example.com",
            hashed_password=get_password_hash("ActorPass123!"),
            role=UserRole.referrer,
            display_name="Actor",
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user

    async def test_records_sent_row(self, db: Session):
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        actor = self._make_actor(db)

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)):
            result = await send_email(
                "Log@Example.com",
                "Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.family_invite,
                user_id=actor.id,
            )
        assert result["sent"] is True
        assert result["reason"] is None
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []

        rows = db.query(SentEmail).all()
        assert len(rows) == 1
        row = rows[0]
        assert row.recipient_email == "log@example.com"  # lowercased
        assert row.kind == EmailKind.family_invite
        assert row.status == EmailStatus.sent
        assert row.user_id == actor.id
        assert row.failure_reason is None
        assert row.sent_at is not None
        # Only custom-message emails record the email itself — template
        # kinds keep their subject/body/envelope columns NULL.
        assert row.subject is None
        assert row.body_html is None
        assert row.cc_emails is None
        assert row.bcc_emails is None

    async def test_custom_message_records_body_and_envelope(self, db: Session):
        """Custom (freeform admin) sends record the email itself — the admin
        history view's data (subject, body pre brand-chrome, envelope)."""
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)):
            result = await send_email(
                "Custom@Example.com",
                "Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.custom_message,
                cc=["Cc@Example.com", "cc@example.com"],
                bcc=["BCC@x.COM"],
            )
        assert result["sent"] is True
        assert result["reason"] is None
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []

        row = db.query(SentEmail).one()
        assert row.status == EmailStatus.sent
        assert row.subject == "Subject"
        assert row.body_html == "<p>Body</p>"  # pre brand-chrome
        assert row.cc_emails == ["cc@example.com"]  # normalized + deduped
        assert row.bcc_emails == ["bcc@x.com"]

    async def test_records_failed_row_on_unsubscribe(self, db: Session):
        from app.mail import send_email
        from app.models import EmailKind, EmailPreference, EmailStatus, SentEmail

        db.add(EmailPreference(email="nope@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        result = await send_email(
            "nope@example.com",
            "Subject",
            "<p>Body</p>",
            db,
            kind=EmailKind.claim_confirmation,
        )
        assert result == {
            "sent": False,
            "reason": "unsubscribed",
            "unsubscribed_emails": ["nope@example.com"],
            "invalid_emails": [],
            "sent_email_id": None,
        }

        rows = db.query(SentEmail).all()
        assert len(rows) == 1
        assert rows[0].kind == EmailKind.claim_confirmation
        assert rows[0].status == EmailStatus.failed
        assert rows[0].failure_reason == "unsubscribed"
        assert rows[0].user_id is None  # not provided
        # Template kinds record the attempt, but not the email itself.
        assert rows[0].subject is None
        assert rows[0].body_html is None

    async def test_records_failed_row_on_smtp_error(self, db: Session):
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        actor = self._make_actor(db)

        async def _raise(*args, **kwargs):
            raise Exception("Connection refused")

        with patch("app.mail.mail_manager.send_message", side_effect=_raise):
            result = await send_email(
                "broken@example.com",
                "Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.admin_failure_notice,
                user_id=actor.id,
            )
        assert result["sent"] is False
        assert result["reason"] == "smtp_error"
        assert result["unsubscribed_emails"] == []
        assert result["invalid_emails"] == []
        assert result["sent_email_id"] is None

        rows = db.query(SentEmail).all()
        assert len(rows) == 1
        assert rows[0].kind == EmailKind.admin_failure_notice
        assert rows[0].status == EmailStatus.failed
        assert rows[0].failure_reason == "smtp_error"
        assert rows[0].user_id == actor.id

    async def test_invalid_cc_records_envelope_and_names_the_part(self, db: Session):
        """A failed envelope validation records the attempt with the
        requested envelope, and the reason names the failing part (the
        recipient column alone can't say which field failed)."""
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)):
            result = await send_email(
                "to@example.com",
                "Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.custom_message,
                cc=["ok@example.com", "bad@example.test"],
            )
        assert result["sent"] is False
        assert result["reason"] == "invalid_address"

        row = db.query(SentEmail).one()
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "invalid_address (cc: bad@example.test)"
        # The requested envelope is kept so the log shows what was addressed.
        assert row.cc_emails == ["ok@example.com", "bad@example.test"]
        assert row.body_html == "<p>Body</p>"

    async def test_invalid_to_address_non_custom_kind_keeps_bare_reason(self, db: Session):
        """Template kinds (no cc/bcc) keep the bare ``invalid_address``
        reason — the row's recipient_email column already names the address,
        and the envelope columns stay NULL."""
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)):
            result = await send_email(
                "bad@example.test",
                "Subject",
                "<p>Body</p>",
                db,
                kind=EmailKind.family_invite,
            )
        assert result["sent"] is False
        assert result["invalid_emails"] == [{"part": "to", "address": "bad@example.test"}]

        row = db.query(SentEmail).one()
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "invalid_address"
        assert row.cc_emails is None
        assert row.bcc_emails is None

    async def test_one_row_per_attempt(self, db: Session):
        """Two consecutive attempts produce two rows."""
        from app.mail import send_email
        from app.models import EmailKind, EmailStatus, SentEmail

        async def _no_op(*args, **kwargs):
            return None

        with patch("app.mail.mail_manager.send_message", MagicMock(side_effect=_no_op)):
            await send_email("twice@example.com", "S", "<p>B</p>", db, kind=EmailKind.password_reset)
            await send_email("twice@example.com", "S", "<p>B</p>", db, kind=EmailKind.password_reset)

        rows = db.query(SentEmail).order_by(SentEmail.id).all()
        assert len(rows) == 2
        assert all(r.status == EmailStatus.sent for r in rows)
