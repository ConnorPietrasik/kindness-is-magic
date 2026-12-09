"""Tests for admin custom emails: POST /api/admin/emails/send.

Tests run with SUPPRESS_SEND=1, so a "sent" outcome means the SMTP layer
was skipped, not that a message went out. Failure paths are monkeypatched
per the test_mail.py pattern; the rate limiter is a no-op in tests
(DEBUG skip) and is intentionally not asserted here.
"""

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import login_as

DEFAULT_SUBJECT = "A message from Kindness Is Magic ✨"

SEND_URL = "/api/admin/emails/send"


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _sent_rows(db: Session):
    from app.models import EmailKind, SentEmail

    return db.query(SentEmail).filter(SentEmail.kind == EmailKind.custom_message).all()


class TestSendCustomEmail:
    """POST /api/admin/emails/send — send behaviour."""

    def test_admin_send_success(self, test_client: TestClient, admin_user, db: Session):
        """sent=true, one SentEmail row (kind custom_message, status sent,
        actor = admin, recipient trimmed + lowercased, subject/body stored)."""
        _admin_login(test_client)
        resp = test_client.post(
            SEND_URL,
            json={"recipient_email": "  Locked@Example.COM ", "subject": "Hi there", "message": "Hello!"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"sent": True, "reason": None, "unsubscribed_emails": [], "invalid_emails": []}

        rows = _sent_rows(db)
        assert len(rows) == 1
        row = rows[0]
        from app.models import EmailStatus

        assert row.status == EmailStatus.sent
        assert row.failure_reason is None
        assert row.recipient_email == "locked@example.com"
        assert row.user_id == admin_user.id
        # The history view: subject and body are recorded on the row.
        assert row.subject == "Hi there"
        assert row.body_html == "<p>Hello!</p>"
        # No envelope was requested — the columns stay NULL (not []).
        assert row.cc_emails is None
        assert row.bcc_emails is None
        # Freeform sends carry the unsubscribe footer.
        assert row.include_unsubscribe_link is True

    def test_blank_subject_uses_default_and_branded_wrap(self, test_client: TestClient, admin_user):
        """Blank (or missing) subject → default; body is escaped, paragraph-
        and line-break-rendered, wrapped with the branded header and the
        unsubscribe footer."""
        _admin_login(test_client)
        captured: list = []

        async def _capture(message):
            captured.append(message)

        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_capture)):
            resp = test_client.post(
                SEND_URL,
                json={"recipient_email": "a@example.com", "subject": "   ", "message": "Para one\n\nPara two\nwith break <b>bold</b>"},
            )
        assert resp.status_code == 200
        assert resp.json() == {"sent": True, "reason": None, "unsubscribed_emails": [], "invalid_emails": []}

        message = captured[0]
        assert message.subject == DEFAULT_SUBJECT
        # fastapi-mail normalizes recipients to NameEmail objects
        assert [r.email for r in message.recipients] == ["a@example.com"]
        # Plain text is escaped, blank line → new paragraph, single newline → <br/>
        assert "<p>Para one</p>" in message.body
        assert "<p>Para two<br/>with break &lt;b&gt;bold&lt;/b&gt;</p>" in message.body
        assert "<b>bold</b>" not in message.body
        # Branded wrap + unsubscribe footer
        assert "Kindness Is Magic" in message.body
        assert "click here to unsubscribe" in message.body

    def test_missing_subject_uses_default(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        captured: list = []

        async def _capture(message):
            captured.append(message)

        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_capture)):
            resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi"})
        assert resp.status_code == 200
        assert captured[0].subject == DEFAULT_SUBJECT

    def test_unsubscribed_recipient_blocked(self, test_client: TestClient, admin_user, db: Session):
        """Unsubscribed recipients are blocked and reported (not exempt):
        sent=false, reason=unsubscribed, the matching address named, and a
        failed log row."""
        from app.models import EmailPreference

        db.add(EmailPreference(email="gone@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "Gone@Example.com", "message": "Hi"})
        assert resp.status_code == 200
        assert resp.json() == {"sent": False, "reason": "unsubscribed", "unsubscribed_emails": ["gone@example.com"], "invalid_emails": []}

        rows = _sent_rows(db)
        assert len(rows) == 1
        from app.models import EmailStatus

        assert rows[0].status == EmailStatus.failed
        assert rows[0].failure_reason == "unsubscribed"
        assert rows[0].recipient_email == "gone@example.com"
        assert rows[0].user_id == admin_user.id

    def test_smtp_error_reported(self, test_client: TestClient, admin_user, db: Session):
        """SMTP failure (monkeypatched, never real SMTP): sent=false,
        reason=smtp_error, and a failed log row."""

        async def _raise(message):
            raise Exception("Connection refused")

        _admin_login(test_client)
        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_raise)):
            resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi"})
        assert resp.status_code == 200
        assert resp.json() == {"sent": False, "reason": "smtp_error", "unsubscribed_emails": [], "invalid_emails": []}

        rows = _sent_rows(db)
        assert len(rows) == 1
        from app.models import EmailStatus

        assert rows[0].status == EmailStatus.failed
        assert rows[0].failure_reason == "smtp_error"
        assert rows[0].user_id == admin_user.id
        # Failed attempts record the subject/body too — the history view
        # shows what was attempted.
        assert rows[0].subject is not None
        assert rows[0].body_html == "<p>Hi</p>"


class TestSendCustomEmailCcBcc:
    """POST /api/admin/emails/send — CC/BCC envelope."""

    def test_cc_bcc_sent_normalized_and_recorded(self, test_client: TestClient, admin_user, db: Session):
        """cc/bcc travel on the message (normalized + deduped) and are
        recorded on the log row."""
        captured: list = []

        async def _capture(message):
            captured.append(message)

        _admin_login(test_client)
        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_capture)):
            resp = test_client.post(
                SEND_URL,
                json={
                    "recipient_email": "to@example.com",
                    "message": "Hi",
                    "cc_emails": ["  CC@Example.com ", "cc@example.com", "other@x.com"],
                    "bcc_emails": [" B1@Example.COM ", "b2@x.com"],
                },
            )
        assert resp.status_code == 200
        assert resp.json() == {"sent": True, "reason": None, "unsubscribed_emails": [], "invalid_emails": []}

        message = captured[0]
        assert [r.email for r in message.recipients] == ["to@example.com"]
        assert [r.email for r in message.cc] == ["cc@example.com", "other@x.com"]
        assert [r.email for r in message.bcc] == ["b1@example.com", "b2@x.com"]

        row = _sent_rows(db)[0]
        assert row.cc_emails == ["cc@example.com", "other@x.com"]
        assert row.bcc_emails == ["b1@example.com", "b2@x.com"]

    def test_invalid_cc_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi", "cc_emails": ["nope"]})
        assert resp.status_code == 422

    def test_invalid_bcc_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi", "bcc_emails": ["nope"]})
        assert resp.status_code == 422

    def test_oversized_cc_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            SEND_URL,
            json={"recipient_email": "a@example.com", "message": "Hi", "cc_emails": ["a" * 109 + "@example.com"]},
        )
        assert resp.status_code == 422

    def test_unsubscribed_cc_blocks_whole_send(self, test_client: TestClient, admin_user, db: Session):
        """An opt-out beats a forgotten CC: the whole send is blocked, the
        matching address is named, nothing is built or sent, and the failed
        row keeps the requested envelope."""
        from app.models import EmailPreference, EmailStatus

        db.add(EmailPreference(email="cc-gone@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        captured: list = []

        async def _capture(message):
            captured.append(message)

        _admin_login(test_client)
        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_capture)):
            resp = test_client.post(
                SEND_URL,
                json={
                    "recipient_email": "to@example.com",
                    "message": "Hi",
                    "cc_emails": ["cc-gone@example.com", "ok@example.com"],
                },
            )
        assert resp.status_code == 200
        assert resp.json() == {
            "sent": False,
            "reason": "unsubscribed",
            "unsubscribed_emails": ["cc-gone@example.com"],
            "invalid_emails": [],
        }
        assert captured == []  # no message was built or sent

        row = _sent_rows(db)[0]
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "unsubscribed"
        # The requested envelope is kept so the log shows what was addressed.
        assert row.cc_emails == ["cc-gone@example.com", "ok@example.com"]
        assert row.body_html == "<p>Hi</p>"

    def test_unsubscribed_bcc_blocks_whole_send(self, test_client: TestClient, admin_user, db: Session):
        from app.models import EmailPreference, EmailStatus

        db.add(EmailPreference(email="bcc-gone@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        _admin_login(test_client)
        resp = test_client.post(
            SEND_URL,
            json={"recipient_email": "to@example.com", "message": "Hi", "bcc_emails": ["bcc-gone@example.com"]},
        )
        assert resp.status_code == 200
        assert resp.json() == {
            "sent": False,
            "reason": "unsubscribed",
            "unsubscribed_emails": ["bcc-gone@example.com"],
            "invalid_emails": [],
        }
        row = _sent_rows(db)[0]
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "unsubscribed"

    def test_multiple_unsubscribed_all_named_in_envelope_order(self, test_client: TestClient, admin_user, db: Session):
        """Several opt-outs are all named, in To → CC → BCC order, so the
        admin fixes everything in one pass."""
        from app.models import EmailPreference

        for email in ("cc1@example.com", "cc2@example.com", "bcc1@example.com"):
            db.add(EmailPreference(email=email, unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()

        _admin_login(test_client)
        resp = test_client.post(
            SEND_URL,
            json={
                "recipient_email": "to@example.com",
                "message": "Hi",
                "cc_emails": ["cc2@example.com", "cc1@example.com"],
                "bcc_emails": ["bcc1@example.com"],
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["sent"] is False
        assert body["reason"] == "unsubscribed"
        assert body["unsubscribed_emails"] == ["cc2@example.com", "cc1@example.com", "bcc1@example.com"]

    def test_invalid_cc_named_in_response_and_recorded(self, test_client: TestClient, admin_user, db: Session):
        """A Cc the app's looser validation accepts (.test) only fails at the
        mail layer — the response names the part + address (not the
        recipient), and the failed row keeps the envelope with the part in
        its reason."""
        from app.models import EmailStatus

        captured: list = []

        async def _capture(message):
            captured.append(message)

        _admin_login(test_client)
        with patch("app.mail.mail_manager.send_message", new=MagicMock(side_effect=_capture)):
            resp = test_client.post(
                SEND_URL,
                json={
                    "recipient_email": "to@example.com",
                    "message": "Hi",
                    "cc_emails": ["bad@example.test"],
                },
            )
        assert resp.status_code == 200
        assert resp.json() == {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": "cc", "address": "bad@example.test"}],
        }
        assert captured == []  # no message was built or sent

        row = _sent_rows(db)[0]
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "invalid_address (cc: bad@example.test)"
        assert row.cc_emails == ["bad@example.test"]

    def test_invalid_recipient_named_as_to(self, test_client: TestClient, admin_user, db: Session):
        """A To address the mail layer rejects is named with part "to" — the
        pre-existing failure, now explicit."""
        from app.models import EmailStatus

        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "bad@example.test", "message": "Hi"})
        assert resp.status_code == 200
        assert resp.json() == {
            "sent": False,
            "reason": "invalid_address",
            "unsubscribed_emails": [],
            "invalid_emails": [{"part": "to", "address": "bad@example.test"}],
        }

        row = _sent_rows(db)[0]
        assert row.status == EmailStatus.failed
        assert row.failure_reason == "invalid_address"


class TestSendCustomEmailAuth:
    """POST /api/admin/emails/send — access control."""

    def test_401_unauthenticated(self, test_client: TestClient, admin_user):
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi"})
        assert resp.status_code == 401

    def test_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi"})
        assert resp.status_code == 403


class TestSendCustomEmailValidation:
    """POST /api/admin/emails/send — request validation (422s)."""

    def test_missing_recipient_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"message": "Hi"})
        assert resp.status_code == 422

    def test_invalid_recipient_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "not-an-email", "message": "Hi"})
        assert resp.status_code == 422

    def test_blank_message_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        for message in ("", "   \n  "):
            resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": message})
            assert resp.status_code == 422, message

    def test_oversized_message_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "x" * 5001})
        assert resp.status_code == 422

    def test_message_at_limit_ok(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "x" * 5000})
        assert resp.status_code == 200

    def test_oversized_recipient_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a" * 109 + "@example.com", "message": "Hi"})
        assert resp.status_code == 422

    def test_recipient_at_limit_ok(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a" * 108 + "@example.com", "message": "Hi"})
        assert resp.status_code == 200

    def test_oversized_subject_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi", "subject": "s" * 201})
        assert resp.status_code == 422

    def test_subject_at_limit_ok(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(SEND_URL, json={"recipient_email": "a@example.com", "message": "Hi", "subject": "s" * 200})
        assert resp.status_code == 200
