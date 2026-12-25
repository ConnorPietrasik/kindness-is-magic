"""Tests for family thank-you photo uploads and their family-thanks listing.

Covers the family self-service CRUD (list / upload / delete, ownership
scoping, the per-family cap), the metadata stripping on the family upload
path (EXIF GPS, orientation, ICC profiles, comments, PNG text chunks,
animation preservation — and the admin library path staying byte-exact),
the donor-facing alt text for family photos (never the family name), and
the surfacing of a family's uploads on the family-thanks list — one row
per family, not per sponsored donor.

Tests run with SUPPRESS_SEND=1. The rate limiter is a no-op in tests (DEBUG
skip) and is intentionally not asserted.
"""

import base64
import io
import logging
from datetime import date, datetime, timezone

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from PIL.TiffImagePlugin import IFDRational
from PIL.PngImagePlugin import PngInfo
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.config import EMAIL_IMAGE_MAX_BYTES, MAX_FAMILY_THANK_YOU_PHOTOS
from app.email_images import image_refs_for_message
from app.models import (
    ClaimPaymentStatus,
    CommitmentType,
    EmailImage,
    Family,
    FamilyClaim,
    User,
    UserRole,
    Wish,
    WishType,
)
from tests.conftest import login_as, make_family

FAMILY_BASE = "/api/family/thank-you-photos"
NOW = datetime.now(timezone.utc)


@pytest.fixture(autouse=True)
def handed_off(db: Session, family_record):
    """Thank-you sharing unlocks once the family is handed off. Stamp the
    hand-off on the shared family record."""
    family_record.handed_off_at = datetime(2026, 1, 15, 12, 0, tzinfo=timezone.utc)
    db.commit()
    db.refresh(family_record)


# A 1x1 red PNG — the smallest real picture there is. Decodable, not just
# sniffable: the family upload path re-encodes what it stores.
PNG_BYTES = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")


# Seed helpers


def _family_login(client: TestClient) -> dict:
    return login_as(client, "family@test.com", "FamPass1234!")


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _upload(client: TestClient, data: bytes = PNG_BYTES, **extra) -> dict:
    payload = {"data_base64": base64.b64encode(data).decode(), "donor_consent": True, **extra}
    return client.post(FAMILY_BASE, json=payload)


def _photo(db: Session, family: Family, *, token: str = "tok_family_photo", public_consent: bool = False) -> EmailImage:
    image = EmailImage(
        url_token=token,
        label=f"Thank-you photo from {family.family_name}",
        content_type="image/png",
        size_bytes=len(PNG_BYTES),
        data=PNG_BYTES,
        family_id=family.id,
        donor_consent=True,
        public_consent=public_consent,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    return image


def _jpeg_with_gps_exif() -> bytes:
    """A real JPEG whose EXIF block carries a GPS coordinate and a make tag."""
    im = Image.new("RGB", (16, 16), (200, 30, 30))
    exif = im.getexif()
    exif[0x010F] = "TestMake"
    gps = exif.get_ifd(0x8825)
    gps[0x0001] = "N"
    gps[0x0002] = (IFDRational(37), IFDRational(46), IFDRational(0))
    gps[0x0003] = "W"
    gps[0x0004] = (IFDRational(122), IFDRational(25), IFDRational(0))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def _png_with_text_chunk() -> bytes:
    meta = PngInfo()
    meta.add_text("Comment", "secret-location-data")
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (10, 20, 30)).save(buf, format="PNG", pnginfo=meta)
    return buf.getvalue()


def _animated_gif() -> bytes:
    first = Image.new("RGBA", (8, 8), (255, 0, 0, 255))
    second = Image.new("RGBA", (8, 8), (0, 0, 255, 255))
    buf = io.BytesIO()
    first.save(buf, format="GIF", save_all=True, append_images=[second], duration=100, loop=0)
    return buf.getvalue()


def _jpeg_with_metadata() -> bytes:
    """A non-square JPEG with orientation 6 plus EXIF, ICC, XMP, and a comment."""
    im = Image.new("RGB", (16, 8), (200, 30, 30))
    exif = im.getexif()
    exif[0x010F] = "TestMake"
    exif[0x0112] = 6  # rotate 90° clockwise to display
    buf = io.BytesIO()
    im.save(
        buf,
        format="JPEG",
        exif=exif.tobytes(),
        comment=b"secret-jpeg-comment",
        icc_profile=b"FAKE-ICC-PROFILE-SECRET",
        xmp=b"<x:xmpmeta>secret-xmp</x:xmpmeta>",
    )
    return buf.getvalue()


def _png_with_icc_profile() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (10, 20, 30)).save(buf, format="PNG", icc_profile=b"FAKE-ICC-PROFILE-SECRET")
    return buf.getvalue()


def _webp_lossless() -> bytes:
    """A lossless WebP with varied pixels — lossy re-encoding would move them."""
    im = Image.new("RGB", (16, 16), (200, 30, 30))
    for x in range(16):
        for y in range(16):
            im.putpixel((x, y), (x * 16 % 256, y * 16 % 256, (x + y) * 8 % 256))
    buf = io.BytesIO()
    im.save(buf, format="WEBP", lossless=True)
    return buf.getvalue()


def _webp_with_exif() -> bytes:
    """A non-square lossy WebP with EXIF make and orientation 6."""
    im = Image.new("RGB", (16, 8), (200, 30, 30))
    exif = im.getexif()
    exif[0x010F] = "TestMake"
    exif[0x0112] = 6
    buf = io.BytesIO()
    im.save(buf, format="WEBP", exif=exif.tobytes(), quality=90)
    return buf.getvalue()


def _gif_with_comment() -> bytes:
    first = Image.new("RGBA", (8, 8), (255, 0, 0, 255))
    second = Image.new("RGBA", (8, 8), (0, 0, 255, 255))
    buf = io.BytesIO()
    first.save(buf, format="GIF", save_all=True, append_images=[second], duration=100, loop=0, comment=b"secret-gif-comment")
    return buf.getvalue()


def _donor(db: Session, email: str) -> User:
    user = User(email=email, hashed_password=get_password_hash("x"), role=UserRole.donor, display_name="Donor Person")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _fulfilled_claim(db: Session, donor: User, family: Family) -> FamilyClaim:
    claim = FamilyClaim(
        donor_user_id=donor.id,
        family_id=family.id,
        commitment_type=CommitmentType.gifts,
        payment_status=ClaimPaymentStatus.paid,
        fulfilled_at=NOW,
    )
    db.add(claim)
    db.commit()
    db.refresh(claim)
    return claim


class TestFamilyThankYouPhotoAuth:
    """Every endpoint is family-only — admins have their own surface."""

    def test_list_requires_family(self, test_client: TestClient, admin_user):
        assert test_client.get(FAMILY_BASE).status_code == 401
        _admin_login(test_client)
        assert test_client.get(FAMILY_BASE).status_code == 403

    def test_create_requires_family(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        payload = {"data_base64": base64.b64encode(PNG_BYTES).decode()}
        assert test_client.post(FAMILY_BASE, json=payload).status_code == 403

    def test_delete_requires_family(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.delete(f"{FAMILY_BASE}/1").status_code == 403


def _fresh_family_with_login(db: Session, client: TestClient, name: str, email: str, phone: str) -> Family:
    """A fresh family (with its family wish) plus a logged-in family user."""
    fam = make_family(db, family_name=name, family_wish="Blankets", contact_name="Contact", phone_number=phone)
    db.add(fam)
    db.commit()
    db.refresh(fam)
    db.add(
        User(
            email=email,
            hashed_password=get_password_hash("FamPass1234!"),
            role=UserRole.family,
            family_id=fam.id,
            display_name=name,
        )
    )
    db.commit()
    login_as(client, email, "FamPass1234!")
    return fam


class TestThankYouRequiresHandedOff:
    """Until the family is handed off, every thank-you endpoint is 403 — a
    fulfilled sponsorship or a received gift alone does not unlock sharing."""

    def test_family_not_handed_off_is_locked_out(self, test_client: TestClient, db: Session):
        fam = make_family(
            db,
            family_name="NotHandedOffFamily",
            family_wish="Blankets",
            contact_name="Contact",
            phone_number="555-000-0009",
        )
        db.add(fam)
        db.commit()
        db.refresh(fam)
        user = User(
            email="nothandedoff@test.com",
            hashed_password=get_password_hash("FamPass1234!"),
            role=UserRole.family,
            family_id=fam.id,
            display_name="Not Handed Off Family",
        )
        db.add(user)
        db.commit()
        login_as(test_client, "nothandedoff@test.com", "FamPass1234!")

        assert test_client.get(FAMILY_BASE).status_code == 403
        assert test_client.get("/api/family/me").json()["handed_off_at"] is None
        assert test_client.get("/api/family/thank-you-note").status_code == 403
        assert test_client.patch("/api/family/thank-you-note", json={"note": "Hi"}).status_code == 403
        assert _upload(test_client).status_code == 403
        assert test_client.delete(f"{FAMILY_BASE}/1").status_code == 403
        # Consent is judged after the hand-off gate: no hand-off + no consent is 403, not 422.
        assert test_client.post(FAMILY_BASE, json={"data_base64": base64.b64encode(PNG_BYTES).decode()}).status_code == 403

    def test_fulfilled_claim_alone_does_not_unlock(self, test_client: TestClient, db: Session):
        fam = _fresh_family_with_login(db, test_client, "ClaimOnlyFamily", "claimonly@test.com", "555-000-0010")
        _fulfilled_claim(db, _donor(db, "claimonly-donor@example.com"), fam)

        assert test_client.get(FAMILY_BASE).status_code == 403
        assert test_client.get("/api/family/me").json()["handed_off_at"] is None
        assert test_client.get("/api/family/thank-you-note").status_code == 403

    def test_received_gift_alone_does_not_unlock(self, test_client: TestClient, db: Session):
        fam = _fresh_family_with_login(db, test_client, "ReceivedFamily", "received@test.com", "555-000-0011")
        wish = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family).one()
        wish.received_at = date(2026, 1, 15)
        db.commit()

        assert test_client.get(FAMILY_BASE).status_code == 403
        assert test_client.get("/api/family/me").json()["handed_off_at"] is None

    def test_handed_off_unlocks_without_claim(self, test_client: TestClient, db: Session):
        fam = _fresh_family_with_login(db, test_client, "HandedOffFamily", "handedoff@test.com", "555-000-0012")
        fam.handed_off_at = datetime(2026, 1, 15, 12, 0, tzinfo=timezone.utc)
        db.commit()

        assert test_client.get(FAMILY_BASE).status_code == 200
        assert test_client.get("/api/family/me").json()["handed_off_at"] is not None


class TestFamilyThankYouPhotos:
    """The family's own upload list: labels, scoping, cap."""

    def test_upload_uses_generic_label_and_no_note_field(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        resp = _upload(test_client)
        assert resp.status_code == 201
        item = resp.json()
        # Never the family name: the label can surface in donor-facing alt text.
        assert item["label"] == "Thank-you photo"
        assert "note" not in item
        assert item["content_type"] == "image/png"
        assert item["url_token"]

        listed = test_client.get(FAMILY_BASE).json()["photos"]
        assert [p["id"] for p in listed] == [item["id"]]

    def test_delete_is_own_family_only(self, test_client: TestClient, db: Session, family_user, family_record):
        _family_login(test_client)
        mine = _upload(test_client).json()
        other_family = make_family(
            db,
            family_name="OtherFamily",
            family_wish="Blankets",
            contact_name="Contact",
            phone_number="555-000-0001",
        )
        db.add(other_family)
        db.commit()
        db.refresh(other_family)
        theirs = _photo(db, other_family, token="tok_other_family")

        assert test_client.delete(f"{FAMILY_BASE}/{theirs.id}").status_code == 404
        assert test_client.delete(f"{FAMILY_BASE}/{mine['id']}").status_code == 204
        assert test_client.delete(f"{FAMILY_BASE}/{mine['id']}").status_code == 404
        assert test_client.get(FAMILY_BASE).json()["photos"] == []

    def test_cap_refuses_the_seventh(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        for _ in range(MAX_FAMILY_THANK_YOU_PHOTOS):
            assert _upload(test_client, data=PNG_BYTES).status_code == 201
        resp = _upload(test_client)
        assert resp.status_code == 400
        assert str(MAX_FAMILY_THANK_YOU_PHOTOS) in resp.json()["detail"]

    def test_oversize_and_corrupt_are_refused(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        big = _upload(test_client, data=PNG_BYTES + b"\x00" * EMAIL_IMAGE_MAX_BYTES)
        assert big.status_code == 413
        # Sniffs as a JPEG but Pillow can't decode it.
        broken = _upload(test_client, data=b"\xff\xd8\xff\xe0" + b"0" * 32)
        assert broken.status_code == 422

    def test_post_strip_oversize_is_refused(self, test_client: TestClient, family_user, family_record, monkeypatch):
        # The cap applies to the re-encoded bytes stored, not just the upload:
        # shrink only the route's cap so the 1x1 PNG decodes but its stripped
        # form exceeds it.
        monkeypatch.setattr("app.family_routes.EMAIL_IMAGE_MAX_BYTES", 8)
        _family_login(test_client)
        assert _upload(test_client).status_code == 413

    def test_upload_without_donor_consent_is_refused(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        payload = {"data_base64": base64.b64encode(PNG_BYTES).decode()}
        assert test_client.post(FAMILY_BASE, json=payload).status_code == 422
        payload["donor_consent"] = False
        assert test_client.post(FAMILY_BASE, json=payload).status_code == 422
        assert test_client.get(FAMILY_BASE).json()["photos"] == []

    def test_public_consent_is_recorded_per_photo(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        private = _upload(test_client).json()
        public = _upload(test_client, public_consent=True).json()
        assert private["donor_consent"] is True and private["public_consent"] is False
        assert public["donor_consent"] is True and public["public_consent"] is True
        listed = {p["id"]: p for p in test_client.get(FAMILY_BASE).json()["photos"]}
        assert listed[private["id"]]["public_consent"] is False
        assert listed[public["id"]]["public_consent"] is True

    def test_public_consent_can_be_changed_after_upload(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        photo = _upload(test_client).json()
        resp = test_client.patch(f"{FAMILY_BASE}/{photo['id']}", json={"public_consent": True})
        assert resp.status_code == 200
        assert resp.json()["public_consent"] is True and resp.json()["donor_consent"] is True
        resp = test_client.patch(f"{FAMILY_BASE}/{photo['id']}", json={"public_consent": False})
        assert resp.json()["public_consent"] is False
        assert test_client.get(FAMILY_BASE).json()["photos"][0]["public_consent"] is False

    def test_public_consent_change_is_own_family_only(self, test_client: TestClient, db: Session, family_user, family_record, admin_user):
        _family_login(test_client)
        other_family = make_family(
            db, family_name="OtherConsentFamily", family_wish="Blankets", contact_name="Contact", phone_number="555-000-0003"
        )
        db.add(other_family)
        db.commit()
        db.refresh(other_family)
        theirs = _photo(db, other_family, token="tok_consent_other")
        assert test_client.patch(f"{FAMILY_BASE}/{theirs.id}", json={"public_consent": True}).status_code == 404
        assert test_client.patch(f"{FAMILY_BASE}/999999", json={"public_consent": True}).status_code == 404
        _admin_login(test_client)
        assert test_client.patch(f"{FAMILY_BASE}/{theirs.id}", json={"public_consent": True}).status_code == 403

    def test_cap_is_judged_before_image_validation(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        for _ in range(MAX_FAMILY_THANK_YOU_PHOTOS):
            assert _upload(test_client).status_code == 201
        # A corrupt upload at cap answers 400 (cap), not 422 (bad image).
        broken = _upload(test_client, data=b"\xff\xd8\xff\xe0" + b"0" * 32)
        assert broken.status_code == 400


class TestFamilyThankYouNote:
    """The family's one thank-you note: set, read, clear, sanitized."""

    NOTE_BASE = "/api/family/thank-you-note"

    def test_note_starts_empty_and_round_trips(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        assert test_client.get(self.NOTE_BASE).json() == {"note": None}
        resp = test_client.patch(self.NOTE_BASE, json={"note": "The kids loved the coats!"})
        assert resp.status_code == 200
        assert resp.json() == {"note": "The kids loved the coats!"}
        assert test_client.get(self.NOTE_BASE).json() == {"note": "The kids loved the coats!"}

    def test_omitted_note_is_a_no_op(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        test_client.patch(self.NOTE_BASE, json={"note": "Hello"})
        assert test_client.patch(self.NOTE_BASE, json={}).json() == {"note": "Hello"}
        assert test_client.get(self.NOTE_BASE).json() == {"note": "Hello"}

    def test_resending_the_current_note_is_a_no_op(self, test_client: TestClient, family_user, family_record, caplog):
        _family_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.family_routes"):
            test_client.patch(self.NOTE_BASE, json={"note": "Hello"})
            assert test_client.patch(self.NOTE_BASE, json={"note": "Hello"}).json() == {"note": "Hello"}
        assert len([r for r in caplog.records if "updated thank-you note" in r.getMessage()]) == 1

    def test_blank_note_clears(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        test_client.patch(self.NOTE_BASE, json={"note": "Hello"})
        assert test_client.patch(self.NOTE_BASE, json={"note": "   "}).json() == {"note": None}

    def test_note_rejects_html(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        assert test_client.patch(self.NOTE_BASE, json={"note": "<script>alert(1)</script>"}).status_code == 422

    def test_note_preserves_line_breaks(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        resp = test_client.patch(self.NOTE_BASE, json={"note": "Line one\r\nLine two"})
        assert resp.status_code == 200
        assert resp.json() == {"note": "Line one\nLine two"}
        assert test_client.get(self.NOTE_BASE).json() == {"note": "Line one\nLine two"}

    def test_note_rejects_over_1500_chars(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        assert test_client.patch(self.NOTE_BASE, json={"note": "x" * 1501}).status_code == 422
        assert test_client.patch(self.NOTE_BASE, json={"note": "x" * 1500}).status_code == 200

    def test_me_reports_handed_off(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        assert test_client.get("/api/family/me").json()["handed_off_at"] is not None

    def test_handed_off_at_is_opt_in(self, db: Session, family_record):
        from app.response_builders import build_family_detail

        assert build_family_detail(family_record, db)["handed_off_at"] is None
        assert build_family_detail(family_record, db, include_handed_off=True)["handed_off_at"] is not None

    def test_note_requires_family(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.get(self.NOTE_BASE).status_code == 403
        assert test_client.patch(self.NOTE_BASE, json={"note": "Hi"}).status_code == 403


class TestFamilyUploadMetadataStripping:
    """What gets stored and served must not carry location or camera metadata."""

    def _served(self, test_client: TestClient, token: str) -> tuple[bytes, str]:
        resp = test_client.get(f"/api/email-images/{token}")
        assert resp.status_code == 200
        return resp.content, resp.headers["content-type"]

    def test_jpeg_gps_exif_stripped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        data = _jpeg_with_gps_exif()
        assert b"Exif" in data  # the upload really carries metadata
        item = _upload(test_client, data=data)
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/jpeg"
        assert b"Exif" not in body
        assert b"TestMake" not in body

    def test_png_text_chunk_stripped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client, data=_png_with_text_chunk())
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/png"
        assert b"secret-location-data" not in body

    def test_jpeg_orientation_applied_and_other_metadata_stripped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        data = _jpeg_with_metadata()
        assert b"secret-jpeg-comment" in data and b"FAKE-ICC-PROFILE-SECRET" in data and b"secret-xmp" in data
        item = _upload(test_client, data=data)
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/jpeg"
        for marker in (b"Exif", b"TestMake", b"secret-jpeg-comment", b"FAKE-ICC-PROFILE-SECRET", b"secret-xmp"):
            assert marker not in body
        with Image.open(io.BytesIO(body)) as im:
            assert im.size == (8, 16)  # orientation 6 applied, not just dropped
            assert dict(im.getexif()) == {}
            assert not im.info.get("icc_profile")

    def test_png_icc_profile_stripped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client, data=_png_with_icc_profile())
        body, _ = self._served(test_client, item.json()["url_token"])
        with Image.open(io.BytesIO(body)) as im:
            assert not im.info.get("icc_profile")

    def test_webp_lossless_stays_pixel_exact(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        data = _webp_lossless()
        item = _upload(test_client, data=data)
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/webp"
        with Image.open(io.BytesIO(body)) as stripped, Image.open(io.BytesIO(data)) as original:
            assert stripped.mode == original.mode
            assert list(stripped.get_flattened_data()) == list(original.get_flattened_data())

    def test_webp_exif_stripped_and_orientation_applied(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client, data=_webp_with_exif())
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/webp"
        assert b"TestMake" not in body
        with Image.open(io.BytesIO(body)) as im:
            assert im.size == (8, 16)  # orientation 6 applied, not just dropped
            assert dict(im.getexif()) == {}

    def test_gif_comment_stripped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        data = _gif_with_comment()
        assert b"secret-gif-comment" in data
        item = _upload(test_client, data=data)
        body, _ = self._served(test_client, item.json()["url_token"])
        assert b"secret-gif-comment" not in body
        with Image.open(io.BytesIO(body)) as im:
            assert im.n_frames == 2

    def test_animation_survives(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client, data=_animated_gif())
        body, content_type = self._served(test_client, item.json()["url_token"])
        assert content_type == "image/gif"
        with Image.open(io.BytesIO(body)) as im:
            assert im.n_frames == 2

    def test_admin_library_upload_stays_byte_exact(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        data = _jpeg_with_gps_exif()
        resp = test_client.post(
            "/api/admin/email-images",
            json={"label": "Library keep", "data_base64": base64.b64encode(data).decode()},
        )
        assert resp.status_code == 201
        body, _ = self._served(test_client, resp.json()["url_token"])
        assert b"Exif" in body


class TestFamilyPhotoAltText:
    """A family photo's rendered alt never carries the family name."""

    def test_family_photo_alt_is_generic_even_with_a_family_note(self, db: Session, family_record):
        family_record.thank_you_note = "The kids loved the coats!"
        db.commit()
        _photo(db, family_record, token="tok_alt_nonote")  # label carries the family name
        refs = image_refs_for_message(db, "{{image:tok_alt_nonote}}")
        assert refs["tok_alt_nonote"].alt == "Thank-you photo"

    def test_admin_renamed_label_never_reaches_alt(self, db: Session, family_record):
        photo = _photo(db, family_record, token="tok_alt_note")
        photo.label = f"Thank-you photo from {family_record.family_name}"  # admin rename
        db.commit()
        refs = image_refs_for_message(db, "{{image:tok_alt_note}}")
        assert refs["tok_alt_note"].alt == "Thank-you photo"

    def test_admin_library_alt_stays_the_label(self, db: Session):
        image = EmailImage(url_token="tok_alt_library", label="Dropoff", content_type="image/png", size_bytes=1, data=PNG_BYTES)
        db.add(image)
        db.commit()
        refs = image_refs_for_message(db, "{{image:tok_alt_library}}")
        assert refs["tok_alt_library"].alt == "Dropoff"


class TestThankYouPhotoEmbedding:
    """Family uploads surface on the family-thanks list — one row per family,
    not per sponsored donor."""

    def _rows(self, test_client: TestClient, db: Session, family_name: str, **params) -> list[dict]:
        _admin_login(test_client)
        resp = test_client.get("/api/admin/family-thanks", params={"search": family_name, **params})
        assert resp.status_code == 200
        return resp.json()["families"]

    def test_family_uploads_appear_on_its_row(self, test_client: TestClient, db: Session, family_record, admin_user):
        # Bulk update: the shared test session's instance state is unreliable
        # after the TestClient lifespan runs.
        db.query(Family).filter(Family.id == family_record.id).update({"thank_you_note": "The kids loved the coats!"})
        db.commit()
        _photo(db, family_record, token="tok_embed_a")
        _photo(db, family_record, token="tok_embed_b")

        rows = self._rows(test_client, db, family_record.family_name)
        assert len(rows) == 1
        # Chronological — the forward inserts the pictures in this order.
        assert [p["url_token"] for p in rows[0]["photos"]] == ["tok_embed_a", "tok_embed_b"]
        assert rows[0]["note"] == "The kids loved the coats!"
        # The forward's subject labels the family with its public display ID.
        assert rows[0]["display_id"] and rows[0]["display_id"] != "0"

    def test_each_familys_uploads_stay_on_its_own_row(self, test_client: TestClient, db: Session, family_record, admin_user):
        unrelated = make_family(
            db,
            family_name="UnrelatedFamily",
            family_wish="Socks",
            contact_name="Contact",
            phone_number="555-000-0002",
        )
        db.add(unrelated)
        db.commit()
        db.refresh(unrelated)
        _photo(db, unrelated, token="tok_unrelated")
        _photo(db, family_record, token="tok_mine")

        rows = self._rows(test_client, db, family_record.family_name)
        assert [p["url_token"] for p in rows[0]["photos"]] == ["tok_mine"]

    def test_photos_survive_column_selection(self, test_client: TestClient, db: Session, family_record, admin_user):
        _photo(db, family_record, token="tok_columns")

        rows = self._rows(test_client, db, family_record.family_name, columns="family_name")
        assert rows[0]["photos"][0]["url_token"] == "tok_columns"

    def test_note_without_photos_appears_on_its_row(self, test_client: TestClient, db: Session, family_record, admin_user):
        db.query(Family).filter(Family.id == family_record.id).update({"thank_you_note": "No photos, just words!"})
        db.commit()
        rows = self._rows(test_client, db, family_record.family_name)
        assert rows[0]["photos"] == []
        assert rows[0]["note"] == "No photos, just words!"
        assert rows[0]["display_id"] != "0"

    def test_note_appears_once_alongside_photos(self, test_client: TestClient, db: Session, family_record, admin_user):
        db.query(Family).filter(Family.id == family_record.id).update({"thank_you_note": "With photos!"})
        db.commit()
        _photo(db, family_record, token="tok_note_dedupe")
        rows = self._rows(test_client, db, family_record.family_name)
        # One note per family now that the row is the family — it cannot be
        # duplicated across its photos the way it once could on a donor row.
        assert rows[0]["note"] == "With photos!"
        assert len(rows[0]["photos"]) == 1

    def test_library_rows_carry_the_family_name(self, test_client: TestClient, db: Session, family_record, admin_user):
        _photo(db, family_record, token="tok_library")
        _admin_login(test_client)
        images = test_client.get("/api/admin/email-images").json()["images"]
        row = next(image for image in images if image["url_token"] == "tok_library")
        assert row["family_id"] == family_record.id
        assert row["family_name"] == family_record.family_name
        assert row["donor_consent"] is True
        assert row["public_consent"] is False
