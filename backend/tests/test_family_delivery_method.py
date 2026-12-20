"""Tests for the family delivery method (pickup / delivery / other enum).

Covers the admin write path (create / set / change / clear / no-op), the
admin reads that carry it, the admin list filter / sort by method, the
role boundary (referrer and family neither write nor read it), and the
delivery-person surfaces that do read it.
"""

from datetime import datetime, timezone

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.models import DeliveryMethod, Family, FamilyVerificationStatus, User, UserRole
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
    @pytest.mark.parametrize("value", ["pickup", "delivery", "other"])
    def test_create_with_each_enum_value(self, test_client: TestClient, db: Session, admin_user, value):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": value})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] == value

        fam = db.query(Family).filter(Family.family_name == "Method Family").first()
        assert fam.delivery_method == DeliveryMethod(value)

    def test_create_without_delivery_method_defaults_to_none(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json=CREATE_BODY)
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_method"] is None

    @pytest.mark.parametrize("value", ["Pick-up", "Pickup", "Curbside at the church lot", "x" * 61])
    def test_invalid_value_is_rejected_on_create(self, test_client: TestClient, admin_user, value):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": value})
        assert resp.status_code == 422, resp.json()

    @pytest.mark.parametrize("value", ["Pick-up", "Pickup", "Curbside at the church lot", "x" * 61])
    def test_invalid_value_is_rejected_on_patch(self, test_client: TestClient, admin_user, family_record, value):
        _admin_login(test_client)
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": value})
        assert resp.status_code == 422, resp.json()

    def test_whitespace_only_is_rejected(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_method": "   "})
        assert resp.status_code == 422, resp.json()
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "   "})
        assert resp.status_code == 422, resp.json()

    def test_patch_sets_changes_and_clears(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "delivery"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "delivery"

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "pickup"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "pickup"

        # "" is the clear sentinel for nullable text fields
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": ""})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] is None

        db.refresh(family_record)
        assert family_record.delivery_method is None

    def test_omitted_delivery_method_is_a_noop(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)
        test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "pickup"})
        db.refresh(family_record)
        assert family_record.delivery_method == DeliveryMethod.pickup

        # An unrelated update leaves it untouched
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "Renamed Contact"})
        assert resp.status_code == 200, resp.json()
        db.refresh(family_record)
        assert family_record.delivery_method == DeliveryMethod.pickup


# =========================================================================
# Admin reads
# =========================================================================


class TestAdminReads:
    def test_detail_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = DeliveryMethod.delivery
        db.commit()

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_method"] == "delivery"

    def test_list_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = DeliveryMethod.pickup
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "pickup"

    def test_column_filter_can_request_the_field(self, test_client: TestClient, db: Session, admin_user, family_record):
        """The field is a real FamilyDetail column, so `columns=` accepts it
        (an unknown name would 422) and the trimmed row carries it."""
        family_record.delivery_method = DeliveryMethod.delivery
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"columns": "id,delivery_method", "search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "delivery"
        # Optional columns that weren't requested are trimmed away
        assert "bio" not in item

    def test_deleted_list_carries_delivery_method(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_method = DeliveryMethod.pickup
        family_record.deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_method"] == "pickup"


# =========================================================================
# Admin list filter / sort
# =========================================================================


def _method_filter_family(db: Session, name: str, method: DeliveryMethod | None) -> Family:
    fam = make_family(
        db,
        family_wish="A warm coat",
        family_name=name,
        contact_name="Filter Contact",
        phone_number="555-000-0110",
        address="5 Method Lane",
        verification_status=FamilyVerificationStatus.verified,
        delivery_method=method,
    )
    db.commit()
    return fam


class TestAdminListFilterByDeliveryMethod:
    def test_filter_by_each_value(self, test_client: TestClient, db: Session, admin_user):
        _method_filter_family(db, "Filter Pickup Family", DeliveryMethod.pickup)
        _method_filter_family(db, "Filter Delivery Family", DeliveryMethod.delivery)
        _method_filter_family(db, "Filter Other Family", DeliveryMethod.other)
        _method_filter_family(db, "Filter Unset Family", None)

        _admin_login(test_client)
        for value in ("pickup", "delivery", "other"):
            resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "delivery_method": value})
            assert resp.status_code == 200, resp.json()
            body = resp.json()
            assert body["total"] == 1
            assert body["families"][0]["delivery_method"] == value

    def test_filter_unset(self, test_client: TestClient, db: Session, admin_user):
        _method_filter_family(db, "Unset Pickup Family", DeliveryMethod.pickup)
        _method_filter_family(db, "Unset Plain Family", None)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Unset", "delivery_method": "unset"})
        assert resp.status_code == 200, resp.json()
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Unset Plain Family"
        assert body["families"][0]["delivery_method"] is None

    def test_filter_omitted_returns_all(self, test_client: TestClient, db: Session, admin_user):
        _method_filter_family(db, "Omitted Pickup Family", DeliveryMethod.pickup)
        _method_filter_family(db, "Omitted Plain Family", None)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Omitted"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["total"] == 2

    def test_invalid_value_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"delivery_method": "curbside"})
        assert resp.status_code == 422, resp.json()

    def test_deleted_list_supports_filter(self, test_client: TestClient, db: Session, admin_user):
        pickup = _method_filter_family(db, "Deleted Filter Pickup", DeliveryMethod.pickup)
        _method_filter_family(db, "Deleted Filter Plain", None)
        pickup.deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "Deleted Filter", "delivery_method": "pickup"})
        assert resp.status_code == 200, resp.json()
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["delivery_method"] == "pickup"

    def test_sort_is_alphabetical(self, test_client: TestClient, db: Session, admin_user):
        _method_filter_family(db, "Sort Pickup Family", DeliveryMethod.pickup)
        _method_filter_family(db, "Sort Delivery Family", DeliveryMethod.delivery)
        _method_filter_family(db, "Sort Other Family", DeliveryMethod.other)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "delivery_method"})
        assert resp.status_code == 200, resp.json()
        assert [f["delivery_method"] for f in resp.json()["families"]] == ["delivery", "other", "pickup"]

        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "-delivery_method"})
        assert resp.status_code == 200, resp.json()
        assert [f["delivery_method"] for f in resp.json()["families"]] == ["pickup", "other", "delivery"]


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
                "delivery_method": "pickup",
            },
        )
        assert resp.status_code == 201, resp.json()  # extra field is ignored, not 422
        fam = db.query(Family).filter(Family.family_name == "Referrer Method Family").first()
        assert fam.delivery_method is None

    def test_referrer_update_ignores_delivery_method(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        fam = referrer_with_families["families"][0]

        resp = test_client.patch(f"/api/referrer/families/{fam.id}", json={"delivery_method": "pickup"})
        assert resp.status_code == 200, resp.json()
        db.refresh(fam)
        assert fam.delivery_method is None

    def test_family_self_update_ignores_delivery_method(self, test_client: TestClient, db: Session, family_user, family_record):
        login_as(test_client, "family@test.com", "FamPass1234!")

        resp = test_client.patch("/api/family/me", json={"delivery_method": "pickup"})
        assert resp.status_code == 200, resp.json()
        # The family self-service schema has no such field: not written, not echoed
        assert "delivery_method" not in resp.json()
        db.refresh(family_record)
        assert family_record.delivery_method is None

    def test_referrer_never_sees_the_value(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        """Referrer routes share FamilyDetail but never opt in — the key is
        present and null, the value never leaves the admin endpoints."""
        fam = referrer_with_families["families"][0]
        fam.delivery_method = DeliveryMethod.pickup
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
            delivery_method=DeliveryMethod.pickup,
        )
        db.commit()

        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.get("/api/delivery/families")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["id"] == fam.id)
        assert item["delivery_method"] == "pickup"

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
            delivery_method=DeliveryMethod.delivery,
        )
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/delivery-slips")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["family_name"] == "Slip Method Family")
        assert item["delivery_method"] == "delivery"


# =========================================================================
# Batch set
# =========================================================================


@pytest.fixture()
def families_for_batch(db: Session, referrer_record):
    """Three verified families, one already set to pickup."""
    families = [
        make_family(
            db,
            referrer_id=referrer_record.id,
            family_name=f"Batch Method Family {i}",
            family_wish="A blanket",
            contact_name="Test Contact",
            phone_number=f"555-400-200{i}",
            verification_status=FamilyVerificationStatus.verified,
        )
        for i in range(3)
    ]
    families[0].delivery_method = DeliveryMethod.pickup
    db.commit()
    for fam in families:
        db.refresh(fam)
    return families


def _method_events(caplog):
    return [
        (record.family_id, record.from_delivery_method, record.to_delivery_method)
        for record in caplog.records
        if getattr(record, "event", None) == "family_delivery_method_changed"
    ]


class TestBatchSetDeliveryMethod:
    @pytest.mark.parametrize("value", ["pickup", "delivery", "other"])
    def test_sets_each_enum_value_on_all(self, test_client: TestClient, admin_user, families_for_batch, value):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_method": value},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            detail = test_client.get(f"/api/admin/families/{fam.id}")
            assert detail.json()["delivery_method"] == value

    def test_null_clears_all(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_method": None},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            assert test_client.get(f"/api/admin/families/{fam.id}").json()["delivery_method"] is None

    def test_dedupes_repeated_ids(self, test_client: TestClient, admin_user, families_for_batch):
        fam = families_for_batch[1]
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [fam.id, fam.id, fam.id], "delivery_method": "other"},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 1}

    def test_empty_family_ids_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [], "delivery_method": "pickup"},
        )
        assert resp.status_code == 422

    def test_invalid_method_422(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [families_for_batch[0].id], "delivery_method": "curbside"},
        )
        assert resp.status_code == 422

    def test_missing_method_422(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [families_for_batch[0].id]},
        )
        assert resp.status_code == 422

    def test_rejects_unknown_id_and_writes_nothing(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [families_for_batch[1].id, 999_999], "delivery_method": "delivery"},
        )
        assert resp.status_code == 400
        assert test_client.get(f"/api/admin/families/{families_for_batch[1].id}").json()["delivery_method"] is None

    def test_rejects_deleted_family(self, test_client: TestClient, db: Session, admin_user, families_for_batch):
        deleted = families_for_batch[0]
        deleted.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [deleted.id], "delivery_method": "delivery"},
        )
        assert resp.status_code == 400

    def test_non_admin_403(self, test_client: TestClient, referrer_user, families_for_batch):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-method",
            json={"family_ids": [families_for_batch[0].id], "delivery_method": "delivery"},
        )
        assert resp.status_code == 403

    def test_noop_counts_but_logs_nothing(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-delivery-method",
                json={"family_ids": [families_for_batch[0].id], "delivery_method": "pickup"},
            )
        assert resp.status_code == 200
        assert resp.json() == {"updated_count": 1}
        assert _method_events(caplog) == []

    def test_logs_one_line_per_changed_family(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-delivery-method",
                json={"family_ids": [f.id for f in families_for_batch], "delivery_method": "delivery"},
            )
        assert resp.status_code == 200
        assert _method_events(caplog) == [
            (families_for_batch[0].id, "pickup", "delivery"),
            (families_for_batch[1].id, None, "delivery"),
            (families_for_batch[2].id, None, "delivery"),
        ]

    def test_list_sends_delivery_method_regardless_of_columns(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families?columns=id,family_name")
        assert resp.status_code == 200, resp.json()
        row = next(f for f in resp.json()["families"] if f["id"] == families_for_batch[0].id)
        assert row["delivery_method"] == "pickup"

    def test_patch_set_and_clear_log_transitions(self, test_client: TestClient, admin_user, family_record, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": "pickup"})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_method": ""})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "No Method Change"})
        assert _method_events(caplog) == [
            (family_record.id, None, "pickup"),
            (family_record.id, "pickup", None),
        ]
