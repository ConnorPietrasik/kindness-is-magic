"""Tests for the admin received-email inbox: list/detail/read/reply + banner summary.

Send paths run with SUPPRESS_SEND=1 (the SMTP layer is skipped, the rest of
``send_email`` — including the ``SentEmail`` log — runs for real), matching
test_admin_custom_email.py.
"""

import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import login_as

BASE = "/api/admin/emails/received"


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _seed_received(
    db: Session,
    from_email: str = "sender@example.com",
    from_name: str | None = "Sender",
    subject: str | None = "Hello",
    message_id: str | None = None,
    received_at: datetime | None = None,
    read: bool = False,
):
    from app.models import ReceivedEmail

    now = received_at or datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
    email = ReceivedEmail(
        imap_uid=1,
        message_id=message_id or f"<seed-{uuid.uuid4().hex}@example.com>",
        from_email=from_email,
        from_name=from_name,
        to_email="donotreply@kindnessismagic.love",
        subject=subject,
        text_body="plain body",
        html_body="<p>html body</p>",
        received_at=now,
        read_at=now if read else None,
    )
    db.add(email)
    db.commit()
    db.refresh(email)
    return email


class TestListReceivedEmails:
    def test_list_requires_admin(self, test_client: TestClient, admin_user):
        resp = test_client.get(BASE)
        assert resp.status_code in (401, 403)

    def test_list_default_order_and_envelope(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        older = _seed_received(db, subject="Older", received_at=datetime(2026, 12, 7, tzinfo=timezone.utc))
        newer = _seed_received(db, subject="Newer", received_at=datetime(2026, 12, 8, tzinfo=timezone.utc))
        resp = test_client.get(BASE)
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2
        # Newest first.
        assert [e["id"] for e in body["emails"]] == [newer.id, older.id]
        item = body["emails"][0]
        assert item["from_email"] == "sender@example.com"
        assert item["subject"] == "Newer"
        assert item["read_at"] is None
        assert item["replied_at"] is None

    def test_list_search_matches_from_or_subject(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        _seed_received(db, from_email="findme@example.com", subject="nothing special")
        _seed_received(db, from_email="other@example.com", subject="findme topic")
        _seed_received(db, from_email="third@example.com", subject="unrelated")
        resp = test_client.get(BASE, params={"search": "findme"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2
        assert {e["from_email"] for e in body["emails"]} == {"findme@example.com", "other@example.com"}

    def test_list_unread_filter(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        _seed_received(db, subject="unread one")
        _seed_received(db, subject="read one", read=True)
        resp = test_client.get(BASE, params={"unread": "true"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["emails"][0]["subject"] == "unread one"

    def test_list_columns_respected_with_always_include(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        _seed_received(db)
        resp = test_client.get(BASE, params={"columns": "subject"})
        assert resp.status_code == 200
        item = resp.json()["emails"][0]
        assert item["subject"] == "Hello"
        # read_at/replied_at/id drive the UI chips regardless of selection,
        # and from_name is the display half of the From cell (no toggle
        # controls it); required fields (from_email, received_at) are always
        # included — optional ones outside the selection are not.
        assert "read_at" in item
        assert "replied_at" in item
        assert item["from_name"] == "Sender"
        assert "to_email" not in item


class TestReceivedUnreadSummary:
    def test_counts_unread_and_names_newest(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        _seed_received(db, subject="older unread", received_at=datetime(2026, 12, 7, tzinfo=timezone.utc))
        _seed_received(db, subject="newest unread", received_at=datetime(2026, 12, 8, tzinfo=timezone.utc))
        _seed_received(db, subject="read", received_at=datetime(2026, 12, 9, tzinfo=timezone.utc), read=True)
        resp = test_client.get(f"{BASE}/unread-summary")
        assert resp.status_code == 200
        body = resp.json()
        assert body["count"] == 2
        assert body["newest"]["subject"] == "newest unread"

    def test_empty(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get(f"{BASE}/unread-summary")
        assert resp.status_code == 200
        assert resp.json() == {"count": 0, "newest": None}


class TestReceivedDetail:
    def test_detail_includes_bodies(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        email = _seed_received(db)
        resp = test_client.get(f"{BASE}/{email.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["text_body"] == "plain body"
        assert body["html_body"] == "<p>html body</p>"
        assert body["to_email"] == "donotreply@kindnessismagic.love"

    def test_detail_404(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get(f"{BASE}/999999")
        assert resp.status_code == 404


class TestReadToggle:
    def test_mark_read_and_clear(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        email = _seed_received(db)
        resp = test_client.post(f"{BASE}/{email.id}/read")
        assert resp.status_code == 200
        read_at = resp.json()["read_at"]
        assert read_at is not None

        # Idempotent: re-marking keeps the first timestamp.
        resp2 = test_client.post(f"{BASE}/{email.id}/read")
        assert resp2.json()["read_at"] == read_at

        resp3 = test_client.delete(f"{BASE}/{email.id}/read")
        assert resp3.status_code == 200
        assert resp3.json()["read_at"] is None

        # Clearing a fresh email is a no-op.
        resp4 = test_client.delete(f"{BASE}/{email.id}/read")
        assert resp4.status_code == 200
        assert resp4.json()["read_at"] is None

    def test_read_404(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.post(f"{BASE}/999999/read").status_code == 404


class TestReply:
    def _reply(self, client: TestClient, email_id: int, **overrides):
        payload = {"message": "Thanks for reaching out!"}
        payload.update(overrides)
        return client.post(f"{BASE}/{email_id}/reply", json=payload)

    def test_reply_success_links_log_row(self, test_client: TestClient, admin_user, db: Session):
        from app.models import EmailKind, EmailStatus, SentEmail

        _admin_login(test_client)
        email = _seed_received(db, from_email="Connor@Example.com ", subject="test", message_id="<tid@x>")
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        assert resp.json()["sent"] is True

        db.refresh(email)
        assert email.replied_at is not None
        assert email.replied_sent_email_id is not None

        rows = db.query(SentEmail).filter(SentEmail.kind == EmailKind.custom_message).all()
        assert len(rows) == 1
        row = rows[0]
        assert row.status == EmailStatus.sent
        assert row.recipient_email == "connor@example.com"
        assert row.subject == "Re: test"
        assert row.body_html == "<p>Thanks for reaching out!</p>"
        # Replies go out without the unsubscribe footer — the history view
        # mirrors that.
        assert row.include_unsubscribe_link is False
        assert email.replied_sent_email_id == row.id

    def test_reply_subject_fallback_without_original(self, test_client: TestClient, admin_user, db: Session):
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db, subject=None)
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        row = db.query(SentEmail).filter(SentEmail.kind == "custom_message").one()
        # Replies stay in "Re:" form — the custom-send default would read as a cold email.
        assert row.subject == "Re: (no subject)"

    def test_reply_custom_subject(self, test_client: TestClient, admin_user, db: Session):
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db, subject="test")
        resp = self._reply(test_client, email.id, subject="  Different  ")
        assert resp.status_code == 200
        row = db.query(SentEmail).filter(SentEmail.kind == "custom_message").one()
        assert row.subject == "Different"

    def test_reply_does_not_double_prefix_threaded_subject(self, test_client: TestClient, admin_user, db: Session):
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db, subject="RE: Gift question")
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        row = db.query(SentEmail).filter(SentEmail.kind == "custom_message").one()
        assert row.subject == "RE: Gift question"

    def test_reply_generated_subject_capped_at_log_limit(self, test_client: TestClient, admin_user, db: Session):
        """SentEmail.subject is String(200); the generated "Re: <subject>" is
        built from a subject of up to 998 chars, so it's capped — a log-insert
        failure after a successful send would misreport the reply."""
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db, subject="s" * 998)
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        assert resp.json()["sent"] is True
        row = db.query(SentEmail).filter(SentEmail.kind == "custom_message").one()
        assert len(row.subject) == 200
        assert row.subject.startswith("Re: ")
        db.refresh(email)
        assert email.replied_sent_email_id == row.id

    def test_reply_rejects_sender_over_log_limit(self, test_client: TestClient, admin_user, db: Session):
        """SentEmail.recipient_email is String(120) but mirrored sender
        addresses go up to 320 — refuse up front rather than send and fail the
        log write (which would let a retry send twice)."""
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db, from_email="x" * 115 + "@example.com")  # 127 chars total
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 400
        assert db.query(SentEmail).filter(SentEmail.kind == "custom_message").count() == 0
        db.refresh(email)
        assert email.replied_at is None

    def test_reply_sends_threading_headers(self, test_client: TestClient, admin_user, db: Session):
        from unittest.mock import patch

        from fastapi_mail import MessageSchema

        _admin_login(test_client)
        email = _seed_received(db, message_id="<tid@x>")
        with patch("app.mail.mail_manager.send_message") as mock_send:
            resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        schema = mock_send.call_args[0][0]
        assert isinstance(schema, MessageSchema)
        assert schema.headers == {"In-Reply-To": "<tid@x>", "References": "<tid@x>"}

    def test_reply_without_message_id_omits_threading_headers(self, test_client: TestClient, admin_user, db: Session):
        from unittest.mock import patch

        _admin_login(test_client)
        # Ingestion's fallback key for messages without a Message-ID.
        email = _seed_received(db, message_id="uid-77")
        with patch("app.mail.mail_manager.send_message") as mock_send:
            resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        assert mock_send.call_args[0][0].headers is None

    def test_reply_exempt_from_unsubscribe_gate(self, test_client: TestClient, admin_user, db: Session):
        """The sender wrote to us — the blocklist (meant for app-user mail)
        must not suppress the reply."""
        from app.models import EmailPreference, SentEmail

        _admin_login(test_client)
        db.add(EmailPreference(email="sender@example.com", unsubscribed_at=datetime.now(timezone.utc)))
        db.commit()
        email = _seed_received(db)
        resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        assert resp.json() == {"sent": True, "reason": None, "unsubscribed_emails": [], "invalid_emails": []}
        assert db.query(SentEmail).filter(SentEmail.kind == "custom_message").count() == 1

    def test_reply_smtp_failure_changes_nothing(self, test_client: TestClient, admin_user, db: Session):
        from unittest.mock import patch

        from app.models import EmailKind, EmailStatus, SentEmail

        _admin_login(test_client)
        email = _seed_received(db)
        with patch("app.mail.mail_manager.send_message", side_effect=Exception("boom")):
            resp = self._reply(test_client, email.id)
        assert resp.status_code == 200
        assert resp.json()["sent"] is False
        assert resp.json()["reason"] == "smtp_error"
        db.refresh(email)
        assert email.replied_at is None
        assert email.replied_sent_email_id is None
        # The attempt is still logged (failed) — but the email stays unread-replyable.
        rows = db.query(SentEmail).filter(SentEmail.kind == EmailKind.custom_message).all()
        assert len(rows) == 1
        assert rows[0].status == EmailStatus.failed

    def test_reply_rejects_blank_message(self, test_client: TestClient, admin_user, db: Session):
        """Whitespace-only would render as an empty HTML paragraph — rejected
        like the freeform send's blank message."""
        from app.models import SentEmail

        _admin_login(test_client)
        email = _seed_received(db)
        resp = self._reply(test_client, email.id, message="   \n ")
        assert resp.status_code == 422
        assert db.query(SentEmail).filter(SentEmail.kind == "custom_message").count() == 0

    def test_reply_404(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(f"{BASE}/999999/reply", json={"message": "hi"})
        assert resp.status_code == 404
