"""Tests for the family delivery method (free-text handoff note).

Covers the admin write path (create / set / change / clear / no-op), the
admin reads that carry it, the role boundary (referrer and family neither
write nor read it), and the delivery-person surfaces that do read it.
"""

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.models import Family, FamilyVerificationStatus, User, UserRole
from tests.conftest import login_as, make_family

ADMIN_EMAIL = "admin@test.com"
ADMIN_PASSWORD = "AdminPass123!"
DELIVERY_EMAIL = "delivery@test.com"
DELIVERY_PASSWORD = "DelPass1234!"

CREATE_BODY = {
    "family_name": "Method Family",
    "family_wish": "A warm coat",
    "contact_name": "Method Contact",
    "address": "1 Method Lane",
    "phone_number": "555-000-0100",
}


def _admin_login(client: TestClient) -> None:
    login_as(client, ADMIN_EMAIL, ADMIN_PASSWORD)


@pytest.fixture()
def delivery_user(db: Session) -> User:
    """Create a delivery-role User."""
    user = User(
        email=DELIVERY_EMAIL,
        hashed_password=get_password_hash(DELIVERY_PASSWORD),
        role=UserRole.delivery,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# =========================================================================
# Admin write path
# =========================================================================


class TestAdminWritePath:
    def test_create_with_delivery_method(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": "Pick-up"})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] == "Pick-up"

        fam = db.query(Family).filter(Family.family_name == "Method Family").first()
        assert fam.delivery_method == "Pick-up"

    def test_create_without_delivery_method_defaults_to_none(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json=CREATE_BODY)
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] is None

    def test_admin_accepts_a_custom_value(self, test_client: TestClient, db: Session, admin_user):
        """Free text is the point — anything short enough is stored as typed."""
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": "Curbside at the church lot"})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] == "Curbside at the church lot"

    def test_over_length_value_is_rejected(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": "x" * 61})
        assert resp.status_code == 422, resp.json()

    def test_over_length_value_is_rejected_on_patch(self, test_client: TestClient, admin_user, family_record):
        """The PATCH path caps the length in its own validator (clearable_text),
        not the create schema's field constraint."""
        _admin_login(test_client)
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "x" * 61})
        assert resp.status_code == 422, resp.json()

    def test_whitespace_only_is_stored_as_null(self, test_client: TestClient, db: Session, admin_user, family_record):
        """No value means NULL on both write paths — whitespace-only input
        sanitizes to an empty string and must not land in the column as one."""
        _admin_login(test_client)

        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": "   "})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] is None
        fam = db.query(Family).filter(Family.family_name == "Method Family").first()
        assert fam.delivery_method is None

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "Pick-up"})
        assert resp.status_code == 200, resp.json()
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "   "})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] is None
        db.refresh(family_record)
        assert family_record.delivery_method is None

    def test_patch_sets_changes_and_clears(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "Delivery"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "Delivery"

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "Pick-up"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "Pick-up"

        # "" is the clear sentinel for nullable text fields
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": ""})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] is None

        db.refresh(family_record)
        assert family_record.delivery_method is None

    def test_omitted_delivery_method_is_a_noop(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)
        test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "Pick-up"})
        db.refresh(family_record)
        assert family_record.delivery_method == "Pick-up"

        # An unrelated update leaves it untouched
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "Renamed Contact"})
        assert resp.status_code == 200, resp.json()
        db.refresh(family_record)
        assert family_record.delivery_method == "Pick-up"


# =========================================================================
# Admin reads
# =========================================================================


class TestAdminReads:
    def test_detail_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = "Delivery"
        db.commit()

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "Delivery"

    def test_list_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = "Pick-up"
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "Pick-up"

    def test_column_filter_can_request_the_field(self, test_client: TestClient, db: Session, admin_user, family_record):
        """The field is a real FamilyDetail column, so `columns=` accepts it
        (an unknown name would 422) and the trimmed row carries it."""
        family_record.delivery_method = "Delivery"
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"columns": "id,delivery_method", "search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "Delivery"
        # Optional columns that weren't requested are trimmed away
        assert "bio" not in item

    def test_deleted_list_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = "Pick-up"
        family_record.deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "Pick-up"


# =========================================================================
# Role boundary — referrer and family neither write nor read it
# =========================================================================


class TestRoleBoundary:
    def test_referrer_create_ignores_delivery_method(self, test_client: TestClient, db: Session, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(
            "/api/referrer/families",
            json={
                "family_name": "Referrer Method Family",
                "family_wish": "A warm coat",
                "contact_name": "Ref Method Contact",
                "address": "2 Method Lane",
                "phone_number": "555-000-0101",
                "delivery_method": "Pick-up",
            },
        )
        assert resp.status_code == 201, resp.json()  # extra field is ignored, not 422
        fam = db.query(Family).filter(Family.family_name == "Referrer Method Family").first()
        assert fam.delivery_method is None

    def test_referrer_update_ignores_delivery_method(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        fam = referrer_with_families["families"][0]

        resp = test_client.patch(f"/api/referrer/families/{fam.id}", json={"delivery_method": "Pick-up"})
        assert resp.status_code == 200, resp.json()
        db.refresh(fam)
        assert fam.delivery_method is None

    def test_family_self_update_ignores_delivery_method(self, test_client: TestClient, db: Session, family_user, family_record):
        login_as(test_client, "family@test.com", "FamPass1234!")

        resp = test_client.patch("/api/family/me", json={"delivery_method": "Pick-up"})
        assert resp.status_code == 200, resp.json()
        # The family self-service schema has no such field: not written, not echoed
        assert "delivery_method" not in resp.json()
        db.refresh(family_record)
        assert family_record.delivery_method is None

    def test_referrer_never_sees_the_value(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        """Referrer routes share FamilyDetail but never opt in — the key is
        present and null, the value never leaves the admin endpoints."""
        fam = referrer_with_families["families"][0]
        fam.delivery_method = "Pick-up"
        db.commit()

        login_as(test_client, "referrer@test.com", "RefPass1234!")

        detail = test_client.get(f"/api/referrer/families/{fam.id}")
        assert detail.status_code == 200, detail.json()
        assert detail.json()["delivery_method"] is None

        listing = test_client.get("/api/referrer/families")
        assert listing.status_code == 200, listing.json()
        item = next(f for f in listing.json()["families"] if f["id"] == fam.id)
        assert item["delivery_method"] is None

    def test_family_self_service_has_no_delivery_method_key(self, test_client: TestClient, family_user):
        """Family self-service is byte-identical: the key is absent, not null."""
        login_as(test_client, "family@test.com", "FamPass1234!")
        resp = test_client.get("/api/family/me")
        assert resp.status_code == 200, resp.json()
        assert "delivery_method" not in resp.json()


# =========================================================================
# Delivery-person surfaces
# =========================================================================


class TestDeliveryReads:
    def test_assigned_families_list_carries_delivery_method(self, test_client: TestClient, db: Session, delivery_user, referrer_record):
        fam = make_family(
            db,
            referrer_id=referrer_record.id,
            family_name="Delivery Method Family",
            family_wish="A warm coat",
            contact_name="Delivery Contact",
            phone_number="555-000-0102",
            address="3 Method Lane",
            verification_status=FamilyVerificationStatus.verified,
            delivery_user_id=delivery_user.id,
            delivery_method="Pick-up",
        )
        db.commit()

        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.get("/api/delivery/families")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["id"] == fam.id)
        assert item["delivery_method"] == "Pick-up"

    def test_admin_delivery_slips_carry_delivery_method(self, test_client: TestClient, db: Session, admin_user, delivery_user):
        make_family(
            db,
            family_name="Slip Method Family",
            family_wish="A warm coat",
            contact_name="Slip Contact",
            phone_number="555-000-0103",
            address="4 Method Lane",
            verification_status=FamilyVerificationStatus.verified,
            delivery_user_id=delivery_user.id,
            delivery_method="Delivery",
        )
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/delivery-slips")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["family_name"] == "Slip Method Family")
        assert item["delivery_method"] == "Delivery"
