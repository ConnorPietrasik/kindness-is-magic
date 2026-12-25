"""Admin family thank-you forwarding tests: the derived material list,
sponsor resolution (including the donor-less families the page exists for),
the derived pending flag, and the forwarded mark pair.

All data is local — no Zeffy client, SMTP, or IMAP involved.
"""

import logging
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import (
    ClaimPaymentStatus,
    CommitmentType,
    EmailImage,
    Family,
    FamilyVerificationStatus,
    FamilyClaim,
    User,
    UserRole,
    WishLockLevel,
)
from app.auth import get_password_hash
from tests.conftest import login_as, make_family

NOW = datetime.now(timezone.utc)
EARLIER = NOW - timedelta(days=2)
LATER = NOW - timedelta(hours=1)


# Seed helpers


def _donor(db: Session, email: str, display_name: str | None = None, *, deleted: bool = False) -> User:
    user = User(
        email=email,
        hashed_password=get_password_hash("x"),
        role=UserRole.donor,
        display_name=display_name,
        deleted_at=NOW if deleted else None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _family(db: Session, name: str, **overrides):
    fam = make_family(
        db,
        family_name=name,
        family_wish="Warm clothes",
        contact_name="Contact",
        phone_number="555-000-0010",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level=WishLockLevel.admin,
        **overrides,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)
    return fam


def _claim(db: Session, donor: User, family, *, fulfilled: datetime | None = None) -> FamilyClaim:
    claim = FamilyClaim(
        donor_user_id=donor.id,
        family_id=family.id,
        commitment_type=CommitmentType.gifts,
        payment_status=ClaimPaymentStatus.paid,
        paid_at=NOW,
        fulfilled_at=fulfilled,
    )
    db.add(claim)
    db.commit()
    db.refresh(claim)
    return claim


def _photo(db: Session, family, token: str, created: datetime = EARLIER) -> EmailImage:
    image = EmailImage(
        url_token=token,
        label="Thank-you photo",
        content_type="image/png",
        size_bytes=4,
        data=b"png!",
        family_id=family.id,
        donor_consent=True,
        created_at=created,
    )
    db.add(image)
    db.commit()
    db.refresh(image)
    return image


def _login_admin(test_client: TestClient) -> None:
    login_as(test_client, "admin@test.com", "AdminPass123!")


def _families(test_client: TestClient) -> list[dict]:
    return test_client.get("/api/admin/family-thanks").json()["families"]


# Auth


class TestAuth:
    def test_401_unauthenticated(self, test_client: TestClient, admin_user):
        assert test_client.get("/api/admin/family-thanks").status_code == 401

    def test_403_non_admin(self, test_client: TestClient, admin_user, referrer_user):
        _login_admin(test_client)
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        assert test_client.get("/api/admin/family-thanks").status_code == 403


# List — population


class TestPopulation:
    def test_empty(self, test_client: TestClient, admin_user):
        _login_admin(test_client)
        body = test_client.get("/api/admin/family-thanks").json()
        assert body["families"] == []
        assert body["total"] == 0

    def test_note_only_family_listed(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks so much!"
        db.commit()
        _login_admin(test_client)

        items = _families(test_client)
        assert [i["family_name"] for i in items] == ["The Adams"]
        assert items[0]["note"] == "Thanks so much!"
        assert items[0]["photos"] == []

    def test_photo_family_listed(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Bells")
        _photo(db, fam, "tok_b1")
        _photo(db, fam, "tok_b2", created=LATER)
        _login_admin(test_client)

        items = _families(test_client)
        assert len(items) == 1
        # Chronological per family — the forward inserts them in this order.
        assert [p["url_token"] for p in items[0]["photos"]] == ["tok_b1", "tok_b2"]

    def test_family_without_material_excluded(self, test_client: TestClient, admin_user, db: Session):
        _family(db, "The Quiet")
        _login_admin(test_client)
        assert _families(test_client) == []

    def test_whitespace_only_note_excluded(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Blank")
        fam.thank_you_note = "   "
        db.commit()
        _login_admin(test_client)
        assert _families(test_client) == []

    def test_soft_deleted_family_excluded(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Gones")
        fam.thank_you_note = "Still here"
        fam.deleted_at = NOW
        db.commit()
        _login_admin(test_client)
        assert _families(test_client) == []


# List — sponsor resolution


class TestSponsor:
    def test_active_claim_resolves_sponsor(self, test_client: TestClient, admin_user, db: Session):
        donor = _donor(db, "sponsor@test.com", "Sponsor Person")
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        _claim(db, donor, fam, fulfilled=EARLIER)
        db.commit()
        _login_admin(test_client)

        item = _families(test_client)[0]
        assert item["sponsor"] == {"email": "sponsor@test.com", "display_name": "Sponsor Person"}

    def test_no_claim_lists_with_null_sponsor(self, test_client: TestClient, admin_user, db: Session):
        """The donor-less case: general donations covered this family."""
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)

        item = _families(test_client)[0]
        assert item["sponsor"] is None
        assert item["family_name"] == "The Adams"

    def test_deleted_claim_lists_with_null_sponsor(self, test_client: TestClient, admin_user, db: Session):
        donor = _donor(db, "gone@test.com")
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        claim = _claim(db, donor, fam, fulfilled=EARLIER)
        claim.deleted_at = NOW
        db.commit()
        _login_admin(test_client)

        items = _families(test_client)
        assert len(items) == 1
        assert items[0]["sponsor"] is None

    def test_unfulfilled_claim_still_resolves_sponsor(self, test_client: TestClient, admin_user, db: Session):
        """The recipient answers *who*, not *whether the gifts landed* — the
        upload gate has already established the sponsorship is real."""
        donor = _donor(db, "early@test.com")
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        _claim(db, donor, fam)  # active, not fulfilled
        db.commit()
        _login_admin(test_client)

        assert _families(test_client)[0]["sponsor"]["email"] == "early@test.com"


# Pending derivation


class TestPending:
    def test_never_forwarded_is_pending(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)
        assert _families(test_client)[0]["pending"] is True

    def test_forwarded_with_no_newer_material_is_not_pending(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        _photo(db, fam, "tok", created=EARLIER)
        fam.thank_you_forwarded_at = NOW
        db.commit()
        _login_admin(test_client)
        assert _families(test_client)[0]["pending"] is False

    def test_photo_after_forward_re_surfaces(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        _photo(db, fam, "old", created=EARLIER)
        fam.thank_you_forwarded_at = NOW - timedelta(hours=1)
        _photo(db, fam, "new", created=NOW)
        db.commit()
        _login_admin(test_client)
        assert _families(test_client)[0]["pending"] is True

    def test_note_edit_after_forward_re_surfaces(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Edited"
        fam.thank_you_note_updated_at = NOW
        fam.thank_you_forwarded_at = NOW - timedelta(hours=1)
        db.commit()
        _login_admin(test_client)
        assert _families(test_client)[0]["pending"] is True

    def test_pending_filter(self, test_client: TestClient, admin_user, db: Session):
        done = _family(db, "Done")
        done.thank_you_note = "Sent"
        done.thank_you_forwarded_at = NOW
        todo = _family(db, "Todo")
        todo.thank_you_note = "Waiting"
        db.commit()
        _login_admin(test_client)

        pending = test_client.get("/api/admin/family-thanks", params={"pending": "true"}).json()["families"]
        forwarded = test_client.get("/api/admin/family-thanks", params={"pending": "false"}).json()["families"]
        assert [i["family_name"] for i in pending] == ["Todo"]
        assert [i["family_name"] for i in forwarded] == ["Done"]
        assert test_client.get("/api/admin/family-thanks").json()["total"] == 2

    def test_default_order_puts_pending_first(self, test_client: TestClient, admin_user, db: Session):
        """Newest material first, pending to the top of each group."""
        old_pending = _family(db, "OldPending")
        old_pending.thank_you_note = "a"
        old_pending.thank_you_note_updated_at = EARLIER
        recent_done = _family(db, "RecentDone")
        recent_done.thank_you_note = "b"
        recent_done.thank_you_note_updated_at = LATER
        recent_done.thank_you_forwarded_at = NOW
        db.commit()
        _login_admin(test_client)

        assert [i["family_name"] for i in _families(test_client)] == ["OldPending", "RecentDone"]


# List — search, sort, columns


class TestListOptions:
    def test_search_matches_family_name_and_sponsor(self, test_client: TestClient, admin_user, db: Session):
        donor = _donor(db, "needle@test.com", "Needle")
        fam = _family(db, "The Haystacks")
        fam.thank_you_note = "Thanks!"
        _claim(db, donor, fam, fulfilled=EARLIER)
        other = _family(db, "The Adams")
        other.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)

        by_name = test_client.get("/api/admin/family-thanks", params={"search": "haystack"}).json()["families"]
        assert [i["family_name"] for i in by_name] == ["The Haystacks"]
        by_sponsor = test_client.get("/api/admin/family-thanks", params={"search": "needle@test.com"}).json()["families"]
        assert [i["family_name"] for i in by_sponsor] == ["The Haystacks"]

    def test_sort_by_family_name(self, test_client: TestClient, admin_user, db: Session):
        for name in ("The Zedas", "The Adams"):
            fam = _family(db, name)
            fam.thank_you_note = "x"
        db.commit()
        _login_admin(test_client)

        names = [i["family_name"] for i in test_client.get("/api/admin/family-thanks", params={"sort": "family_name"}).json()["families"]]
        assert names == ["The Adams", "The Zedas"]

    def test_sort_by_display_id_is_numeric_and_unenumerated_last(self, test_client: TestClient, admin_user, db: Session):
        names = [f"Pos {i}" for i in range(1, 12)]
        for name in names:
            fam = _family(db, name)
            fam.thank_you_note = "x"
        pending = _family(db, "Pending Pos")
        pending.thank_you_note = "x"
        pending.verification_status = FamilyVerificationStatus.pending
        db.commit()
        _login_admin(test_client)

        asc = test_client.get("/api/admin/family-thanks", params={"sort": "display_id"}).json()["families"]
        assert [i["display_id"] for i in asc] == [f"0-{i}" for i in range(1, 12)] + ["0"]
        assert [i["family_name"] for i in asc] == names + ["Pending Pos"]
        desc = test_client.get("/api/admin/family-thanks", params={"sort": "-display_id"}).json()["families"]
        assert [i["family_name"] for i in desc] == list(reversed(names)) + ["Pending Pos"]

    def test_columns_trims_but_keeps_action_fields(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        _photo(db, fam, "tok")
        db.commit()
        _login_admin(test_client)

        item = test_client.get("/api/admin/family-thanks", params={"columns": "family_name"}).json()["families"][0]
        assert set(item) == {
            "id",
            "family_name",
            "photos",
            "note",
            "latest_material_at",
            "sponsor",
            "forwarded_at",
            "pending",
            "display_id",
        }

    def test_unknown_column_rejected(self, test_client: TestClient, admin_user, db: Session):
        _login_admin(test_client)
        assert test_client.get("/api/admin/family-thanks", params={"columns": "nope"}).status_code == 422


# Forwarded mark


class TestForwardedMark:
    def test_mark_sets_timestamp_and_clears_pending(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)

        resp = test_client.post(f"/api/admin/family-thanks/{fam.id}/forwarded")
        assert resp.status_code == 200
        assert resp.json()["family_id"] == fam.id
        assert resp.json()["forwarded_at"] is not None

        item = _families(test_client)[0]
        assert item["pending"] is False
        assert item["forwarded_at"] is not None

    def test_mark_is_idempotent(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)

        first = test_client.post(f"/api/admin/family-thanks/{fam.id}/forwarded").json()["forwarded_at"]
        second = test_client.post(f"/api/admin/family-thanks/{fam.id}/forwarded").json()["forwarded_at"]
        assert second >= first

    def test_mark_family_without_material_404s(self, test_client: TestClient, admin_user, db: Session):
        _family(db, "The Quiet")
        _login_admin(test_client)

        quiet_id = db.query(Family.id).filter_by(family_name="The Quiet").scalar()
        assert test_client.post(f"/api/admin/family-thanks/{quiet_id}/forwarded").status_code == 404

    def test_mark_missing_family_404s(self, test_client: TestClient, admin_user):
        _login_admin(test_client)
        assert test_client.post("/api/admin/family-thanks/999999/forwarded").status_code == 404

    def test_clear_re_surfaces(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        fam.thank_you_forwarded_at = NOW
        db.commit()
        _login_admin(test_client)

        resp = test_client.delete(f"/api/admin/family-thanks/{fam.id}/forwarded")
        assert resp.status_code == 200
        assert resp.json()["forwarded_at"] is None
        assert _families(test_client)[0]["pending"] is True

    def test_clear_logs_the_admin(self, test_client: TestClient, admin_user, db: Session, caplog):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        fam.thank_you_forwarded_at = NOW
        db.commit()
        _login_admin(test_client)

        with caplog.at_level(logging.INFO, logger="app.admin_family_thanks"):
            resp = test_client.delete(f"/api/admin/family-thanks/{fam.id}/forwarded")
        assert resp.status_code == 200
        assert any(f"cleared by admin {admin_user.id}" in record.getMessage() for record in caplog.records)

    def test_clear_never_marked_is_a_noop(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)
        assert test_client.delete(f"/api/admin/family-thanks/{fam.id}/forwarded").status_code == 200

    def test_non_admin_cannot_mark(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Thanks!"
        db.commit()
        _login_admin(test_client)
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        assert test_client.post(f"/api/admin/family-thanks/{fam.id}/forwarded").status_code == 403


# Banner summary


class TestSummary:
    def test_counts_pending_only(self, test_client: TestClient, admin_user, db: Session):
        done = _family(db, "Done")
        done.thank_you_note = "Sent"
        done.thank_you_forwarded_at = NOW
        todo = _family(db, "Todo")
        todo.thank_you_note = "Waiting"
        _photo(db, todo, "tok", created=LATER)
        db.commit()
        _login_admin(test_client)

        body = test_client.get("/api/admin/family-thanks/unforwarded-summary").json()
        assert body["count"] == 1
        assert body["newest_material_at"] is not None

    def test_zero_when_everything_forwarded(self, test_client: TestClient, admin_user, db: Session):
        fam = _family(db, "The Adams")
        fam.thank_you_note = "Sent"
        fam.thank_you_forwarded_at = NOW
        db.commit()
        _login_admin(test_client)

        body = test_client.get("/api/admin/family-thanks/unforwarded-summary").json()
        assert body == {"count": 0, "newest_material_at": None}
