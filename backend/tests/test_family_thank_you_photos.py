"""Tests for family thank-you photo uploads and their thank-you-list embedding.

Covers the family self-service CRUD (list / upload / delete, ownership
scoping, the per-family cap), the metadata stripping on the family upload
path (EXIF GPS, orientation, ICC profiles, comments, PNG text chunks,
animation preservation — and the admin library path staying byte-exact),
the donor-facing alt text for family photos (never the family name), and
the embedding of a family's uploads on the thank-you list rows of their
sponsors.

Tests run with SUPPRESS_SEND=1. The rate limiter is a no-op in tests (DEBUG
skip) and is intentionally not asserted.
"""

import base64
import io
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from PIL import Image
from PIL.TiffImagePlugin import IFDRational
from PIL.PngImagePlugin import PngInfo
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.config import EMAIL_IMAGE_MAX_BYTES, MAX_FAMILY_THANK_YOU_PHOTOS
from app.email_images import image_refs_for_message
from app.models import ClaimPaymentStatus, CommitmentType, EmailImage, Family, FamilyClaim, User, UserRole
from tests.conftest import login_as, make_family

FAMILY_BASE = "/api/family/thank-you-photos"
NOW = datetime.now(timezone.utc)

# A 1x1 red PNG — the smallest real picture there is. Decodable, not just
# sniffable: the family upload path re-encodes what it stores.
PNG_BYTES = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")


# Seed helpers


def _family_login(client: TestClient) -> dict:
    return login_as(client, "family@test.com", "FamPass1234!")


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _upload(client: TestClient, data: bytes = PNG_BYTES, **extra) -> dict:
    payload = {"data_base64": base64.b64encode(data).decode(), **extra}
    return client.post(FAMILY_BASE, json=payload)


def _photo(db: Session, family: Family, *, note: str | None = None, token: str = "tok_family_photo") -> EmailImage:
    image = EmailImage(
        url_token=token,
        label=note or f"Thank-you photo from {family.family_name}",
        note=note,
        content_type="image/png",
        size_bytes=len(PNG_BYTES),
        data=PNG_BYTES,
        family_id=family.id,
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


class TestFamilyThankYouPhotos:
    """The family's own upload list: labels, notes, scoping, cap."""

    def test_upload_with_note_drives_label(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        resp = _upload(test_client, note="The kids loved the coats!")
        assert resp.status_code == 201
        item = resp.json()
        assert item["label"] == "The kids loved the coats!"
        assert item["note"] == "The kids loved the coats!"
        assert item["content_type"] == "image/png"
        assert item["url_token"]

        listed = test_client.get(FAMILY_BASE).json()["photos"]
        assert [p["id"] for p in listed] == [item["id"]]

    def test_upload_without_note_uses_generic_label(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client).json()
        assert item["note"] is None
        # Never the family name: the label can surface in donor-facing alt text.
        assert item["label"] == "Thank-you photo"

    def test_blank_note_is_dropped(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        item = _upload(test_client, note="   ").json()
        assert item["note"] is None
        assert item["label"] == "Thank-you photo"

    def test_note_rejects_html(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        resp = _upload(test_client, note="<script>alert(1)</script>")
        assert resp.status_code == 422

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

    def test_cap_is_judged_before_image_validation(self, test_client: TestClient, family_user, family_record):
        _family_login(test_client)
        for _ in range(MAX_FAMILY_THANK_YOU_PHOTOS):
            assert _upload(test_client).status_code == 201
        # A corrupt upload at cap answers 400 (cap), not 422 (bad image).
        broken = _upload(test_client, data=b"\xff\xd8\xff\xe0" + b"0" * 32)
        assert broken.status_code == 400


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
        item = _upload(test_client, data=data, note="thank you")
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

    def test_no_note_uses_generic_alt(self, db: Session, family_record):
        _photo(db, family_record, token="tok_alt_nonote")  # label carries the family name
        refs = image_refs_for_message(db, "{{image:tok_alt_nonote}}")
        assert refs["tok_alt_nonote"].alt == "Thank-you photo"

    def test_note_beats_admin_renamed_label(self, db: Session, family_record):
        photo = _photo(db, family_record, note="The kids loved the coats!", token="tok_alt_note")
        photo.label = f"Thank-you photo from {family_record.family_name}"  # admin rename
        db.commit()
        refs = image_refs_for_message(db, "{{image:tok_alt_note}}")
        assert refs["tok_alt_note"].alt == "The kids loved the coats!"

    def test_admin_library_alt_stays_the_label(self, db: Session):
        image = EmailImage(url_token="tok_alt_library", label="Dropoff", content_type="image/png", size_bytes=1, data=PNG_BYTES)
        db.add(image)
        db.commit()
        refs = image_refs_for_message(db, "{{image:tok_alt_library}}")
        assert refs["tok_alt_library"].alt == "Dropoff"


class TestThankYouPhotoEmbedding:
    """Family uploads ride the donor rows of the thank-you list."""

    def _rows(self, test_client: TestClient, db: Session, email: str, **params) -> list[dict]:
        _admin_login(test_client)
        resp = test_client.get("/api/admin/thank-you", params={"search": email, **params})
        assert resp.status_code == 200
        return resp.json()["donors"]

    def test_sponsored_family_uploads_appear_on_the_donor_row(self, test_client: TestClient, db: Session, family_record, admin_user):
        donor = _donor(db, "sponsor-e2e@example.com")
        _fulfilled_claim(db, donor, family_record)
        _photo(db, family_record, note="The kids loved the coats!", token="tok_embed_a")
        _photo(db, family_record, token="tok_embed_b")

        rows = self._rows(test_client, db, "sponsor-e2e@example.com")
        assert len(rows) == 1
        photos = rows[0]["thank_you_photos"]
        assert [(p["note"], p["family_name"], p["url_token"]) for p in photos] == [
            ("The kids loved the coats!", family_record.family_name, "tok_embed_a"),
            (None, family_record.family_name, "tok_embed_b"),
        ]

    def test_other_families_and_unfulfilled_claims_stay_out(self, test_client: TestClient, db: Session, family_record, admin_user):
        donor = _donor(db, "sponsor-other-e2e@example.com")
        _fulfilled_claim(db, donor, family_record)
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
        _photo(db, unrelated, note="not yours", token="tok_unrelated")
        _photo(db, family_record, token="tok_mine")

        rows = self._rows(test_client, db, "sponsor-other-e2e@example.com")
        assert [p["url_token"] for p in rows[0]["thank_you_photos"]] == ["tok_mine"]

    def test_photos_survive_column_selection(self, test_client: TestClient, db: Session, family_record, admin_user):
        donor = _donor(db, "sponsor-columns-e2e@example.com")
        _fulfilled_claim(db, donor, family_record)
        _photo(db, family_record, token="tok_columns")

        rows = self._rows(test_client, db, "sponsor-columns-e2e@example.com", columns="email")
        assert rows[0]["thank_you_photos"][0]["url_token"] == "tok_columns"

    def test_library_rows_carry_the_family_name(self, test_client: TestClient, db: Session, family_record, admin_user):
        _photo(db, family_record, token="tok_library")
        _admin_login(test_client)
        images = test_client.get("/api/admin/email-images").json()["images"]
        row = next(image for image in images if image["url_token"] == "tok_library")
        assert row["family_id"] == family_record.id
        assert row["family_name"] == family_record.family_name
