"""Tests for donor claims: self-registration, claim CRUD, fulfill."""

import logging
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import CASH_CLAIM_AMOUNT_USD, CASH_CLAIM_GROCERIES_AMOUNT_USD
from app.search_sort import pacific_today
from tests.conftest import login_as, make_family

# Helpers

ADMIN_EMAIL = "admin@test.com"
ADMIN_PASSWORD = "AdminPass123!"

DONOR_EMAIL = "donor@test.com"
DONOR_PASSWORD = "DonorPass1234!"
DONOR_DISPLAY_NAME = "Test Donor"

DONOR2_EMAIL = "donor2@test.com"
DONOR2_PASSWORD = "DonorPass1234!"


def _admin_login(client: TestClient) -> dict:
    return login_as(client, ADMIN_EMAIL, ADMIN_PASSWORD)


def _donor_login(client: TestClient) -> dict:
    return login_as(client, DONOR_EMAIL, DONOR_PASSWORD)


def _create_donor(client: TestClient) -> dict:
    """Register a new donor and return the response body."""
    resp = client.post(
        "/api/auth/register-donor",
        json={
            "display_name": DONOR_DISPLAY_NAME,
            "email": DONOR_EMAIL,
            "password": DONOR_PASSWORD,
        },
    )
    assert resp.status_code == 201, f"Expected 201, got {resp.status_code}: {resp.json()}"
    return resp.json()


def _create_claimed_family(db: Session) -> dict:
    """Create a verified, admin-locked family with people and wishes."""
    from app.models import FamilyVerificationStatus, Person, PersonRole, Wish, WishLockLevel, WishType

    fam = make_family(
        db,
        family_name="Claimed Family",
        family_wish="Warm clothes",
        contact_name="Claim Contact",
        phone_number="555-000-0000",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level=WishLockLevel.admin,
    )
    db.add(fam)
    db.flush()

    person = Person(
        family_id=fam.id,
        given_name="Child",
        age=8,
        role=PersonRole.son,
    )
    db.add(person)
    db.flush()

    w1 = Wish(person_id=person.id, type=WishType.practical, description="A coat")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A toy")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(fam)
    db.refresh(person)
    db.refresh(w1)
    db.refresh(w2)

    return {"family": fam, "person": person, "wishes": [w1, w2]}


def _family_wishes(db: Session, fam, person) -> list:
    """The claimed family's active wishes — its family wish plus the person's."""
    from app.models import Wish

    return (
        db.query(Wish).filter(Wish.deleted_at.is_(None), or_(Wish.family_id == fam.id, Wish.person_id == person.id)).order_by(Wish.id).all()
    )


# =========================================================================
# Donor Self-Registration
# =========================================================================


class TestDonorSelfRegister:
    def test_register_donor_valid(self, test_client: TestClient):
        """Register donor with valid data → 201, user created, cookies set."""
        resp = test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "New Donor",
                "email": "newdonor@test.com",
                "password": "StrongPass1!",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["user"]["role"] == "donor"
        assert body["user"]["email"] == "newdonor@test.com"
        assert body["user"]["display_name"] == "New Donor"

    def test_register_donor_duplicate_email(self, test_client: TestClient, admin_user):
        """Register donor with duplicate email → 409."""
        # admin_user already exists with admin@test.com
        resp = test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Duplicate",
                "email": "admin@test.com",
                "password": "StrongPass1!",
            },
        )
        assert resp.status_code == 409

    def test_register_donor_invalid_email(self, test_client: TestClient):
        """Register donor with invalid email → 422."""
        resp = test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Bad Email",
                "email": "not-an-email",
                "password": "StrongPass1!",
            },
        )
        assert resp.status_code == 422

    def test_register_donor_short_password(self, test_client: TestClient):
        """Register donor with short password → 422."""
        resp = test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Short Pass",
                "email": "short@test.com",
                "password": "Short1!",
            },
        )
        assert resp.status_code == 422

    def test_register_donor_long_password(self, test_client: TestClient):
        """Register donor with a >72-byte password → 422, not an opaque 500 from bcrypt."""
        resp = test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Long Pass",
                "email": "long@test.com",
                "password": "L" * 73,
            },
        )
        assert resp.status_code == 422

    def test_register_donor_auto_login(self, test_client: TestClient):
        """After registration, user can access /api/donor/me."""
        _create_donor(test_client)
        resp = test_client.get("/api/donor/me")
        assert resp.status_code == 200
        assert resp.json()["role"] == "donor"


# =========================================================================
# Claim Creation
# =========================================================================


class TestClaimCreation:
    def test_claim_family_gifts(self, test_client: TestClient, db: Session):
        """Claim family with gifts → 201, claim created."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["commitment_type"] == "gifts"
        assert body["fulfilled_at"] is None
        assert body["family"]["id"] == fam.id

    def test_claim_family_cash_donor_forbidden(self, test_client: TestClient, db: Session):
        """Donor cash claim POST → 403 — donors create cash claims via the
        cart checkout, not this endpoint."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "cash"},
        )
        assert resp.status_code == 403

    def test_claim_family_cash_referrer_forbidden(self, test_client: TestClient, db: Session, referrer_user):
        """Referrer cash claim POST → 403 — recording cash sponsorships is
        admin-only (money is admin territory); referrers facilitate payments,
        they don't create the claims themselves."""
        resp = login_as(test_client, "referrer@test.com", "RefPass1234!")
        assert resp.get("user", {}).get("role") == "referrer", f"referrer login failed: {resp}"
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "cash"},
        )
        # 403, not 401 — the referrer session is real; the cash door refuses it
        assert resp.status_code == 403

    def test_claim_family_cash_admin_recovery(self, test_client: TestClient, db: Session, admin_user):
        """Admin cash claim (recovery path) → 201, created pending, no email
        (the donor in that flow already paid — the match confirmation is
        their email)."""
        from app.models import FamilyClaim

        _admin_login(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "cash"},
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["commitment_type"] == "cash"
        assert body["payment_status"] == "pending"
        assert body["paid_at"] is None
        assert "email_error" not in body or body["email_error"] is None

        claim = db.query(FamilyClaim).filter_by(family_id=fam.id).first()
        assert claim.payment_status.value == "pending"
        assert claim.paid_at is None

    def test_claim_already_claimed(self, test_client: TestClient, db: Session):
        """Claim already-claimed family → 409."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 201

        # Second claim attempt (gifts again — cash as a donor is 403)
        resp2 = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp2.status_code == 409

    def test_claim_race_losing_unique_index_returns_409(self, test_client: TestClient, db: Session, monkeypatch):
        """Simulated double-claim race: a rival claim commits between our
        check and insert, so the partial unique index fires at commit time.
        The loser must get the 409, not the catch-all 500."""
        from app.models import CommitmentType, ClaimPaymentStatus, FamilyClaim, User

        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]
        fam_id = fam.id
        donor_id = db.query(User).filter(User.email == DONOR_EMAIL).first().id

        # Produce the driver's genuine unique violation on the same index
        # (rival claim, then the conflicting one), so the re-raised
        # exception carries psycopg's real attributes. A hand-written
        # stand-in would just re-encode whatever assumption the production
        # code has about the driver.
        rival = FamilyClaim(
            donor_user_id=donor_id,
            family_id=fam_id,
            commitment_type=CommitmentType.gifts,
            payment_status=ClaimPaymentStatus.paid,
        )
        db.add(rival)
        db.flush()
        try:
            db.add(
                FamilyClaim(
                    donor_user_id=donor_id,
                    family_id=fam_id,
                    commitment_type=CommitmentType.gifts,
                    payment_status=ClaimPaymentStatus.paid,
                )
            )
            db.flush()
        except IntegrityError as race_err:
            race_orig = race_err.orig
        db.rollback()

        def _commit_losing_race():
            # Flush like a real commit so the INSERT lands in the savepoint,
            # then fail the way Postgres would once the rival row commits.
            db.flush()
            raise IntegrityError(
                "INSERT INTO family_claims (family_id) VALUES (%(family_id)s)",
                {"family_id": fam_id},
                race_orig,
            )

        monkeypatch.setattr(db, "commit", _commit_losing_race)

        resp = test_client.post(
            f"/api/families/{fam_id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 409
        assert resp.json()["detail"] == "This family is already sponsored"

        # The flushed INSERT is gone — the handler rolled the session back.
        assert db.query(FamilyClaim).filter_by(family_id=fam_id).first() is None

    def test_claim_commit_unrelated_integrity_error_500s(self, test_client: TestClient, db: Session, monkeypatch):
        """A commit failure that isn't the one-active-claim unique index (e.g.
        an FK violation) must not be mislabelled as a lost race — the global
        SQLAlchemy handler turns it into a generic 500."""
        from app.models import CommitmentType, ClaimPaymentStatus, FamilyClaim

        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]
        fam_id = fam.id

        # Genuine FK violation from the driver (unknown donor id), so the
        # 500 path runs on a real psycopg error, not a stand-in.
        try:
            db.add(
                FamilyClaim(
                    donor_user_id=9_999_999,
                    family_id=fam_id,
                    commitment_type=CommitmentType.gifts,
                    payment_status=ClaimPaymentStatus.paid,
                )
            )
            db.flush()
        except IntegrityError as fk_err:
            fk_orig = fk_err.orig
        db.rollback()

        def _commit_fk_failure():
            # Flush so the INSERT lands in the savepoint, then fail the way
            # Postgres would for a foreign key violation.
            db.flush()
            raise IntegrityError(
                "INSERT INTO family_claims (donor_user_id) VALUES (%(donor_user_id)s)",
                {"donor_user_id": 9_999_999},
                fk_orig,
            )

        monkeypatch.setattr(db, "commit", _commit_fk_failure)

        resp = test_client.post(
            f"/api/families/{fam_id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 500
        assert resp.json()["detail"] == "An internal database error occurred"

        # The session was rolled back before re-raising: the flushed INSERT
        # is gone and the session is still usable.
        assert db.query(FamilyClaim).filter_by(family_id=fam_id).first() is None

    def test_claim_gift_cap_enforced(self, test_client: TestClient, db: Session):
        """Claim 6th family with gifts → 400 (cap at 5)."""
        _create_donor(test_client)

        for i in range(5):
            from app.models import FamilyVerificationStatus, Person, PersonRole, Wish, WishLockLevel, WishType

            fam = make_family(
                db,
                family_name=f"Cap Family {i}",
                family_wish="A wish",
                contact_name=f"Contact {i}",
                phone_number="555-000-0000",
                verification_status=FamilyVerificationStatus.verified,
                wish_lock_level=WishLockLevel.admin,
            )
            db.add(fam)
            db.flush()

            person = Person(family_id=fam.id, given_name=f"Child {i}", age=5, role=PersonRole.son)
            db.add(person)
            db.flush()

            db.add(Wish(person_id=person.id, type=WishType.practical, description="A coat"))
            db.add(Wish(person_id=person.id, type=WishType.fun, description="A toy"))
            db.commit()
            db.refresh(fam)

            resp = test_client.post(
                f"/api/families/{fam.id}/claim",
                json={"commitment_type": "gifts"},
            )
            assert resp.status_code == 201, f"Claim {i + 1} should succeed"

        # 6th should fail
        fam6 = make_family(
            db,
            family_name="Cap Family 6",
            family_wish="A wish",
            contact_name="Contact 6",
            phone_number="555-000-0000",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.admin,
        )
        db.add(fam6)
        db.flush()
        person6 = Person(family_id=fam6.id, given_name="Child 6", age=5, role=PersonRole.son)
        db.add(person6)
        db.flush()
        db.add(Wish(person_id=person6.id, type=WishType.practical, description="A coat"))
        db.add(Wish(person_id=person6.id, type=WishType.fun, description="A toy"))
        db.commit()
        db.refresh(fam6)

        resp = test_client.post(
            f"/api/families/{fam6.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 400
        assert "limit" in resp.json()["detail"].lower()

    def test_claim_cash_no_cap(self, test_client: TestClient, db: Session, admin_user):
        """Admin claims 6th family with cash (no cap) → 201 (cash is the
        admin recovery path — no GIFT_CLAIM_CAP)."""
        _admin_login(test_client)

        for i in range(6):
            from app.models import FamilyVerificationStatus, Person, PersonRole, Wish, WishLockLevel, WishType

            fam = make_family(
                db,
                family_name=f"Cash Family {i}",
                family_wish="A wish",
                contact_name=f"Contact {i}",
                phone_number="555-000-0000",
                verification_status=FamilyVerificationStatus.verified,
                wish_lock_level=WishLockLevel.admin,
            )
            db.add(fam)
            db.flush()
            person = Person(family_id=fam.id, given_name=f"Child {i}", age=5, role=PersonRole.son)
            db.add(person)
            db.flush()
            db.add(Wish(person_id=person.id, type=WishType.practical, description="A coat"))
            db.add(Wish(person_id=person.id, type=WishType.fun, description="A toy"))
            db.commit()
            db.refresh(fam)

            resp = test_client.post(
                f"/api/families/{fam.id}/claim",
                json={"commitment_type": "cash"},
            )
            assert resp.status_code == 201, f"Cash claim {i + 1} should succeed"

    def test_claim_non_claim_capable_role(self, test_client: TestClient, family_user, db: Session):
        """Family role attempts claim → 403."""
        login_as(test_client, "family@test.com", "FamPass1234!")
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 403

    def test_claim_unauthenticated(self, test_client: TestClient, db: Session):
        """Unauthenticated claim attempt → 401."""
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 401

    def test_claim_deleted_family(self, test_client: TestClient, db: Session):
        """Claim soft-deleted family → 404."""
        _create_donor(test_client)
        from app.models import FamilyVerificationStatus, WishLockLevel
        from datetime import datetime, timezone

        fam = make_family(
            db,
            family_name="Deleted Family",
            family_wish="A wish",
            contact_name="Deleted Contact",
            phone_number="555-000-0000",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.admin,
            deleted_at=datetime.now(timezone.utc),
        )
        db.add(fam)
        db.commit()
        db.refresh(fam)

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 404

    def test_claim_not_fully_approved_family(self, test_client: TestClient, db: Session):
        """Claim a family that hasn't been fully reviewed → 403."""
        _create_donor(test_client)
        from app.models import FamilyVerificationStatus, WishLockLevel

        fam = make_family(
            db,
            family_name="Unapproved Family",
            family_wish="A wish",
            contact_name="Pending Contact",
            phone_number="555-000-0000",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        db.add(fam)
        db.commit()
        db.refresh(fam)

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 403
        assert resp.json()["detail"] == "This family hasn't been fully approved yet."


# =========================================================================
# Claim CRUD
# =========================================================================


class TestClaimCRUD:
    def test_list_own_claims(self, test_client: TestClient, db: Session):
        """List own claims → returns only own claims."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )

        resp = test_client.get("/api/donor/claims")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body) == 1
        assert body[0]["commitment_type"] == "gifts"

    def test_list_claims_status_filter(self, test_client: TestClient, db: Session):
        """List claims with status filter → filters correctly."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )

        resp = test_client.get("/api/donor/claims?fulfilled=false")
        assert resp.status_code == 200
        assert len(resp.json()) == 1

        resp = test_client.get("/api/donor/claims?fulfilled=true")
        assert resp.status_code == 200
        assert len(resp.json()) == 0

    def test_get_claim_detail(self, test_client: TestClient, db: Session):
        """Get claim detail → returns family wish and person wish list."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.get(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == claim_id
        assert body["family"]["deleted"] is False
        # The family wish is part of the claim
        assert body["family_wish"] is not None
        assert body["family_wish"]["type"] == "family"
        assert body["family_wish"]["description"] == "Warm clothes"
        assert len(body["people"]) == 1
        # Flat-format display ID: no referrer → ref 0, first family → 1, first person → 1
        assert body["people"][0]["display_id"] == "0-1-1"
        assert body["people"][0]["given_name"] == "Child"
        assert len(body["people"][0]["wishes"]) == 2
        # Donor-facing wish payloads carry no purchase-tracking data
        purchase_keys = {"assigned_to_id", "purchased_at", "purchased_where", "received_at", "purchaser_note"}
        assert not (purchase_keys & body["family_wish"].keys())
        for person in body["people"]:
            for wish in person["wishes"]:
                assert not (purchase_keys & wish.keys())

    def test_get_claim_detail_family_soft_deleted(self, test_client: TestClient, db: Session, admin_user):
        """Claim detail stays readable after its family is soft-deleted."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin deletes the family out from under the active claim
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{fam.id}")
        assert resp.status_code == 204

        # The claim still resolves — people/wishes are cascade-deleted
        resp = test_client.get(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == claim_id
        assert body["family"]["id"] == fam.id
        assert body["family"]["deleted"] is True
        assert body["family_wish"] is None
        assert body["people"] == []

    def test_get_another_user_claim(self, test_client: TestClient, db: Session):
        """View another user's claim → 403."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Log in as another donor
        test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Donor 2",
                "email": DONOR2_EMAIL,
                "password": DONOR2_PASSWORD,
            },
        )
        login_as(test_client, DONOR2_EMAIL, DONOR2_PASSWORD)

        resp = test_client.get(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 403

    def test_admin_can_view_other_claims(self, test_client: TestClient, db: Session, admin_user):
        """Admin can view another user's claim → 200."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin logs in and views
        _admin_login(test_client)
        resp = test_client.get(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 200
        assert resp.json()["id"] == claim_id

    def test_update_own_claim_notes(self, test_client: TestClient, db: Session):
        """Update own claim notes → 200."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"notes": "Updated notes"},
        )
        assert resp.status_code == 200
        assert resp.json()["notes"] == "Updated notes"

    def test_update_own_claim_notes_family_soft_deleted(self, test_client: TestClient, db: Session, admin_user):
        """Family deleted out from under the claim: notes still save (no
        post-commit 404) and the response flags the family as deleted."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin deletes the family out from under the active claim
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{fam.id}")
        assert resp.status_code == 204

        # The claim outlives the family — notes still save as admin
        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"notes": "Orphaned but editable"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["notes"] == "Orphaned but editable"
        assert body["family"]["id"] == fam.id
        assert body["family"]["deleted"] is True

    def test_update_own_claim_notes_junk_rejected(self, test_client: TestClient, db: Session):
        """Non-string junk on notes 422s (previously slipped through to the DB)."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.patch(f"/api/donor/claims/{claim_id}", json={"notes": 42})
        assert resp.status_code == 422

    def test_update_own_claim_notes_overlong_rejected(self, test_client: TestClient, db: Session):
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.patch(f"/api/donor/claims/{claim_id}", json={"notes": "x" * 501})
        assert resp.status_code == 422

    def test_update_own_claim_commitment_type(self, test_client: TestClient, db: Session):
        """Update own claim commitment_type → 200."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"commitment_type": "cash"},
        )
        assert resp.status_code == 200
        assert resp.json()["commitment_type"] == "cash"

    def test_update_another_user_claim(self, test_client: TestClient, db: Session):
        """Update another user's claim → 403."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Log in as another donor
        test_client.post(
            "/api/auth/register-donor",
            json={
                "display_name": "Donor 2",
                "email": DONOR2_EMAIL,
                "password": DONOR2_PASSWORD,
            },
        )
        login_as(test_client, DONOR2_EMAIL, DONOR2_PASSWORD)

        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"notes": "Hacked"},
        )
        assert resp.status_code == 403

    def test_cancel_own_claim(self, test_client: TestClient, db: Session):
        """Cancel own claim (soft-delete) → 204, family becomes unclaimed."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.delete(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 204

        # Claim no longer appears in active list
        resp = test_client.get("/api/donor/claims")
        assert resp.status_code == 200
        assert len(resp.json()) == 0

        # Family is now unclaimable again
        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 201

    def test_cancelled_claim_frees_gift_cap(self, test_client: TestClient, db: Session):
        """Cancelled claim frees up gift cap slot."""
        _create_donor(test_client)

        # Create 5 gift claims
        claim_ids = []
        for i in range(5):
            from app.models import FamilyVerificationStatus, Person, PersonRole, Wish, WishLockLevel, WishType

            fam = make_family(
                db,
                family_name=f"Cap Test {i}",
                family_wish="A wish",
                contact_name=f"Contact {i}",
                phone_number="555-000-0000",
                verification_status=FamilyVerificationStatus.verified,
                wish_lock_level=WishLockLevel.admin,
            )
            db.add(fam)
            db.flush()
            person = Person(family_id=fam.id, given_name=f"Child {i}", age=5, role=PersonRole.son)
            db.add(person)
            db.flush()
            db.add(Wish(person_id=person.id, type=WishType.practical, description="A coat"))
            db.add(Wish(person_id=person.id, type=WishType.fun, description="A toy"))
            db.commit()
            db.refresh(fam)

            resp = test_client.post(
                f"/api/families/{fam.id}/claim",
                json={"commitment_type": "gifts"},
            )
            assert resp.status_code == 201
            claim_ids.append(resp.json()["id"])

        # Cancel first claim
        test_client.delete(f"/api/donor/claims/{claim_ids[0]}")
        assert test_client.get(f"/api/donor/claims/{claim_ids[0]}").status_code == 404

        # Now can claim a 6th family with gifts
        fam6 = make_family(
            db,
            family_name="Cap Test 6",
            family_wish="A wish",
            contact_name="Contact 6",
            phone_number="555-000-0000",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.admin,
        )
        db.add(fam6)
        db.flush()
        person6 = Person(family_id=fam6.id, given_name="Child 6", age=5, role=PersonRole.son)
        db.add(person6)
        db.flush()
        db.add(Wish(person_id=person6.id, type=WishType.practical, description="A coat"))
        db.add(Wish(person_id=person6.id, type=WishType.fun, description="A toy"))
        db.commit()
        db.refresh(fam6)

        resp = test_client.post(
            f"/api/families/{fam6.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 201


# =========================================================================
# Fulfill (Admin Only)
# =========================================================================


class TestFulfill:
    def test_admin_fulfill_claim(self, test_client: TestClient, db: Session, admin_user):
        """Admin fulfills claim → status=fulfilled, fulfilled_at set."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin fulfills
        _admin_login(test_client)
        resp = test_client.post(f"/api/donor/claims/{claim_id}/fulfill")
        assert resp.status_code == 200
        body = resp.json()
        assert body["fulfilled_at"] is not None

    def test_fulfill_gift_claim_marks_family_wishes_received(self, test_client: TestClient, db: Session, admin_user):
        """Fulfilling a gift sponsorship also marks the family's wishes received.

        Every active wish — the family wish and the person's — lands on today's
        Pacific day. Nothing else on the wish changes: the purchase record is
        still the purchaser's / admin's to write.
        """
        from app.models import Wish

        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam, person = data["family"], data["person"]
        before = _family_wishes(db, fam, person)
        assert len(before) == 3  # family wish + two person wishes

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "gifts"})
        claim_id = resp.json()["id"]

        _admin_login(test_client)
        assert test_client.post(f"/api/donor/claims/{claim_id}/fulfill").status_code == 200

        wishes = _family_wishes(db, fam, person)
        assert {w.id for w in wishes} == {w.id for w in before}  # stamped in place, none created
        assert [w.received_at for w in wishes] == [pacific_today()] * 3
        assert all(w.purchased_at is None for w in wishes)
        assert db.query(Wish).count() == 3

    def test_fulfill_gift_claim_keeps_recorded_received_dates(self, test_client: TestClient, db: Session, admin_user):
        """A wish that already has a received date keeps it — the shortcut fills
        gaps, it doesn't overwrite a recorded date."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam, person = data["family"], data["person"]
        recorded = data["wishes"][0]
        recorded.received_at = date(2026, 1, 10)
        db.commit()

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "gifts"})
        claim_id = resp.json()["id"]

        _admin_login(test_client)
        assert test_client.post(f"/api/donor/claims/{claim_id}/fulfill").status_code == 200

        by_id = {w.id: w for w in _family_wishes(db, fam, person)}
        assert by_id[recorded.id].received_at == date(2026, 1, 10)
        assert [w.received_at for wid, w in by_id.items() if wid != recorded.id] == [pacific_today()] * 2

    def test_fulfill_gift_claim_skips_deleted_wishes(self, test_client: TestClient, db: Session, admin_user):
        """Soft-deleted wishes are left alone — only the live wish list is closed out."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam, person = data["family"], data["person"]
        dropped = data["wishes"][1]
        dropped.deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "gifts"})
        claim_id = resp.json()["id"]

        _admin_login(test_client)
        assert test_client.post(f"/api/donor/claims/{claim_id}/fulfill").status_code == 200

        assert [w.received_at for w in _family_wishes(db, fam, person)] == [pacific_today()] * 2

        db.expire_all()
        assert dropped.received_at is None

    def test_fulfill_cash_claim_leaves_wishes_alone(self, test_client: TestClient, db: Session, admin_user):
        """Cash sponsorships are money — fulfilling one touches no wishes."""
        from app.models import ClaimPaymentStatus, CommitmentType, FamilyClaim, User

        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam, person = data["family"], data["person"]
        donor_id = db.query(User).filter(User.email == DONOR_EMAIL).first().id
        claim = FamilyClaim(
            donor_user_id=donor_id,
            family_id=fam.id,
            commitment_type=CommitmentType.cash,
            payment_status=ClaimPaymentStatus.paid,
            paid_at=datetime.now(timezone.utc),
        )
        db.add(claim)
        db.commit()

        _admin_login(test_client)
        resp = test_client.post(f"/api/donor/claims/{claim.id}/fulfill")
        assert resp.status_code == 200
        assert resp.json()["fulfilled_at"] is not None

        assert all(w.received_at is None for w in _family_wishes(db, fam, person))

    def test_non_admin_fulfill(self, test_client: TestClient, db: Session):
        """Non-admin attempts fulfill → 403."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.post(f"/api/donor/claims/{claim_id}/fulfill")
        assert resp.status_code == 403

    def test_non_admin_patch_status_ignored(self, test_client: TestClient, db: Session):
        """Non-admin PATCH with status → status field not in schema, ignored (200)."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # FamilyClaimUpdate doesn't have a status field — Pydantic ignores extra fields
        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"status": "fulfilled"},
        )
        assert resp.status_code == 200
        # fulfilled_at should still be None (not changed)
        assert resp.json()["fulfilled_at"] is None


# =========================================================================
# Public Families Claimed Flag
# =========================================================================


class TestPublicFamiliesClaimedFlag:
    def test_browse_excludes_donor_own_claimed_family(self, test_client: TestClient, db: Session):
        """A donor's OWN claimed family is excluded from their list — the
        browse page's "Sponsored by me" section (GET /api/donor/claims)
        is their view of it, and the exclusion keeps the list's
        total/pagination consistent with the cards rendered. Other
        visitors still see the family with claim_status (see
        test_browse_lists_claimed_family_unauthenticated)."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )

        # The donor's own list excludes their sponsored family
        resp = test_client.get("/api/families")
        assert all(f["id"] != fam.id for f in resp.json()["families"])

    def test_browse_lists_claimed_family_unauthenticated(self, test_client: TestClient, db: Session):
        """Browse families unauthenticated → claimed families are in the
        default list, with claim_status ("active" — "pending" is
        owner-only)."""
        from app.auth import get_password_hash
        from app.models import ClaimPaymentStatus, CommitmentType, FamilyClaim, User, UserRole

        data = _create_claimed_family(db)
        fam = data["family"]
        # Donor created directly in the DB — register-donor auto-logs-in and
        # would leave an auth cookie on the client (this test stays anon)
        donor = User(
            email=DONOR_EMAIL,
            hashed_password=get_password_hash(DONOR_PASSWORD),
            role=UserRole.donor,
            display_name=None,
        )
        db.add(donor)
        db.flush()
        claim = FamilyClaim(
            donor_user_id=donor.id,
            family_id=fam.id,
            commitment_type=CommitmentType.gifts,
            payment_status=ClaimPaymentStatus.paid,
        )
        db.add(claim)
        db.commit()

        resp = test_client.get("/api/families")
        assert resp.status_code == 200
        claimed = [f for f in resp.json()["families"] if f["id"] == fam.id]
        assert len(claimed) == 1
        assert claimed[0]["claim_status"] == "active"

    def test_wish_list_returns_claim_info(self, test_client: TestClient, db: Session):
        """Wish-list endpoint returns claim_id and claim_status for claimed families."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        resp = test_client.get(f"/api/families/{fam.id}/wish-list")
        assert resp.status_code == 200
        body = resp.json()
        assert body["claimed_by_current_user"] is True
        assert body["claim_status"] == "active"
        assert body["claim_id"] == claim_id

    def test_wish_list_unauthenticated_no_claim(self, test_client: TestClient, db: Session):
        """Wish-list unauthenticated → no claim info (all false/null)."""
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.get(f"/api/families/{fam.id}/wish-list")
        assert resp.status_code == 200
        body = resp.json()
        assert body["claimed_by_current_user"] is False
        assert body["claim_status"] is None
        assert body["claim_id"] is None

    def test_wish_list_pending_status_owner_only(self, test_client: TestClient, db: Session):
        """Wish-list "pending" is owner-only: the owner of an unpaid,
        not-yet-expired cash claim sees "pending"; other visitors (logged-in
        or anonymous) see "active" — their discovery path is the 409 at
        claim time. A lapsed (not yet swept) window also reads "active"."""
        from datetime import datetime, timedelta, timezone

        from app.models import ClaimPaymentStatus, CommitmentType, FamilyClaim, User

        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]
        user = db.query(User).filter(User.email == DONOR_EMAIL).first()
        claim = FamilyClaim(
            donor_user_id=user.id,
            family_id=fam.id,
            commitment_type=CommitmentType.cash,
            payment_status=ClaimPaymentStatus.pending,
        )
        db.add(claim)
        db.commit()
        db.refresh(claim)

        # Owner: pending
        body = test_client.get(f"/api/families/{fam.id}/wish-list").json()
        assert body["claimed_by_current_user"] is True
        assert body["claim_status"] == "pending"
        assert body["claim_id"] == claim.id

        # Other logged-in donor: active (no ownership distinction for them)
        test_client.post(
            "/api/auth/register-donor",
            json={"display_name": "Viewer", "email": DONOR2_EMAIL, "password": DONOR2_PASSWORD},
        )
        login_as(test_client, DONOR2_EMAIL, DONOR2_PASSWORD)
        body = test_client.get(f"/api/families/{fam.id}/wish-list").json()
        assert body["claimed_by_current_user"] is False
        assert body["claim_status"] == "active"

        # Anonymous: active
        test_client.cookies.clear()
        body = test_client.get(f"/api/families/{fam.id}/wish-list").json()
        assert body["claim_status"] == "active"

        # Window lapsed (sweep is hourly — the claim is still pending in the
        # DB): even the owner sees "active" until the sweep frees the family
        claim.created_at = datetime.now(timezone.utc) - timedelta(hours=73)
        db.commit()
        login_as(test_client, DONOR_EMAIL, DONOR_PASSWORD)
        body = test_client.get(f"/api/families/{fam.id}/wish-list").json()
        assert body["claim_status"] == "active"


# =========================================================================
# Multi-Role Claims (admin, purchaser, referrer can also claim)
# =========================================================================


class TestMultiRoleClaims:
    def test_admin_can_claim(self, test_client: TestClient, db: Session, admin_user):
        """Admin can claim a family."""
        _admin_login(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        assert resp.status_code == 201

    def test_admin_can_update_other_claims(self, test_client: TestClient, db: Session, admin_user):
        """Admin can update another user's claim."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin logs in and updates
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/donor/claims/{claim_id}",
            json={"notes": "Admin updated"},
        )
        assert resp.status_code == 200
        assert resp.json()["notes"] == "Admin updated"

    def test_admin_can_cancel_other_claims(self, test_client: TestClient, db: Session, admin_user):
        """Admin can cancel another user's claim."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(
            f"/api/families/{fam.id}/claim",
            json={"commitment_type": "gifts"},
        )
        claim_id = resp.json()["id"]

        # Admin logs in and cancels
        _admin_login(test_client)
        resp = test_client.delete(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 204


# =========================================================================
# Cancel guard — paid claims
# =========================================================================


class TestCancelPaidClaim:
    def _paid_cash_claim(self, test_client: TestClient, db: Session) -> int:
        """Admin creates a cash claim (recovery path) and marks it paid."""
        _admin_login(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "cash"})
        assert resp.status_code == 201
        claim_id = resp.json()["id"]

        resp = test_client.post(f"/api/donor/claims/{claim_id}/mark-paid", json={})
        assert resp.status_code == 200
        assert resp.json()["paid_at"] is not None
        return claim_id

    def test_cancel_paid_claim_forbidden(self, test_client: TestClient, db: Session, admin_user):
        """Cancelling a paid cash claim → 400, claim stays active."""
        claim_id = self._paid_cash_claim(test_client, db)

        resp = test_client.delete(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 400
        assert "cannot be cancelled" in resp.json()["detail"]

        # Still active: GET-by-id works and the row is not soft-deleted
        resp = test_client.get(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 200
        from app.models import FamilyClaim

        assert db.query(FamilyClaim).filter_by(id=claim_id).first().deleted_at is None

    def test_cancel_unpaid_cash_claim_still_allowed(self, test_client: TestClient, db: Session, admin_user):
        """Unpaid (pending) cash claims can still be cancelled."""
        _admin_login(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "cash"})
        assert resp.status_code == 201
        claim_id = resp.json()["id"]

        resp = test_client.delete(f"/api/donor/claims/{claim_id}")
        assert resp.status_code == 204


# =========================================================================
# Admin — sponsorships list (all claims, active + cancelled)
# =========================================================================


class TestAdminClaimsList:
    def _gift_claim(self, test_client: TestClient, db: Session, cancel: bool = False) -> tuple[int, int]:
        """Donor creates a gift claim (optionally cancels it).

        Returns (claim_id, family_id).
        """
        resp = test_client.post(
            "/api/auth/register-donor",
            json={"display_name": DONOR_DISPLAY_NAME, "email": DONOR_EMAIL, "password": DONOR_PASSWORD},
        )
        assert resp.status_code in (201, 409)  # 409 when an earlier claim in this test registered the donor
        data = _create_claimed_family(db)
        fam = data["family"]

        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "gifts"})
        assert resp.status_code == 201
        claim_id = resp.json()["id"]

        if cancel:
            resp = test_client.delete(f"/api/donor/claims/{claim_id}")
            assert resp.status_code == 204
        return claim_id, fam.id

    def test_unauthenticated(self, test_client: TestClient, db: Session):
        resp = test_client.get("/api/admin/claims")
        assert resp.status_code == 401

    def test_non_admin_forbidden(self, test_client: TestClient, db: Session, admin_user):
        _create_donor(test_client)
        resp = test_client.get("/api/admin/claims")
        assert resp.status_code == 403

    def test_empty(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/claims")
        assert resp.status_code == 200
        body = resp.json()
        assert body["claims"] == []
        assert body["total"] == 0
        assert body["total_pages"] == 0

    def test_status_filter_splits_active_and_cancelled(self, test_client: TestClient, db: Session, admin_user):
        """No filter → both; status=active / status=cancelled split them.
        Cancelled rows carry donor email + deleted_at, active rows null."""
        active_id, _ = self._gift_claim(test_client, db, cancel=False)
        cancelled_id, fam_id = self._gift_claim(test_client, db, cancel=True)

        _admin_login(test_client)

        all_body = test_client.get("/api/admin/claims").json()
        assert all_body["total"] == 2
        assert {c["id"] for c in all_body["claims"]} == {active_id, cancelled_id}

        active_body = test_client.get("/api/admin/claims", params={"status": "active"}).json()
        assert active_body["total"] == 1
        assert active_body["claims"][0]["id"] == active_id
        assert active_body["claims"][0]["deleted_at"] is None

        cancelled_body = test_client.get("/api/admin/claims", params={"status": "cancelled"}).json()
        assert cancelled_body["total"] == 1
        item = cancelled_body["claims"][0]
        assert item["id"] == cancelled_id
        assert item["donor_display_name"] == DONOR_DISPLAY_NAME
        assert item["donor_email"] == DONOR_EMAIL
        assert item["family_name"] == "Claimed Family"
        assert item["family"]["id"] == fam_id
        assert item["commitment_type"] == "gifts"
        assert item["paid_at"] is None
        assert item["deleted_at"] is not None

        # The cancelled claim is still invisible everywhere else
        assert test_client.get(f"/api/donor/claims/{cancelled_id}").status_code == 404

    def _fulfill(self, test_client: TestClient, claim_id: int) -> None:
        """Admin fulfills a claim (logs the client in as admin)."""
        _admin_login(test_client)
        resp = test_client.post(f"/api/donor/claims/{claim_id}/fulfill")
        assert resp.status_code == 200, resp.json()

    def test_status_filter_buckets_the_three_lifecycle_states(self, test_client: TestClient, db: Session, admin_user):
        """Each status value returns exactly its lifecycle bucket; no filter returns all.

        The buckets are mutually exclusive and follow the Status column's
        precedence, so they partition the table — which is what makes the
        default (no filter) the only view that shows every row.
        """
        active_id, _ = self._gift_claim(test_client, db, cancel=False)
        fulfilled_id, _ = self._gift_claim(test_client, db, cancel=False)
        cancelled_id, _ = self._gift_claim(test_client, db, cancel=True)
        self._fulfill(test_client, fulfilled_id)

        _admin_login(test_client)
        all_ids = {c["id"] for c in test_client.get("/api/admin/claims").json()["claims"]}
        assert all_ids == {active_id, fulfilled_id, cancelled_id}

        for state, expected in (("active", {active_id}), ("fulfilled", {fulfilled_id}), ("cancelled", {cancelled_id})):
            body = test_client.get("/api/admin/claims", params={"status": state}).json()
            assert {c["id"] for c in body["claims"]} == expected, state
            assert body["total"] == 1, state

    def test_unpaid_cash_claim_is_active(self, test_client: TestClient, db: Session, admin_user):
        """An unpaid cash sponsorship is active — the payment window is not a lifecycle state."""
        _admin_login(test_client)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "cash"})
        assert resp.status_code == 201
        assert resp.json()["payment_status"] == "pending"

        # Unpaid, exactly as the admin list's Status cell reads it
        assert test_client.get("/api/admin/claims", params={"status": "active"}).json()["total"] == 1
        assert test_client.get("/api/admin/claims", params={"status": "fulfilled"}).json()["total"] == 0

    def test_fulfilled_then_cancelled_is_cancelled_only(self, test_client: TestClient, db: Session, admin_user):
        """Cancellation outranks fulfillment — the row is a Cancelled row, not a Fulfilled one."""
        claim_id, _ = self._gift_claim(test_client, db, cancel=False)
        self._fulfill(test_client, claim_id)
        # Gift claims carry no paid_at, so cancelling a fulfilled one is allowed
        assert test_client.delete(f"/api/donor/claims/{claim_id}").status_code == 204

        assert test_client.get("/api/admin/claims", params={"status": "cancelled"}).json()["total"] == 1
        assert test_client.get("/api/admin/claims", params={"status": "fulfilled"}).json()["total"] == 0

    def test_status_active_excludes_fulfilled(self, test_client: TestClient, db: Session, admin_user):
        """``active`` no longer means "not soft-deleted" — fulfilled rows are their own state."""
        active_id, _ = self._gift_claim(test_client, db, cancel=False)
        fulfilled_id, _ = self._gift_claim(test_client, db, cancel=False)
        self._fulfill(test_client, fulfilled_id)

        _admin_login(test_client)
        body = test_client.get("/api/admin/claims", params={"status": "active"}).json()
        assert [c["id"] for c in body["claims"]] == [active_id]

    def test_sort_sponsorship_status(self, test_client: TestClient, db: Session, admin_user):
        """Status sorts active → fulfilled → cancelled ascending, reversed descending."""
        from app.models import FamilyClaim

        active_id, _ = self._gift_claim(test_client, db, cancel=False)
        fulfilled_id, _ = self._gift_claim(test_client, db, cancel=False)
        cancelled_id, _ = self._gift_claim(test_client, db, cancel=True)
        self._fulfill(test_client, fulfilled_id)

        # Equal creation instants — the lifecycle rank alone decides the order
        for claim_id in (active_id, fulfilled_id, cancelled_id):
            claim = db.query(FamilyClaim).filter_by(id=claim_id).first()
            claim.created_at = datetime(2021, 6, 1, tzinfo=timezone.utc)
        db.commit()

        _admin_login(test_client)
        asc = test_client.get("/api/admin/claims", params={"sort": "sponsorship_status"}).json()
        assert [c["id"] for c in asc["claims"]] == [active_id, fulfilled_id, cancelled_id]
        desc = test_client.get("/api/admin/claims", params={"sort": "-sponsorship_status"}).json()
        assert [c["id"] for c in desc["claims"]] == [cancelled_id, fulfilled_id, active_id]

    def test_sort_composes_with_status_filter(self, test_client: TestClient, db: Session, admin_user):
        """A status filter narrows the rows; the sort still orders what is left."""
        active_id, _ = self._gift_claim(test_client, db, cancel=False)
        other_active_id, _ = self._gift_claim(test_client, db, cancel=False)

        _admin_login(test_client)
        body = test_client.get("/api/admin/claims", params={"status": "active", "sort": "-donor_email"}).json()
        assert {c["id"] for c in body["claims"]} == {active_id, other_active_id}
        assert body["total"] == 2

    def test_lapsed_cash_claim_visible(self, test_client: TestClient, db: Session, admin_user):
        """A cash claim soft-deleted by the expiry sweep is findable here."""
        from app.models import FamilyClaim

        _admin_login(test_client)
        data = _create_claimed_family(db)
        fam = data["family"]
        resp = test_client.post(f"/api/families/{fam.id}/claim", json={"commitment_type": "cash"})
        claim_id = resp.json()["id"]

        # Simulate the hourly sweep
        claim = db.query(FamilyClaim).filter_by(id=claim_id).first()
        claim.deleted_at = datetime.now(timezone.utc)
        db.commit()

        body = test_client.get("/api/admin/claims", params={"status": "cancelled"}).json()
        item = next(c for c in body["claims"] if c["id"] == claim_id)
        assert item["commitment_type"] == "cash"
        assert item["payment_status"] == "pending"
        assert item["paid_at"] is None

    def test_ordering_newest_first(self, test_client: TestClient, db: Session, admin_user):
        from app.models import FamilyClaim

        claim1, _ = self._gift_claim(test_client, db)
        # Rewind the first claim's creation so the second is unambiguously newer
        c1 = db.query(FamilyClaim).filter_by(id=claim1).first()
        c1.created_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db.commit()
        claim2, _ = self._gift_claim(test_client, db)

        _admin_login(test_client)
        body = test_client.get("/api/admin/claims").json()
        assert [c["id"] for c in body["claims"]] == [claim2, claim1]

    def test_pagination(self, test_client: TestClient, db: Session, admin_user):
        for _ in range(3):
            self._gift_claim(test_client, db, cancel=True)

        _admin_login(test_client)
        page1 = test_client.get("/api/admin/claims", params={"page_size": 2, "status": "cancelled"}).json()
        assert page1["total"] == 3
        assert page1["total_pages"] == 2
        assert len(page1["claims"]) == 2

        page2 = test_client.get("/api/admin/claims", params={"page": 2, "page_size": 2, "status": "cancelled"}).json()
        assert len(page2["claims"]) == 1

    def test_columns_param(self, test_client: TestClient, db: Session, admin_user):
        """The columns param trims optional fields (required fields stay)."""
        claim_id, _ = self._gift_claim(test_client, db, cancel=True)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/claims", params={"columns": "id,deleted_at"})
        assert resp.status_code == 200
        item = resp.json()["claims"][0]
        assert item["id"] == claim_id
        assert item["deleted_at"] is not None
        assert "notes" not in item
        assert "zeffy_payment_id" not in item

    def test_search_matches_donor_name_email_and_family_name(self, test_client: TestClient, db: Session, admin_user):
        """Search hits the donor's name, the donor's email, or the family name."""
        claim_id, _ = self._gift_claim(test_client, db)
        _admin_login(test_client)

        by_name = test_client.get("/api/admin/claims", params={"search": DONOR_DISPLAY_NAME}).json()
        assert by_name["total"] == 1
        assert by_name["claims"][0]["id"] == claim_id

        by_email = test_client.get("/api/admin/claims", params={"search": DONOR_EMAIL}).json()
        assert by_email["total"] == 1
        assert by_email["claims"][0]["id"] == claim_id

        by_family = test_client.get("/api/admin/claims", params={"search": "Claimed Family"}).json()
        assert by_family["total"] == 1
        assert by_family["claims"][0]["id"] == claim_id
        assert by_family["claims"][0]["family_name"] == "Claimed Family"

    def test_search_no_match(self, test_client: TestClient, db: Session, admin_user):
        self._gift_claim(test_client, db)
        _admin_login(test_client)

        body = test_client.get("/api/admin/claims", params={"search": "nobody@example.com"}).json()
        assert body["total"] == 0
        assert body["claims"] == []

    def test_sort_created_at(self, test_client: TestClient, db: Session, admin_user):
        from app.models import FamilyClaim

        claim1, _ = self._gift_claim(test_client, db)
        # Rewind the first claim's creation so the ordering is unambiguous
        c1 = db.query(FamilyClaim).filter_by(id=claim1).first()
        c1.created_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db.commit()
        claim2, _ = self._gift_claim(test_client, db)

        _admin_login(test_client)
        asc = test_client.get("/api/admin/claims", params={"sort": "created_at"}).json()
        assert [c["id"] for c in asc["claims"]] == [claim1, claim2]
        desc = test_client.get("/api/admin/claims", params={"sort": "-created_at"}).json()
        assert [c["id"] for c in desc["claims"]] == [claim2, claim1]

    def test_sort_donor_email(self, test_client: TestClient, db: Session, admin_user):
        """Join-based sort: orders across different donors by donor email."""
        donor_claim, _ = self._gift_claim(test_client, db)

        _admin_login(test_client)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "cash"})
        assert resp.status_code == 201
        admin_claim = resp.json()["id"]

        assert ADMIN_EMAIL < DONOR_EMAIL
        asc = test_client.get("/api/admin/claims", params={"sort": "donor_email"}).json()
        assert [c["id"] for c in asc["claims"]] == [admin_claim, donor_claim]
        desc = test_client.get("/api/admin/claims", params={"sort": "-donor_email"}).json()
        assert [c["id"] for c in desc["claims"]] == [donor_claim, admin_claim]

    def test_sort_donor_display_name(self, test_client: TestClient, db: Session, admin_user):
        """Join-based sort: orders across different donors by donor name."""
        donor_claim, _ = self._gift_claim(test_client, db)

        _admin_login(test_client)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "cash"})
        assert resp.status_code == 201
        admin_claim = resp.json()["id"]

        # Admin's derived display name ("Admin" from the email local-part) sorts before "Test Donor"
        asc = test_client.get("/api/admin/claims", params={"sort": "donor_display_name"}).json()
        assert [c["id"] for c in asc["claims"]] == [admin_claim, donor_claim]
        desc = test_client.get("/api/admin/claims", params={"sort": "-donor_display_name"}).json()
        assert [c["id"] for c in desc["claims"]] == [donor_claim, admin_claim]

    def test_sort_unknown_field_falls_back_to_default(self, test_client: TestClient, db: Session, admin_user):
        from app.models import FamilyClaim

        claim1, _ = self._gift_claim(test_client, db)
        c1 = db.query(FamilyClaim).filter_by(id=claim1).first()
        c1.created_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db.commit()
        claim2, _ = self._gift_claim(test_client, db)

        _admin_login(test_client)
        body = test_client.get("/api/admin/claims", params={"sort": "bogus"}).json()
        # Default: newest first, like no sort at all
        assert [c["id"] for c in body["claims"]] == [claim2, claim1]


class TestAdminClaimsDisplayId:
    """sort/display_id on GET /api/admin/claims sort and filter by the family's display ID."""

    def _seed(self, test_client: TestClient, db: Session):
        from app.models import (
            CommitmentType,
            FamilyClaim,
            FamilyVerificationStatus,
            Referrer,
            ReferrerApprovalStatus,
            User,
        )

        _create_donor(test_client)
        donor = db.query(User).filter_by(email=DONOR_EMAIL).one()
        ref1 = Referrer(
            name="Claim Ref 1",
            family_limit=10,
            phone_number="555-500-0001",
            family_invite_code="KFI-C1",
            approval_status=ReferrerApprovalStatus.approved,
        )
        ref2 = Referrer(
            name="Claim Ref 2",
            family_limit=10,
            phone_number="555-500-0002",
            family_invite_code="KFI-C2",
            approval_status=ReferrerApprovalStatus.approved,
        )
        db.add_all([ref1, ref2])
        db.flush()
        fams = {}
        for key, name, ref, status in [
            ("ref2_first", "Claim Ref2 First", ref2, FamilyVerificationStatus.verified),
            ("ref1_a", "Claim Ref1 A", ref1, FamilyVerificationStatus.verified),
            ("ref1_b", "Claim Ref1 B", ref1, FamilyVerificationStatus.verified),
            ("orphan", "Claim Orphan", None, FamilyVerificationStatus.verified),
            ("pending", "Claim Pending", ref1, FamilyVerificationStatus.pending),
        ]:
            fam = make_family(
                db,
                family_wish="Claim wish",
                family_name=name,
                contact_name=name,
                phone_number="555-500-0000",
                referrer_id=ref.id if ref else None,
                verification_status=status,
            )
            db.add(fam)
            fams[key] = fam
        db.flush()
        claims = {}
        for key, fam in fams.items():
            claim = FamilyClaim(donor_user_id=donor.id, family_id=fam.id, commitment_type=CommitmentType.gifts)
            db.add(claim)
            claims[key] = claim
        db.commit()
        for fam in fams.values():
            db.refresh(fam)
        for claim in claims.values():
            db.refresh(claim)
        _admin_login(test_client)
        return {"ref1": ref1, "ref2": ref2, "fams": fams, "claims": claims}

    def test_display_id_sort_asc_and_desc_unenumerated_last(self, test_client: TestClient, db: Session, admin_user):
        tree = self._seed(test_client, db)
        asc = test_client.get("/api/admin/claims", params={"sort": "display_id"}).json()
        assert [(c["family"]["display_id"], c["family_name"]) for c in asc["claims"]] == [
            ("0-1", "Claim Orphan"),
            (f"{tree['ref1'].id}-1", "Claim Ref1 A"),
            (f"{tree['ref1'].id}-2", "Claim Ref1 B"),
            (f"{tree['ref2'].id}-1", "Claim Ref2 First"),
            ("0", "Claim Pending"),
        ]
        desc = test_client.get("/api/admin/claims", params={"sort": "-display_id"}).json()
        assert [c["family_name"] for c in desc["claims"]] == [
            "Claim Ref2 First",
            "Claim Ref1 B",
            "Claim Ref1 A",
            "Claim Orphan",
            "Claim Pending",
        ]

    def test_display_id_filter_prefix_excludes_unenumerated(self, test_client: TestClient, db: Session, admin_user):
        tree = self._seed(test_client, db)
        one = test_client.get("/api/admin/claims", params={"display_id": f"{tree['ref1'].id}-2"}).json()
        assert one["total"] == 1 and one["claims"][0]["family_name"] == "Claim Ref1 B"
        ref = test_client.get("/api/admin/claims", params={"display_id": str(tree["ref1"].id)}).json()
        assert sorted(c["family_name"] for c in ref["claims"]) == ["Claim Ref1 A", "Claim Ref1 B"]

    def test_family_name_filter_is_case_insensitive_substring(self, test_client: TestClient, db: Session, admin_user):
        self._seed(test_client, db)
        body = test_client.get("/api/admin/claims", params={"family_name": "ref1 b"}).json()
        assert body["total"] == 1 and body["claims"][0]["family_name"] == "Claim Ref1 B"
        none = test_client.get("/api/admin/claims", params={"family_name": "No Such Family"}).json()
        assert none["total"] == 0 and none["claims"] == []

    def test_family_name_filter_is_anded_with_display_id(self, test_client: TestClient, db: Session, admin_user):
        tree = self._seed(test_client, db)
        # "Ref1" matches two families, but only one sits under ref1's first position.
        body = test_client.get("/api/admin/claims", params={"family_name": "Ref1", "display_id": f"{tree['ref1'].id}-1"}).json()
        assert body["total"] == 1 and body["claims"][0]["family_name"] == "Claim Ref1 A"

    def test_family_name_sort_asc_and_desc(self, test_client: TestClient, db: Session, admin_user):
        self._seed(test_client, db)
        asc = test_client.get("/api/admin/claims", params={"sort": "family_name"}).json()
        assert [c["family_name"] for c in asc["claims"]] == [
            "Claim Orphan",
            "Claim Pending",
            "Claim Ref1 A",
            "Claim Ref1 B",
            "Claim Ref2 First",
        ]
        desc = test_client.get("/api/admin/claims", params={"sort": "-family_name"}).json()
        assert [c["family_name"] for c in desc["claims"]] == list(reversed([c["family_name"] for c in asc["claims"]]))


# =========================================================================
# Admin — claim sponsors (distinct donors with active claims)
# =========================================================================


class TestAdminClaimSponsors:
    """GET /api/admin/claims/sponsors — dropdown options for sponsor filters."""

    def _register_donor(self, test_client: TestClient, email: str, display_name: str) -> None:
        resp = test_client.post(
            "/api/auth/register-donor",
            json={"display_name": display_name, "email": email, "password": DONOR_PASSWORD},
        )
        assert resp.status_code == 201, f"Expected 201, got {resp.status_code}: {resp.json()}"

    def _claim_family_as_current_donor(self, test_client: TestClient, db: Session) -> int:
        """Claim a fresh family as the logged-in donor; return the family id."""
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "gifts"})
        assert resp.status_code == 201
        return data["family"].id

    def test_unauthenticated(self, test_client: TestClient, db: Session):
        resp = test_client.get("/api/admin/claims/sponsors")
        assert resp.status_code == 401

    def test_non_admin_forbidden(self, test_client: TestClient, db: Session, admin_user):
        self._register_donor(test_client, DONOR_EMAIL, DONOR_DISPLAY_NAME)
        resp = test_client.get("/api/admin/claims/sponsors")
        assert resp.status_code == 403

    def test_empty(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/claims/sponsors")
        assert resp.status_code == 200
        assert resp.json() == {"sponsors": []}

    def test_distinct_donors_with_details(self, test_client: TestClient, db: Session, admin_user):
        """One entry per donor, with display name and email."""
        self._register_donor(test_client, "zed@example.com", "Zed")
        self._claim_family_as_current_donor(test_client, db)
        self._register_donor(test_client, "alice@example.com", "Alice")
        self._claim_family_as_current_donor(test_client, db)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/claims/sponsors")
        assert resp.status_code == 200
        sponsors = resp.json()["sponsors"]
        # Sorted by display name, case-insensitive
        assert [(s["display_name"], s["email"]) for s in sponsors] == [("Alice", "alice@example.com"), ("Zed", "zed@example.com")]
        assert all(isinstance(s["user_id"], int) for s in sponsors)

    def test_dedupe_per_donor(self, test_client: TestClient, db: Session, admin_user):
        """A donor with claims on several families appears once."""
        self._register_donor(test_client, DONOR_EMAIL, DONOR_DISPLAY_NAME)
        self._claim_family_as_current_donor(test_client, db)
        self._claim_family_as_current_donor(test_client, db)

        _admin_login(test_client)
        sponsors = test_client.get("/api/admin/claims/sponsors").json()["sponsors"]
        assert len(sponsors) == 1
        assert sponsors[0]["email"] == DONOR_EMAIL

    def test_cancelled_only_claims_excluded(self, test_client: TestClient, db: Session, admin_user):
        """Donors whose only claims are cancelled (soft-deleted) are excluded."""
        self._register_donor(test_client, DONOR_EMAIL, DONOR_DISPLAY_NAME)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "gifts"})
        assert resp.status_code == 201
        cancel = test_client.delete(f"/api/donor/claims/{resp.json()['id']}")
        assert cancel.status_code == 204

        _admin_login(test_client)
        sponsors = test_client.get("/api/admin/claims/sponsors").json()["sponsors"]
        assert sponsors == []

    def test_claims_on_deleted_families_excluded(self, test_client: TestClient, db: Session, admin_user):
        """A claim on a soft-deleted family doesn't make its donor a sponsor.

        The wish-list filter can't match deleted families, so such a donor
        would be a dead dropdown option.
        """
        self._register_donor(test_client, DONOR_EMAIL, DONOR_DISPLAY_NAME)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "gifts"})
        assert resp.status_code == 201
        data["family"].deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        sponsors = test_client.get("/api/admin/claims/sponsors").json()["sponsors"]
        assert sponsors == []


# =========================================================================
# Cancellation notice to staff
# =========================================================================


class TestCancellationNotice:
    """The ops mailbox hears about cancellations it didn't cause itself."""

    # Distinct from any admin address on purpose — a notice that drifted back
    # to ADMIN_EMAIL would fail these tests rather than pass quietly.
    OPS_ADDRESS = "ops@example.com"

    def _notice_rows(self, db: Session) -> list:
        from app.models import SentEmail

        return db.query(SentEmail).filter(SentEmail.recipient_email == self.OPS_ADDRESS).all()

    def _capture_notice(self, monkeypatch) -> list:
        """Capture sends instead of letting them reach the mail layer.

        Template kinds don't persist their body or subject (only freeform
        sends do), so this is the only way to check what a notice says. The
        stub sees every send in the flow — the claim confirmation included —
        so callers pick the cancellation back out by kind.
        """
        import app.mail as mail_mod

        sent: list[dict] = []

        async def _capture(to, subject, html_body, db=None, kind=None, **kwargs) -> None:
            sent.append({"to": to, "subject": subject, "body": html_body, "kind": kind})

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", self.OPS_ADDRESS)
        monkeypatch.setattr(mail_mod, "send_email", _capture)
        return sent

    def _claim_and_cancel(self, test_client: TestClient, db: Session) -> int:
        """Register a donor, claim a family as gifts, and cancel it."""
        _create_donor(test_client)
        data = _create_claimed_family(db)
        resp = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "gifts"})
        assert resp.status_code == 201, resp.text
        claim_id = resp.json()["id"]
        assert test_client.delete(f"/api/donor/claims/{claim_id}").status_code == 204
        return claim_id

    def test_donor_cancellation_notifies_staff(self, test_client: TestClient, db: Session, monkeypatch):
        """One notice to the ops address, attributed to the cancelling donor."""
        from app.models import EmailKind, EmailStatus, User

        import app.mail as mail_mod

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", self.OPS_ADDRESS)
        self._claim_and_cancel(test_client, db)

        rows = self._notice_rows(db)
        assert len(rows) == 1
        row = rows[0]
        assert row.kind == EmailKind.claim_cancellation_notice
        assert row.status == EmailStatus.sent
        # The actor is the donor's own account id — never an address (PII rule).
        assert row.user_id == db.query(User).filter(User.email == DONOR_EMAIL).one().id
        # Template kinds hold no stored body or subject.
        assert row.body_html is None
        assert row.subject is None

    def test_notice_body_names_donor_family_and_actor(self, test_client: TestClient, db: Session, monkeypatch):
        """The notice says who dropped which family, and what they committed to."""
        from app.models import EmailKind

        sent = self._capture_notice(monkeypatch)
        self._claim_and_cancel(test_client, db)

        notices = [s for s in sent if s["kind"] == EmailKind.claim_cancellation_notice]
        assert len(notices) == 1, f"expected one cancellation notice, got {[s['kind'] for s in sent]}"
        notice = notices[0]
        assert notice["to"] == self.OPS_ADDRESS
        assert notice["subject"].startswith("[Kindness Is Magic] Sponsorship cancelled — Family ")
        body = notice["body"]
        assert DONOR_DISPLAY_NAME in body  # the donor, and — as actor — who cancelled
        assert DONOR_EMAIL in body
        assert "Claimed Family" in body
        assert "(Donor)" in body
        assert "Gifts" in body
        assert "/admin/sponsorships" in body

    def test_no_notice_when_ops_email_unset(self, test_client: TestClient, db: Session, monkeypatch):
        """Unconfigured ops address: the cancellation still succeeds, silently."""
        import app.mail as mail_mod

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", "")
        self._claim_and_cancel(test_client, db)

        assert self._notice_rows(db) == []

    def test_admin_cancellation_sends_nothing(self, test_client: TestClient, db: Session, admin_user, monkeypatch):
        """An admin cancelling is the recipient learning about their own action."""
        import app.mail as mail_mod

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", self.OPS_ADDRESS)
        _create_donor(test_client)
        data = _create_claimed_family(db)
        claim_id = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "gifts"}).json()["id"]

        _admin_login(test_client)
        assert test_client.delete(f"/api/donor/claims/{claim_id}").status_code == 204
        assert self._notice_rows(db) == []

    def test_paid_claim_cancellation_never_notifies(self, test_client: TestClient, db: Session, admin_user, monkeypatch):
        """The 400-for-paid guard fires before any notice."""
        from app.models import FamilyClaim, User

        import app.mail as mail_mod

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", self.OPS_ADDRESS)
        _create_donor(test_client)
        donor_id = db.query(User).filter(User.email == DONOR_EMAIL).one().id

        # Only admins may POST a cash claim, so create it as admin and re-home
        # it to the donor — otherwise the cancel attempt would come from an
        # admin, and the admin guard would mask the paid-claim one.
        _admin_login(test_client)
        data = _create_claimed_family(db)
        claim_id = test_client.post(f"/api/families/{data['family'].id}/claim", json={"commitment_type": "cash"}).json()["id"]
        assert test_client.post(f"/api/donor/claims/{claim_id}/mark-paid", json={}).status_code == 200

        claim = db.get(FamilyClaim, claim_id)
        claim.donor_user_id = donor_id
        db.commit()

        _donor_login(test_client)
        assert test_client.delete(f"/api/donor/claims/{claim_id}").status_code == 400
        assert self._notice_rows(db) == []

    def test_soft_deleted_family_still_notifies(self, test_client: TestClient, db: Session, monkeypatch):
        """A family deleted out from under its claim still frees up."""
        import app.mail as mail_mod

        monkeypatch.setattr(mail_mod, "OPS_NOTIFICATION_EMAIL", self.OPS_ADDRESS)
        _create_donor(test_client)
        first_family = _create_claimed_family(db)["family"]
        first = test_client.post(f"/api/families/{first_family.id}/claim", json={"commitment_type": "gifts"}).json()["id"]
        second_family = _create_claimed_family(db)["family"]
        second = test_client.post(f"/api/families/{second_family.id}/claim", json={"commitment_type": "gifts"}).json()["id"]

        # Deleted after the claim exists — the claim survives, the family doesn't.
        second_family.deleted_at = datetime.now(timezone.utc)
        db.commit()

        assert test_client.delete(f"/api/donor/claims/{first}").status_code == 204
        assert test_client.delete(f"/api/donor/claims/{second}").status_code == 204
        assert len(self._notice_rows(db)) == 2


class TestCommitmentLabel:
    """The notice's commitment line — cash shows its cart price, gifts don't."""

    def test_cash_shows_amount_and_groceries(self):
        from app.mail import _format_usd, commitment_label
        from app.models import CommitmentType

        assert commitment_label(CommitmentType.cash, False) == f"Cash ({_format_usd(CASH_CLAIM_AMOUNT_USD)})"
        assert commitment_label(CommitmentType.cash, True) == (
            f"Cash ({_format_usd(CASH_CLAIM_AMOUNT_USD + CASH_CLAIM_GROCERIES_AMOUNT_USD)}, incl. groceries)"
        )

    def test_gifts_has_no_price(self):
        from app.mail import commitment_label
        from app.models import CommitmentType

        assert commitment_label(CommitmentType.gifts, False) == "Gifts"


# =========================================================================
# Reassign donor (admin only)
# =========================================================================


def _make_user(db: Session, email: str, role, **kwargs):
    from app.auth import get_password_hash
    from app.models import User

    user = User(email=email, hashed_password=get_password_hash("Passw0rd!abc"), role=role, display_name=None, **kwargs)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _make_claim(db: Session, donor_id: int, family_id: int, commitment_type, **kwargs):
    from app.models import FamilyClaim

    claim = FamilyClaim(donor_user_id=donor_id, family_id=family_id, commitment_type=commitment_type, **kwargs)
    db.add(claim)
    db.commit()
    db.refresh(claim)
    return claim


class TestReassignDonor:
    def _setup(self, db, admin_user):
        from app.models import CommitmentType, UserRole

        donor = _make_user(db, DONOR_EMAIL, UserRole.donor)
        donor2 = _make_user(db, DONOR2_EMAIL, UserRole.donor)
        fam = _create_claimed_family(db)["family"]
        claim = _make_claim(db, donor.id, fam.id, CommitmentType.gifts)
        return donor, donor2, fam, claim

    def test_admin_reassigns_gift_claim(self, test_client: TestClient, db: Session, admin_user):
        donor, donor2, fam, claim = self._setup(db, admin_user)
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id})
        assert resp.status_code == 200, resp.text
        db.refresh(claim)
        assert claim.donor_user_id == donor2.id
        listed = test_client.get("/api/admin/claims").json()["claims"][0]
        assert listed["donor_user_id"] == donor2.id

    def test_non_admin_forbidden(self, test_client: TestClient, db: Session, admin_user):
        _, donor2, _, claim = self._setup(db, admin_user)
        test_client.post(
            "/api/auth/register-donor",
            json={"display_name": "Other Donor", "email": "other@test.com", "password": "DonorPass1234!"},
        )
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id}).status_code == 403

    def test_unknown_target(self, test_client: TestClient, db: Session, admin_user):
        _, _, _, claim = self._setup(db, admin_user)
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": 99999}).status_code == 400

    def test_deleted_target(self, test_client: TestClient, db: Session, admin_user):
        _, donor2, _, claim = self._setup(db, admin_user)
        donor2.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id}).status_code == 400

    def test_ineligible_role(self, test_client: TestClient, db: Session, admin_user):
        from app.models import UserRole

        _, _, _, claim = self._setup(db, admin_user)
        family_user = _make_user(db, "family-role@test.com", UserRole.family)
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": family_user.id}).status_code == 400

    def test_cancelled_claim_404(self, test_client: TestClient, db: Session, admin_user):
        _, donor2, _, claim = self._setup(db, admin_user)
        claim.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id}).status_code == 404

    def test_same_donor_is_noop(self, test_client: TestClient, db: Session, admin_user):
        donor, _, _, claim = self._setup(db, admin_user)
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor.id}).status_code == 200
        db.refresh(claim)
        assert claim.donor_user_id == donor.id

    def test_fulfilled_claim_can_be_reassigned(self, test_client: TestClient, db: Session, admin_user):
        _, donor2, _, claim = self._setup(db, admin_user)
        claim.fulfilled_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id}).status_code == 200

    def test_reassign_logs_claim_donor_changed(self, test_client: TestClient, db: Session, admin_user, caplog):
        donor, donor2, _, claim = self._setup(db, admin_user)
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.donor_routes"):
            resp = test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor2.id})
        assert resp.status_code == 200
        events = [
            (record.claim_id, record.from_donor, record.to_donor)
            for record in caplog.records
            if getattr(record, "event", None) == "claim_donor_changed"
        ]
        assert events == [(claim.id, donor.id, donor2.id)]

    def test_same_donor_noop_logs_nothing(self, test_client: TestClient, db: Session, admin_user, caplog):
        donor, _, _, claim = self._setup(db, admin_user)
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.donor_routes"):
            resp = test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": donor.id})
        assert resp.status_code == 200
        assert [r for r in caplog.records if getattr(r, "event", None) == "claim_donor_changed"] == []

    def test_claim_capable_roles_accepted(self, test_client: TestClient, db: Session, admin_user):
        from app.models import CommitmentType, UserRole

        _admin_login(test_client)
        for role in (UserRole.admin, UserRole.referrer, UserRole.purchaser):
            target = _make_user(db, f"capable-{role.value}@test.com", role)
            claim = _make_claim(db, admin_user.id, _create_claimed_family(db)["family"].id, CommitmentType.gifts)
            resp = test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": target.id})
            assert resp.status_code == 200, (role, resp.text)
            db.refresh(claim)
            assert claim.donor_user_id == target.id

    def test_delivery_role_rejected(self, test_client: TestClient, db: Session, admin_user):
        from app.models import UserRole

        _, _, _, claim = self._setup(db, admin_user)
        delivery_user = _make_user(db, "delivery-role@test.com", UserRole.delivery)
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": delivery_user.id}).status_code == 400

    def test_cash_claim_keeps_payment_window(self, test_client: TestClient, db: Session, admin_user):
        from app.config import CASH_CLAIM_PAYMENT_HOURS
        from app.models import ClaimPaymentStatus, CommitmentType

        _, donor2, _, _ = self._setup(db, admin_user)
        created_at = datetime.now(timezone.utc) - timedelta(hours=1)
        cash = _make_claim(
            db,
            admin_user.id,
            _create_claimed_family(db)["family"].id,
            CommitmentType.cash,
            payment_status=ClaimPaymentStatus.pending,
            created_at=created_at,
        )
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/claims/{cash.id}/reassign-donor", json={"donor_user_id": donor2.id})
        assert resp.status_code == 200, resp.text
        assert datetime.fromisoformat(resp.json()["payment_expires_at"].replace("Z", "+00:00")) == created_at + timedelta(
            hours=CASH_CLAIM_PAYMENT_HOURS
        )
        db.refresh(cash)
        assert cash.created_at == created_at
        assert cash.payment_status == ClaimPaymentStatus.pending
        assert cash.paid_at is None
        assert cash.zeffy_payment_id is None

    def test_fulfilled_gift_claim_bypasses_cap(self, test_client: TestClient, db: Session, admin_user):
        from app.config import GIFT_CLAIM_CAP
        from app.models import CommitmentType, UserRole

        target = _make_user(db, DONOR2_EMAIL, UserRole.donor)
        for _ in range(GIFT_CLAIM_CAP):
            _make_claim(db, target.id, _create_claimed_family(db)["family"].id, CommitmentType.gifts)
        claim = _make_claim(db, admin_user.id, _create_claimed_family(db)["family"].id, CommitmentType.gifts)
        claim.fulfilled_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": target.id}).status_code == 200

    def test_gift_cap_applies_to_target(self, test_client: TestClient, db: Session, admin_user):
        from app.config import GIFT_CLAIM_CAP
        from app.models import CommitmentType, UserRole

        donor = _make_user(db, DONOR_EMAIL, UserRole.donor)
        target = _make_user(db, DONOR2_EMAIL, UserRole.donor)
        for _ in range(GIFT_CLAIM_CAP):
            _make_claim(db, target.id, _create_claimed_family(db)["family"].id, CommitmentType.gifts)
        claim = _make_claim(db, donor.id, _create_claimed_family(db)["family"].id, CommitmentType.gifts)
        _admin_login(test_client)
        assert test_client.post(f"/api/admin/claims/{claim.id}/reassign-donor", json={"donor_user_id": target.id}).status_code == 400
        # Cash claims have no cap.
        from app.models import ClaimPaymentStatus

        cash = _make_claim(
            db,
            donor.id,
            _create_claimed_family(db)["family"].id,
            CommitmentType.cash,
            payment_status=ClaimPaymentStatus.pending,
        )
        assert test_client.post(f"/api/admin/claims/{cash.id}/reassign-donor", json={"donor_user_id": target.id}).status_code == 200
