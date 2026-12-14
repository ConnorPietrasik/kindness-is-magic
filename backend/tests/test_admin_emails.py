"""Tests for the admin sent-email log: GET /api/admin/emails."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import MAX_PAGE_SIZE
from app.email_examples import EMAIL_TEMPLATES
from app.models import EmailKind
from tests.conftest import login_as


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _make_user(db: Session, email: str, role: str, display_name: str | None = None, deleted: bool = False):
    """Create a user (optionally soft-deleted) and return it."""
    from app.models import User, UserRole
    from app.auth import get_password_hash

    user = User(
        email=email,
        hashed_password=get_password_hash("Passw0rd!123"),
        role=UserRole[role],
        display_name=display_name,
    )
    if deleted:
        user.deleted_at = datetime.now(timezone.utc)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _seed(
    db: Session,
    user,
    recipient: str,
    kind: str,
    status: str = "sent",
    reason: str | None = None,
    sent_at: datetime | None = None,
    subject: str | None = None,
    body_html: str | None = None,
    cc_emails: list[str] | None = None,
    bcc_emails: list[str] | None = None,
    include_unsubscribe_link: bool = True,
):
    """Insert a SentEmail row (user=None → NULL actor) and return it."""
    from app.models import EmailKind, EmailStatus, SentEmail

    row = SentEmail(
        user_id=user.id if user else None,
        recipient_email=recipient,
        kind=EmailKind[kind],
        status=EmailStatus[status],
        failure_reason=reason,
        subject=subject,
        body_html=body_html,
        cc_emails=cc_emails,
        bcc_emails=bcc_emails,
        include_unsubscribe_link=include_unsubscribe_link,
    )
    if sent_at is not None:
        row.sent_at = sent_at
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


class TestAdminEmailsAuth:
    """GET /api/admin/emails — access control."""

    def test_401_unauthenticated(self, test_client: TestClient, admin_user):
        resp = test_client.get("/api/admin/emails")
        assert resp.status_code == 401

    def test_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.get("/api/admin/emails")
        assert resp.status_code == 403


class TestAdminEmailsList:
    """GET /api/admin/emails — list behaviour."""

    def test_empty_list(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails")
        assert resp.status_code == 200
        body = resp.json()
        assert body == {"emails": [], "total": 0, "page": 1, "page_size": 50, "total_pages": 0}

    def test_rows_and_default_sort_newest_first(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        now = datetime.now(timezone.utc)
        _seed(db, actor, "old@example.com", "family_invite", sent_at=now - timedelta(hours=2))
        _seed(db, actor, "new@example.com", "claim_confirmation", sent_at=now, reason=None)
        _seed(db, actor, "mid@example.com", "password_reset", status="failed", reason="smtp_error", sent_at=now - timedelta(hours=1))

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails")
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 3
        assert [e["recipient_email"] for e in body["emails"]] == ["new@example.com", "mid@example.com", "old@example.com"]
        # Item fields
        assert set(body["emails"][0].keys()) == {
            "id",
            "recipient_email",
            "subject",
            "kind",
            "status",
            "failure_reason",
            "sent_at",
            "sender_name",
        }
        assert body["emails"][1]["status"] == "failed"
        assert body["emails"][1]["failure_reason"] == "smtp_error"
        assert body["emails"][1]["kind"] == "password_reset"

    def test_pagination(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        for i in range(5):
            _seed(db, actor, f"page{i}@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"page": 2, "page_size": 2})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 5
        assert body["page"] == 2
        assert body["page_size"] == 2
        assert body["total_pages"] == 3
        assert len(body["emails"]) == 2

    def test_page_size_capped_at_max(self, test_client: TestClient, admin_user):
        """The largest tier the UI offers is served; anything past it is rejected."""
        _admin_login(test_client)
        assert test_client.get("/api/admin/emails", params={"page_size": MAX_PAGE_SIZE}).status_code == 200
        assert test_client.get("/api/admin/emails", params={"page_size": MAX_PAGE_SIZE + 1}).status_code == 422

    def test_search_recipient_ilike(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "alice@family.org", "family_invite")
        _seed(db, actor, "bob@family.org", "family_invite")
        _seed(db, actor, "carol@other.org", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"search": "FAMILY"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2
        assert {e["recipient_email"] for e in body["emails"]} == {"alice@family.org", "bob@family.org"}

    def test_search_no_match(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "alice@family.org", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"search": "zzz"})
        assert resp.status_code == 200
        assert resp.json() == {"emails": [], "total": 0, "page": 1, "page_size": 50, "total_pages": 0}

    def test_kind_filter(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@example.com", "family_invite")
        _seed(db, actor, "b@example.com", "claim_confirmation")
        _seed(db, actor, "c@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"kind": "claim_confirmation"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["emails"][0]["recipient_email"] == "b@example.com"

    def test_status_filter(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@example.com", "family_invite", status="sent")
        _seed(db, actor, "b@example.com", "family_invite", status="failed", reason="smtp_error")
        _seed(db, actor, "c@example.com", "family_invite", status="reset")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"status": "reset"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["emails"][0]["recipient_email"] == "c@example.com"

    def test_invalid_kind_422(self, test_client: TestClient, admin_user):
        """An invalid kind value is rejected with 422, not a 500 from the DB."""
        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"kind": "bogus"})
        assert resp.status_code == 422

    def test_invalid_status_422(self, test_client: TestClient, admin_user):
        """An invalid status value is rejected with 422, not a 500 from the DB."""
        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"status": "bogus"})
        assert resp.status_code == 422

    def test_filters_combine(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@x.org", "family_invite", status="sent")
        _seed(db, actor, "b@x.org", "family_invite", status="failed")
        _seed(db, actor, "c@y.org", "family_invite", status="sent")
        _seed(db, actor, "d@x.org", "claim_confirmation", status="sent")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"kind": "family_invite", "status": "sent", "search": "x.org"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["emails"][0]["recipient_email"] == "a@x.org"

    def test_sort_recipient_asc(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        for name in ("charlie", "alice", "bob"):
            _seed(db, actor, f"{name}@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"sort": "recipient_email"})
        assert resp.status_code == 200
        assert [e["recipient_email"] for e in resp.json()["emails"]] == [
            "alice@example.com",
            "bob@example.com",
            "charlie@example.com",
        ]

    def test_sort_kind_desc(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@example.com", "admin_failure_notice")
        _seed(db, actor, "b@example.com", "referrer_invite")
        _seed(db, actor, "c@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"sort": "-kind"})
        assert resp.status_code == 200
        # Postgres sorts enum columns by type-definition order (descending here)
        assert [e["kind"] for e in resp.json()["emails"]] == ["admin_failure_notice", "referrer_invite", "family_invite"]

    def test_sort_invalid_field_uses_default(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        now = datetime.now(timezone.utc)
        _seed(db, actor, "b@example.com", "family_invite", sent_at=now)
        _seed(db, actor, "a@example.com", "family_invite", sent_at=now - timedelta(hours=1))

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"sort": "bogus"})
        assert resp.status_code == 200
        # Default: sent_at desc
        assert [e["recipient_email"] for e in resp.json()["emails"]] == ["b@example.com", "a@example.com"]

    def test_columns_filters_response_fields(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"columns": "id,sender_name"})
        assert resp.status_code == 200
        item = resp.json()["emails"][0]
        # Requested column + always-include id + required fields; failure_reason trimmed
        assert set(item.keys()) == {"id", "recipient_email", "kind", "status", "sent_at", "sender_name"}
        assert "failure_reason" not in item

    def test_columns_unknown_field_422(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_ref@test.com", "referrer", "Actor Ref")
        _seed(db, actor, "a@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"columns": "nope"})
        assert resp.status_code == 422
        assert "nope" in resp.json()["detail"]

    def test_sender_name_variants(self, test_client: TestClient, admin_user, db: Session):
        """sender_name: active actor → display name; NULL actor or
        soft-deleted actor → None."""
        active = _make_user(db, "active@example.com", "referrer", "Active Referrer")
        deleted = _make_user(db, "deleted@example.com", "referrer", "Deleted Referrer", deleted=True)

        _seed(db, active, "to-active@example.com", "family_invite")
        _seed(db, None, "to-anon@example.com", "password_reset")
        _seed(db, deleted, "to-deleted@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails")
        assert resp.status_code == 200
        by_recipient = {e["recipient_email"]: e for e in resp.json()["emails"]}
        assert by_recipient["to-active@example.com"]["sender_name"] == "Active Referrer"
        assert by_recipient["to-anon@example.com"]["sender_name"] is None
        assert by_recipient["to-deleted@example.com"]["sender_name"] is None

    def test_sender_name_skipped_when_column_not_requested(self, test_client: TestClient, admin_user, db: Session):
        """When sender_name isn't in the columns selection, the users lookup
        is skipped and sender_name is omitted from the items."""
        active = _make_user(db, "active2@example.com", "referrer", "Active Referrer")
        _seed(db, active, "x@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails", params={"columns": "id,recipient_email"})
        assert resp.status_code == 200
        item = resp.json()["emails"][0]
        assert "sender_name" not in item
        assert item["recipient_email"] == "x@example.com"


class TestEmailSender:
    """GET /api/admin/emails/sender — the configured From line."""

    def test_401_unauthenticated(self, test_client: TestClient, admin_user):
        resp = test_client.get("/api/admin/emails/sender")
        assert resp.status_code == 401

    def test_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.get("/api/admin/emails/sender")
        assert resp.status_code == 403

    def test_returns_configured_sender(self, test_client: TestClient, admin_user):
        """The previews read the From line from the server (env-driven),
        not a hardcoded address."""
        from app.mail import MAIL_FROM, MAIL_FROM_NAME

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/sender")
        assert resp.status_code == 200
        assert resp.json() == {"from_name": MAIL_FROM_NAME, "from_email": MAIL_FROM}


class TestSentEmailDetail:
    """GET /api/admin/emails/{email_id} — single-row drill-in."""

    def test_401_unauthenticated(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_det@test.com", "referrer", "Actor Det")
        row = _seed(db, actor, "a@example.com", "family_invite")
        resp = test_client.get(f"/api/admin/emails/{row.id}")
        assert resp.status_code == 401

    def test_403_non_admin(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        actor = _make_user(db, "actor_det2@test.com", "referrer", "Actor Det2")
        row = _seed(db, actor, "a@example.com", "family_invite")
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.get(f"/api/admin/emails/{row.id}")
        assert resp.status_code == 403

    def test_404_unknown_id(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/999999")
        assert resp.status_code == 404

    def test_detail_includes_body_and_envelope(self, test_client: TestClient, admin_user, db: Session):
        actor = _make_user(db, "actor_det3@test.com", "referrer", "Actor Det3")
        row = _seed(
            db,
            actor,
            "to@example.com",
            "custom_message",
            subject="Hey",
            body_html="<p>Body</p>",
            cc_emails=["cc@example.com"],
            bcc_emails=["bcc@example.com"],
        )

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/emails/{row.id}")
        assert resp.status_code == 200
        body = resp.json()
        # Summary fields + the saved envelope and body
        assert body["id"] == row.id
        assert body["recipient_email"] == "to@example.com"
        assert body["subject"] == "Hey"
        assert body["kind"] == "custom_message"
        assert body["status"] == "sent"
        assert body["sender_name"] == "Actor Det3"
        assert body["body_html"] == "<p>Body</p>"
        assert body["cc_emails"] == ["cc@example.com"]
        assert body["bcc_emails"] == ["bcc@example.com"]
        assert body["include_unsubscribe_link"] is True
        # Freeform text has no template to point at
        assert body["template_keys"] == []

    def test_detail_names_the_templates_a_templated_kind_maps_to(self, test_client: TestClient, admin_user, db: Session):
        """A row with no saved body still points at the gallery entry it was
        built from — every template of that kind, in gallery order."""
        actor = _make_user(db, "actor_det3c@test.com", "referrer", "Actor Det3c")
        single = _seed(db, actor, "one@example.com", "family_invite")
        ambiguous = _seed(db, actor, "two@example.com", "referrer_invite")

        _admin_login(test_client)

        single_body = test_client.get(f"/api/admin/emails/{single.id}").json()
        assert single_body["body_html"] is None
        assert single_body["template_keys"] == [t.key for t in EMAIL_TEMPLATES if t.kind == EmailKind.family_invite]

        # Several templates share a kind (default / personal message / locked
        # re-send) — the row names all of them rather than guessing one.
        ambiguous_body = test_client.get(f"/api/admin/emails/{ambiguous.id}").json()
        assert len(ambiguous_body["template_keys"]) > 1
        assert ambiguous_body["template_keys"] == [t.key for t in EMAIL_TEMPLATES if t.kind == EmailKind.referrer_invite]

    def test_detail_reports_footerless_send(self, test_client: TestClient, admin_user, db: Session):
        """include_unsubscribe_link=False rows (replies, internal notices)
        report false — the history preview omits the footer accordingly."""
        actor = _make_user(db, "actor_det3b@test.com", "referrer", "Actor Det3b")
        row = _seed(db, actor, "to@example.com", "custom_message", subject="Re: Hey", include_unsubscribe_link=False)

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/emails/{row.id}")
        assert resp.status_code == 200
        assert resp.json()["include_unsubscribe_link"] is False

    def test_legacy_row_reports_null_body(self, test_client: TestClient, admin_user, db: Session):
        """Rows logged before recording began: subject/body null, envelope
        empty — but the kind still resolves, so the UI can link the example."""
        actor = _make_user(db, "actor_det4@test.com", "referrer", "Actor Det4")
        row = _seed(db, actor, "old@example.com", "family_invite")

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/emails/{row.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["subject"] is None
        assert body["body_html"] is None
        assert body["cc_emails"] == []
        assert body["bcc_emails"] == []
        assert body["template_keys"] == [t.key for t in EMAIL_TEMPLATES if t.kind == EmailKind.family_invite]


def _seed_pref(db: Session, email: str, unsubscribed_at: datetime | None = None):
    """Insert an EmailPreference row and return it."""
    from app.models import EmailPreference

    row = EmailPreference(email=email.lower(), unsubscribed_at=unsubscribed_at or datetime.now(timezone.utc))
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


class TestEmailUnsubscribesAuth:
    """Unsubscribe-blocklist endpoints — access control."""

    def test_list_401_unauthenticated(self, test_client: TestClient, admin_user):
        resp = test_client.get("/api/admin/emails/unsubscribes")
        assert resp.status_code == 401

    def test_list_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.get("/api/admin/emails/unsubscribes")
        assert resp.status_code == 403

    def test_resubscribe_401_unauthenticated(self, test_client: TestClient, admin_user):
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "a@example.com"})
        assert resp.status_code == 401

    def test_resubscribe_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "a@example.com"})
        assert resp.status_code == 403


class TestEmailUnsubscribesList:
    """GET /api/admin/emails/unsubscribes — list behaviour."""

    def test_empty_list(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes")
        assert resp.status_code == 200
        body = resp.json()
        assert body == {"preferences": [], "total": 0, "page": 1, "page_size": 50, "total_pages": 0}

    def test_rows_and_default_sort_newest_first(self, test_client: TestClient, admin_user, db: Session):
        now = datetime.now(timezone.utc)
        _seed_pref(db, "old@example.com", now - timedelta(hours=2))
        _seed_pref(db, "new@example.com", now)
        _seed_pref(db, "mid@example.com", now - timedelta(hours=1))

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes")
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 3
        assert [p["email"] for p in body["preferences"]] == ["new@example.com", "mid@example.com", "old@example.com"]
        assert set(body["preferences"][0].keys()) == {"email", "unsubscribed_at"}

    def test_pagination(self, test_client: TestClient, admin_user, db: Session):
        for i in range(5):
            _seed_pref(db, f"page{i}@example.com")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"page": 2, "page_size": 2})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 5
        assert body["page"] == 2
        assert body["page_size"] == 2
        assert body["total_pages"] == 3
        assert len(body["preferences"]) == 2

    def test_page_size_capped_at_max(self, test_client: TestClient, admin_user):
        """The largest tier the UI offers is served; anything past it is rejected."""
        _admin_login(test_client)
        assert test_client.get("/api/admin/emails/unsubscribes", params={"page_size": MAX_PAGE_SIZE}).status_code == 200
        assert test_client.get("/api/admin/emails/unsubscribes", params={"page_size": MAX_PAGE_SIZE + 1}).status_code == 422

    def test_search_ilike(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "alice@family.org")
        _seed_pref(db, "bob@family.org")
        _seed_pref(db, "carol@other.org")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"search": "FAMILY"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2
        assert {p["email"] for p in body["preferences"]} == {"alice@family.org", "bob@family.org"}

    def test_sort_email_asc(self, test_client: TestClient, admin_user, db: Session):
        for name in ("charlie", "alice", "bob"):
            _seed_pref(db, f"{name}@example.com")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"sort": "email"})
        assert resp.status_code == 200
        assert [p["email"] for p in resp.json()["preferences"]] == [
            "alice@example.com",
            "bob@example.com",
            "charlie@example.com",
        ]

    def test_sort_unsubscribed_at_desc(self, test_client: TestClient, admin_user, db: Session):
        now = datetime.now(timezone.utc)
        _seed_pref(db, "new@example.com", now)
        _seed_pref(db, "old@example.com", now - timedelta(hours=1))

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"sort": "-unsubscribed_at"})
        assert resp.status_code == 200
        assert [p["email"] for p in resp.json()["preferences"]] == ["new@example.com", "old@example.com"]

    def test_sort_invalid_field_uses_default(self, test_client: TestClient, admin_user, db: Session):
        now = datetime.now(timezone.utc)
        _seed_pref(db, "b@example.com", now)
        _seed_pref(db, "a@example.com", now - timedelta(hours=1))

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"sort": "bogus"})
        assert resp.status_code == 200
        # Default: unsubscribed_at desc
        assert [p["email"] for p in resp.json()["preferences"]] == ["b@example.com", "a@example.com"]

    def test_columns_filters_response_fields(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "a@example.com")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"columns": "unsubscribed_at"})
        assert resp.status_code == 200
        item = resp.json()["preferences"][0]
        # Requested column + always-include email
        assert set(item.keys()) == {"email", "unsubscribed_at"}

    def test_columns_unknown_field_422(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "a@example.com")

        _admin_login(test_client)
        resp = test_client.get("/api/admin/emails/unsubscribes", params={"columns": "nope"})
        assert resp.status_code == 422
        assert "nope" in resp.json()["detail"]


class TestEmailUnsubscribesResubscribe:
    """POST /api/admin/emails/unsubscribes/resubscribe."""

    def test_removes_record(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "gone@example.com")

        _admin_login(test_client)
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "gone@example.com"})
        assert resp.status_code == 204

        from app.models import EmailPreference

        assert db.query(EmailPreference).filter(EmailPreference.email == "gone@example.com").first() is None

    def test_case_insensitive_and_trims(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "MIXED@Example.COM")

        _admin_login(test_client)
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "mixed@example.com"})
        assert resp.status_code == 204

    def test_404_when_no_record(self, test_client: TestClient, admin_user, db: Session):
        _seed_pref(db, "someone-else@example.com")

        _admin_login(test_client)
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "nobody@example.com"})
        assert resp.status_code == 404
        # The other record is untouched
        from app.models import EmailPreference

        pref = db.query(EmailPreference).filter(EmailPreference.email == "someone-else@example.com").first()
        assert pref is not None and pref.unsubscribed_at is not None

    def test_422_invalid_email(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/emails/unsubscribes/resubscribe", json={"email": "not-an-email"})
        assert resp.status_code == 422
