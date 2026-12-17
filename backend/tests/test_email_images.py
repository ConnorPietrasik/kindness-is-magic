"""Tests for the email-image library and the message markers that use it.

Covers the admin CRUD (upload/list/relabel/delete), the public serving route
(the half of the feature a mail client sees), the renderer's marker handling,
and the write-boundary validation on the freeform send and campaign
create/update.

Tests run with SUPPRESS_SEND=1 — a "sent" outcome means the SMTP layer was
skipped, not that a message went out. The rate limiter is a no-op in tests
(DEBUG skip) and is intentionally not asserted.
"""

import base64
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import EMAIL_IMAGE_MAX_BYTES
from app.email_images import extract_image_tokens, image_public_url, placeholder_bytes, sniff_content_type
from app.mail import render_custom_message_html
from app.models import EmailImage
from tests.conftest import login_as

ADMIN_BASE = "/api/admin/email-images"

# A 1x1 red PNG — the smallest real picture there is.
PNG_BYTES = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==")
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"0" * 32
GIF_BYTES = b"GIF89a" + b"0" * 32
WEBP_BYTES = b"RIFF" + (36).to_bytes(4, "little") + b"WEBP" + b"0" * 16


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _upload(client: TestClient, label: str = "Dropoff location", data: bytes = PNG_BYTES, **extra) -> dict:
    payload = {
        "label": label,
        "data_base64": base64.b64encode(data).decode(),
        **extra,
    }
    return client.post(ADMIN_BASE, json=payload)


def _make_image(db: Session, url_token: str = "tok_abc12345", **kwargs) -> EmailImage:
    image = EmailImage(
        url_token=url_token,
        label=kwargs.pop("label", "Dropoff location"),
        content_type=kwargs.pop("content_type", "image/png"),
        size_bytes=kwargs.pop("size_bytes", len(PNG_BYTES)),
        data=kwargs.pop("data", PNG_BYTES),
        **kwargs,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    return image


class TestSniffContentType:
    """Format detection reads the bytes, never the client's declaration."""

    def test_known_formats(self):
        assert sniff_content_type(PNG_BYTES) == "image/png"
        assert sniff_content_type(JPEG_BYTES) == "image/jpeg"
        assert sniff_content_type(GIF_BYTES) == "image/gif"
        assert sniff_content_type(WEBP_BYTES) == "image/webp"

    def test_unknown_and_empty(self):
        assert sniff_content_type(b"<html>") is None
        assert sniff_content_type(b"RIFF0000AVI ") is None
        assert sniff_content_type(b"") is None


class TestImageAuth:
    """Every library endpoint is admin-only."""

    def test_list_requires_admin(self, test_client: TestClient):
        assert test_client.get(ADMIN_BASE).status_code == 401

    def test_upload_requires_admin(self, test_client: TestClient):
        resp = test_client.post(ADMIN_BASE, json={"label": "x", "data_base64": "AAAA"})
        assert resp.status_code == 401

    def test_non_admin_rejected(self, test_client: TestClient, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        assert test_client.get(ADMIN_BASE).status_code == 403
        assert _upload(test_client).status_code == 403


class TestUpload:
    """POST /api/admin/email-images."""

    def test_upload_stores_sniffed_type_and_token(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        resp = _upload(test_client, label="  Warehouse front  ")
        assert resp.status_code == 201
        body = resp.json()
        assert body["label"] == "Warehouse front"
        assert body["content_type"] == "image/png"
        assert body["size_bytes"] == len(PNG_BYTES)
        assert body["created_by_name"] is not None
        assert body["url_token"]
        # The bytes are never part of an API response.
        assert "data" not in body
        assert body["url_token"] != str(body["id"])

        row = db.query(EmailImage).one()
        assert row.data == PNG_BYTES
        assert row.created_by == admin_user.id

    def test_tokens_are_unique_and_url_safe(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        tokens = set()
        for _ in range(5):
            body = _upload(test_client).json()
            tokens.add(body["url_token"])
        assert len(tokens) == 5
        # URL-safe: the token rides in a path segment and an <img src>.
        assert all(ch.isalnum() or ch in "-_" for token in tokens for ch in token)

    def test_every_supported_format_accepted(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        for data, expected in ((PNG_BYTES, "image/png"), (JPEG_BYTES, "image/jpeg"), (GIF_BYTES, "image/gif"), (WEBP_BYTES, "image/webp")):
            assert _upload(test_client, label=expected, data=data).json()["content_type"] == expected

    def test_declared_type_is_ignored(self, test_client: TestClient, admin_user, db: Session):
        """A JPEG uploaded under a .png filename is stored as a JPEG."""
        _admin_login(test_client)
        body = _upload(test_client, data=JPEG_BYTES).json()
        assert body["content_type"] == "image/jpeg"

    def test_non_image_rejected(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        resp = _upload(test_client, data=b"<?xml version='1.0'?><html></html>")
        assert resp.status_code == 422
        assert "PNG" in resp.json()["detail"]
        assert db.query(EmailImage).count() == 0

    def test_oversize_rejected(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        # A PNG header plus padding past the cap — the size check runs before
        # the format check would matter, and the file must not be stored.
        resp = _upload(test_client, data=PNG_BYTES + b"\x00" * EMAIL_IMAGE_MAX_BYTES)
        assert resp.status_code == 413
        assert db.query(EmailImage).count() == 0

    def test_bad_base64_and_empty_rejected(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.post(ADMIN_BASE, json={"label": "x", "data_base64": "not base64!!"}).status_code == 422
        assert test_client.post(ADMIN_BASE, json={"label": "x", "data_base64": ""}).status_code == 422

    def test_label_required(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        for label in ("   ", "", "\n\t "):
            resp = test_client.post(ADMIN_BASE, json={"label": label, "data_base64": base64.b64encode(PNG_BYTES).decode()})
            assert resp.status_code == 422, label

    def test_html_label_rejected(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(ADMIN_BASE, json={"label": "<script>x</script>", "data_base64": base64.b64encode(PNG_BYTES).decode()})
        assert resp.status_code == 422


class TestListUpdateDelete:
    """GET/DELETE on the library, and PATCH (relabel)."""

    def test_list_newest_first_and_deleted_excluded(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        first = _make_image(db, "tok_first111")
        second = _make_image(db, "tok_second222")
        first.created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
        second.created_at = datetime(2026, 6, 1, tzinfo=timezone.utc)
        db.commit()

        body = test_client.get(ADMIN_BASE).json()
        assert [item["url_token"] for item in body["images"]] == ["tok_second222", "tok_first111"]
        # No picture bytes travel in a list response.
        assert all("data" not in item for item in body["images"])

        deleted = test_client.delete(f"{ADMIN_BASE}/{first.id}")
        assert deleted.status_code == 204
        assert [item["url_token"] for item in test_client.get(ADMIN_BASE).json()["images"]] == ["tok_second222"]

    def test_relabel(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        image = _make_image(db, "tok_rename1", created_by=admin_user.id)
        resp = test_client.patch(f"{ADMIN_BASE}/{image.id}", json={"label": "Gift dropoff — the blue house"})
        assert resp.status_code == 200
        assert resp.json()["label"] == "Gift dropoff — the blue house"
        # The URL and the bytes never change.
        assert resp.json()["url_token"] == "tok_rename1"
        # The response keeps the uploader name, like the list.
        assert resp.json()["created_by_name"] == admin_user.display_name

    def test_relabel_omitted_label_is_a_noop(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        image = _make_image(db, "tok_noop001")
        test_client.patch(f"{ADMIN_BASE}/{image.id}", json={"label": "Changed"})
        resp = test_client.patch(f"{ADMIN_BASE}/{image.id}", json={})
        assert resp.json()["label"] == "Changed"

    def test_relabel_missing_image_404(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.patch(f"{ADMIN_BASE}/999999", json={"label": "x"}).status_code == 404

    def test_relabel_and_delete_reject_deleted_images(self, test_client: TestClient, admin_user, db: Session):
        """A deleted picture is gone — relabeling or deleting it again 404s
        instead of mutating a row the library no longer offers."""
        _admin_login(test_client)
        image = _make_image(db, "tok_gone404")
        assert test_client.delete(f"{ADMIN_BASE}/{image.id}").status_code == 204
        assert test_client.patch(f"{ADMIN_BASE}/{image.id}", json={"label": "Ghost"}).status_code == 404
        assert test_client.delete(f"{ADMIN_BASE}/{image.id}").status_code == 404


class TestPublicServing:
    """GET /api/email-images/{token} — the half a mail client fetches."""

    def test_serves_bytes_without_auth(self, test_client: TestClient, db: Session):
        image = _make_image(db, "tok_public1", data=PNG_BYTES)
        resp = test_client.get(f"/api/email-images/{image.url_token}")
        assert resp.status_code == 200
        assert resp.content == PNG_BYTES
        assert resp.headers["content-type"] == "image/png"
        # no-cache: every open revalidates, so a picture deleted after the
        # email went out stops appearing as soon as a client refetches.
        assert resp.headers["cache-control"] == "no-cache"

    def test_unknown_token_serves_the_placeholder(self, test_client: TestClient):
        """A token that names nothing serves the friendly placeholder — a 200,
        so mail clients render it instead of giving up on a broken-image icon.
        A dead token's response can never change again (tokens are never
        reused), so the placeholder is safely cached forever."""
        resp = test_client.get("/api/email-images/does_not_exist")
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "image/jpeg"
        assert resp.content == placeholder_bytes()
        assert "immutable" in resp.headers["cache-control"]

    def test_deleted_image_stops_serving(self, test_client: TestClient, admin_user, db: Session):
        """Deleting a picture takes its URL's bytes down — the point of a hard
        delete is that an admin can remove bytes they shouldn't have uploaded.
        The URL keeps answering, but with the placeholder, never the picture."""
        _admin_login(test_client)
        image = _make_image(db, "tok_gone001")
        assert test_client.get(f"/api/email-images/{image.url_token}").content == PNG_BYTES
        test_client.delete(f"{ADMIN_BASE}/{image.id}")
        resp = test_client.get(f"/api/email-images/{image.url_token}")
        assert resp.status_code == 200
        assert resp.content == placeholder_bytes()
        assert resp.content != PNG_BYTES

    def test_public_url_is_absolute_and_on_the_api_path(self):
        url = image_public_url("tok_abc")
        assert url.endswith("/api/email-images/tok_abc")
        assert url.startswith("http")


class TestMarkerParsing:
    """extract_image_tokens — what a message references."""

    def test_only_whole_line_markers_count(self):
        message = "Drop gifts here:\n{{image:tok_abc123}}\nNot a marker: {{image:tok_short}}\n{{image:tok_def456}}"
        assert extract_image_tokens(message) == ["tok_abc123", "tok_def456"]

    def test_duplicates_collapse_and_order_is_preserved(self):
        message = "{{image:tok_bbb111}}\n\n{{image:tok_aaa222}}\n{{image:tok_bbb111}}"
        assert extract_image_tokens(message) == ["tok_bbb111", "tok_aaa222"]

    def test_crlf_and_surrounding_whitespace(self):
        assert extract_image_tokens("  {{image:tok_crl111}}  \r\n") == ["tok_crl111"]

    def test_no_markers(self):
        assert extract_image_tokens("Just a message.\n\nWith paragraphs.") == []


class TestRendererMarkers:
    """render_custom_message_html with image refs."""

    def _ref(self, token: str = "tok_render1"):
        from app.email_images import ImageRef

        return {token: ImageRef(url=f"https://example.com/api/email-images/{token}", alt="Dropoff location")}

    def test_marker_alone_renders_an_image(self):
        html = render_custom_message_html("{{image:tok_render1}}", self._ref())
        assert html.count("<img ") == 1
        assert 'src="https://example.com/api/email-images/tok_render1"' in html
        assert 'alt="Dropoff location"' in html

    def test_marker_with_text_stays_in_the_paragraph(self):
        html = render_custom_message_html("Meet me at:\n{{image:tok_render1}}\nThanks!", self._ref())
        assert "<p>Meet me at:<br/><img " in html
        assert "<br/>Thanks!</p>" in html

    def test_unresolved_token_is_dropped_not_shown(self):
        html = render_custom_message_html("before\n{{image:tok_missing}}\nafter", {})
        assert "{{image:" not in html
        assert "before<br/>after" in html

    def test_no_refs_keeps_markers_as_text(self):
        """Callers that pass no refs (the referrer invite's custom message,
        the template gallery) keep the pre-feature output — a marker is plain
        text to them."""
        html = render_custom_message_html("Hello\n{{image:tok_plain1}}")
        assert "<img " not in html
        assert "{{image:tok_plain1}}" in html

    def test_escaping_still_applies_around_the_marker(self):
        html = render_custom_message_html("<script>alert(1)</script>\n{{image:tok_render1}}", self._ref())
        assert "<script>" not in html
        assert "&lt;script&gt;" in html

    def test_alt_text_is_escaped(self):
        """A label can't break out of the alt attribute."""
        from app.email_images import ImageRef

        html = render_custom_message_html(
            "{{image:tok_xss111}}", {"tok_xss111": ImageRef(url="https://x/y", alt='"><img src=x onerror=1>')}
        )
        # The breakout attempt stays inert: the quote is escaped, so no second
        # tag is born and the attribute cannot be closed early.
        assert html.count("<img ") == 1
        assert "<img src=x" not in html
        assert 'alt="&quot;&gt;&lt;img src=x onerror=1&gt;"' in html

    def test_url_is_escaped(self):
        """A URL can't break out of the src attribute either."""
        from app.email_images import ImageRef

        html = render_custom_message_html("{{image:tok_url111}}", {"tok_url111": ImageRef(url='https://x/y" onload="x', alt="a")})
        assert html.count("<img ") == 1
        # The quote is escaped, so the attribute value can't be closed early.
        assert 'src="https://x/y&quot;' in html
        assert '" onload=' not in html


class TestWriteBoundaryValidation:
    """A marker must name a library picture — checked where the admin can fix it."""

    def _image(self, db: Session, token: str = "tok_known11") -> EmailImage:
        return _make_image(db, token)

    def test_custom_send_with_a_known_image(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        image = self._image(db)
        resp = test_client.post(
            "/api/admin/emails/send",
            json={
                "recipient_email": "donor@example.com",
                "subject": "Where to drop off",
                "message": f"Here it is:\n{{{{image:{image.url_token}}}}}",
            },
        )
        assert resp.status_code == 200
        assert resp.json()["sent"] is True
        from app.models import EmailKind, SentEmail

        row = db.query(SentEmail).filter(SentEmail.kind == EmailKind.custom_message).one()
        assert "<img " in row.body_html
        assert image.url_token in row.body_html

    def test_custom_send_with_an_unknown_image_is_rejected(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/emails/send",
            json={"recipient_email": "donor@example.com", "message": "Here:\n{{image:tok_ghost99}}"},
        )
        assert resp.status_code == 422
        assert "no longer in the library" in resp.json()["detail"]

    def test_custom_send_with_a_deleted_image_is_rejected(self, test_client: TestClient, admin_user, db: Session):
        """A deleted picture is gone from the library — the same way the
        composer's picker sees it — so the write boundary and the UI agree."""
        _admin_login(test_client)
        image = _make_image(db, "tok_gone099")
        assert test_client.delete(f"{ADMIN_BASE}/{image.id}").status_code == 204
        resp = test_client.post(
            "/api/admin/emails/send",
            json={"recipient_email": "donor@example.com", "message": f"Here:\n{{{{image:{image.url_token}}}}}"},
        )
        assert resp.status_code == 422

    def test_reply_with_an_unknown_image_is_rejected(self, test_client: TestClient, admin_user, db: Session):
        from app.models import ReceivedEmail

        _admin_login(test_client)
        email = ReceivedEmail(
            imap_uid=1,
            message_id="<reply-test-1@example.com>",
            from_email="donor@example.com",
            to_email="org@example.com",
            subject="Hi",
            text_body="Hello",
            received_at=datetime.now(timezone.utc),
        )
        db.add(email)
        db.commit()
        db.refresh(email)
        resp = test_client.post(f"/api/admin/emails/received/{email.id}/reply", json={"message": "Look:\n{{image:tok_ghost99}}"})
        assert resp.status_code == 422

    def test_campaign_create_with_an_unknown_image_is_rejected(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/email-campaigns",
            json={"roles": ["donor"], "subject": "Dropoff", "message": "Here:\n{{image:tok_ghost99}}"},
        )
        assert resp.status_code == 422

    def test_campaign_create_with_a_known_image(self, test_client: TestClient, admin_user, db: Session):
        from app.models import EmailCampaign

        _admin_login(test_client)
        image = self._image(db, "tok_campaign1")
        resp = test_client.post(
            "/api/admin/email-campaigns",
            json={
                "roles": ["donor"],
                "subject": "Dropoff",
                "message": f"Where to drop gifts:\n{{{{image:{image.url_token}}}}}",
                "save_as_draft": True,
            },
        )
        assert resp.status_code == 201
        campaign = db.query(EmailCampaign).one()
        # The marker is stored as text — the message stays plain text.
        assert f"{{{{image:{image.url_token}}}}}" in campaign.message

    def test_campaign_update_rejects_an_unknown_image(self, test_client: TestClient, admin_user, db: Session):
        _admin_login(test_client)
        campaign_id = test_client.post(
            "/api/admin/email-campaigns",
            json={"roles": ["donor"], "message": "Original", "save_as_draft": True},
        ).json()["id"]
        resp = test_client.patch(f"/api/admin/email-campaigns/{campaign_id}", json={"message": "New:\n{{image:tok_ghost99}}"})
        assert resp.status_code == 422
        # A patch that doesn't touch the message is never checked.
        assert test_client.patch(f"/api/admin/email-campaigns/{campaign_id}", json={"subject": "Other"}).status_code == 200

    def test_campaign_update_exempts_a_picture_already_in_the_message(self, test_client: TestClient, admin_user, db: Session):
        """An edit that introduces no new marker is never blocked by a picture
        the campaign already carried — not even a re-send of the unchanged
        message. The picture is gone by send time and the renderer drops it."""
        _admin_login(test_client)
        image = _make_image(db, "tok_gone777")
        marker = f"{{{{image:{image.url_token}}}}}"
        campaign_id = test_client.post(
            "/api/admin/email-campaigns",
            json={"roles": ["donor"], "subject": "Dropoff", "message": f"Where:\n{marker}", "save_as_draft": True},
        ).json()["id"]
        assert test_client.delete(f"{ADMIN_BASE}/{image.id}").status_code == 204
        assert test_client.patch(f"/api/admin/email-campaigns/{campaign_id}", json={"subject": "Updated"}).status_code == 200
        assert test_client.patch(f"/api/admin/email-campaigns/{campaign_id}", json={"message": f"Where:\n{marker}"}).status_code == 200
        # A marker the edit newly introduces is still checked — even when it
        # names a picture that was deleted a moment ago.
        other = _make_image(db, "tok_gone888")
        assert test_client.delete(f"{ADMIN_BASE}/{other.id}").status_code == 204
        resp = test_client.patch(
            f"/api/admin/email-campaigns/{campaign_id}", json={"message": f"Where:\n{marker}\n{{{{image:{other.url_token}}}}}"}
        )
        assert resp.status_code == 422
