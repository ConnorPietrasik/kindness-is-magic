"""Tests for the family delivery schedule (delivery_date / delivery_time).

Covers the admin write path (create / set / change / clear / no-op), the
admin reads that carry it, the role boundary (referrer and family neither
write nor read it), and the delivery-person surfaces that do read it.
"""

import logging
from datetime import date, datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import get_password_hash
from app.models import Family, FamilyVerificationStatus, DeliveryTime, User, UserRole
from tests.conftest import login_as, make_family

ADMIN_EMAIL = "admin@test.com"
ADMIN_PASSWORD = "AdminPass123!"
DELIVERY_EMAIL = "delivery@test.com"
DELIVERY_PASSWORD = "DelPass1234!"

CREATE_BODY = {
    "family_name": "Delivery Family",
    "family_wish": "A warm coat",
    "contact_name": "Delivery Contact",
    "address": "1 Delivery Lane",
    "phone_number": "555-000-0200",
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
    @pytest.mark.parametrize("value", ["morning", "afternoon", "evening"])
    def test_create_with_each_time_value(self, test_client: TestClient, db: Session, admin_user, value):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_date": "2026-12-15", "delivery_time": value})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_date"] == "2026-12-15"
        assert resp.json()["delivery_time"] == value

        fam = db.query(Family).filter(Family.family_name == "Delivery Family").first()
        assert fam.delivery_date == date(2026, 12, 15)
        assert fam.delivery_time == DeliveryTime(value)

    def test_create_without_schedule_defaults_to_none(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json=CREATE_BODY)
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_date"] is None
        assert resp.json()["delivery_time"] is None

    def test_create_with_only_one_field_set(self, test_client: TestClient, db: Session, admin_user):
        """The two fields are independent — either may be set alone."""
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_date": "2026-12-15"})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_date"] == "2026-12-15"
        assert resp.json()["delivery_time"] is None

        resp = test_client.post(
            "/api/admin/families",
            json={**CREATE_BODY, "family_name": "Delivery Time Only", "delivery_time": "evening"},
        )
        assert resp.status_code == 201, resp.json()
        assert resp.json()["delivery_date"] is None
        assert resp.json()["delivery_time"] == "evening"

    @pytest.mark.parametrize("value", ["noon", "Morning", "MORNING", "10:00", 5])
    def test_invalid_time_is_rejected(self, test_client: TestClient, admin_user, family_record, value):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_time": value})
        assert resp.status_code == 422, resp.json()
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_time": value})
        assert resp.status_code == 422, resp.json()

    @pytest.mark.parametrize("value", ["2026-13-01", "15/12/2026", "2026-12-15T09:00:00Z", "tomorrow", 20261215])
    def test_invalid_date_is_rejected(self, test_client: TestClient, admin_user, family_record, value):
        """A datetime string is rejected too — the column is a plain date."""
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "delivery_date": value})
        assert resp.status_code == 422, resp.json()
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": value})
        assert resp.status_code == 422, resp.json()

    def test_patch_sets_changes_and_clears(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)

        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}", json={"delivery_date": "2026-12-15", "delivery_time": "morning"}
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_date"] == "2026-12-15"
        assert resp.json()["delivery_time"] == "morning"

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_time": "evening"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_time"] == "evening"
        # A send naming only one field leaves the other alone.
        assert resp.json()["delivery_date"] == "2026-12-15"

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": "", "delivery_time": ""})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_date"] is None
        assert resp.json()["delivery_time"] is None

        db.refresh(family_record)
        assert family_record.delivery_date is None
        assert family_record.delivery_time is None

    def test_omitted_schedule_is_a_noop(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)
        test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": "2026-12-15", "delivery_time": "afternoon"})
        db.refresh(family_record)
        assert family_record.delivery_date == date(2026, 12, 15)
        assert family_record.delivery_time == DeliveryTime.afternoon

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "Renamed Contact"})
        assert resp.status_code == 200, resp.json()
        db.refresh(family_record)
        assert family_record.delivery_date == date(2026, 12, 15)
        assert family_record.delivery_time == DeliveryTime.afternoon


# =========================================================================
# Admin reads
# =========================================================================


class TestAdminReads:
    def test_detail_carries_schedule(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.evening
        db.commit()

        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 200, resp.json()
        assert resp.json()["delivery_date"] == "2026-12-15"
        assert resp.json()["delivery_time"] == "evening"

    def test_list_carries_schedule(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.morning
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "morning"

    def test_column_filter_can_request_the_fields(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.afternoon
        db.commit()

        _admin_login(test_client)
        resp = test_client.get(
            "/api/admin/families",
            params={"columns": "id,delivery_date,delivery_time", "search_name": "TestFamily"},
        )
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "afternoon"
        assert "bio" not in item

    def test_list_sends_schedule_regardless_of_columns(self, test_client: TestClient, db: Session, admin_user, family_record):
        """The bulk overwrite confirm counts schedules off the list rows, so
        the fields survive column filtering (hidden by default)."""
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.morning
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"columns": "id,family_name", "search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "morning"

    def test_deleted_list_carries_schedule(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.morning
        family_record.deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "TestFamily"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "morning"


# =========================================================================
# Role boundary — referrer and family neither write nor read it
# =========================================================================


class TestRoleBoundary:
    def test_referrer_create_ignores_schedule(self, test_client: TestClient, db: Session, referrer_user):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(
            "/api/referrer/families",
            json={
                "family_name": "Referrer Delivery Family",
                "family_wish": "A warm coat",
                "contact_name": "Ref Delivery Contact",
                "address": "2 Delivery Lane",
                "phone_number": "555-000-0201",
                "delivery_date": "2026-12-15",
                "delivery_time": "morning",
            },
        )
        assert resp.status_code == 201, resp.json()  # extra fields are ignored, not 422
        fam = db.query(Family).filter(Family.family_name == "Referrer Delivery Family").first()
        assert fam.delivery_date is None
        assert fam.delivery_time is None

    def test_referrer_update_ignores_schedule(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        fam = referrer_with_families["families"][0]

        resp = test_client.patch(f"/api/referrer/families/{fam.id}", json={"delivery_date": "2026-12-15", "delivery_time": "morning"})
        assert resp.status_code == 200, resp.json()
        db.refresh(fam)
        assert fam.delivery_date is None
        assert fam.delivery_time is None

    def test_family_self_update_ignores_schedule(self, test_client: TestClient, db: Session, family_user, family_record):
        login_as(test_client, "family@test.com", "FamPass1234!")

        resp = test_client.patch("/api/family/me", json={"delivery_date": "2026-12-15", "delivery_time": "morning"})
        assert resp.status_code == 200, resp.json()
        # The family self-service schema has no such fields: not written, not echoed
        assert "delivery_date" not in resp.json()
        assert "delivery_time" not in resp.json()
        db.refresh(family_record)
        assert family_record.delivery_date is None
        assert family_record.delivery_time is None

    def test_referrer_never_sees_the_value(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        """Referrer routes share FamilyDetail but never opt in — the keys are
        present and null, the values never leave the admin endpoints."""
        fam = referrer_with_families["families"][0]
        fam.delivery_date = date(2026, 12, 15)
        fam.delivery_time = DeliveryTime.morning
        db.commit()

        login_as(test_client, "referrer@test.com", "RefPass1234!")

        detail = test_client.get(f"/api/referrer/families/{fam.id}")
        assert detail.status_code == 200, detail.json()
        assert detail.json()["delivery_date"] is None
        assert detail.json()["delivery_time"] is None

        listing = test_client.get("/api/referrer/families")
        assert listing.status_code == 200, listing.json()
        item = next(f for f in listing.json()["families"] if f["id"] == fam.id)
        assert item["delivery_date"] is None
        assert item["delivery_time"] is None

    def test_family_self_service_has_no_schedule_keys(self, test_client: TestClient, family_user):
        """Family self-service is byte-identical: the keys are absent, not null."""
        login_as(test_client, "family@test.com", "FamPass1234!")
        resp = test_client.get("/api/family/me")
        assert resp.status_code == 200, resp.json()
        assert "delivery_date" not in resp.json()
        assert "delivery_time" not in resp.json()


# =========================================================================
# Delivery-person surfaces
# =========================================================================


class TestDeliveryReads:
    def test_assigned_families_list_carries_schedule(self, test_client: TestClient, db: Session, delivery_user, referrer_record):
        fam = make_family(
            db,
            referrer_id=referrer_record.id,
            family_name="Delivery Schedule Family",
            family_wish="A warm coat",
            contact_name="Delivery Contact",
            phone_number="555-000-0202",
            address="3 Delivery Lane",
            verification_status=FamilyVerificationStatus.verified,
            delivery_user_id=delivery_user.id,
            delivery_date=date(2026, 12, 15),
            delivery_time=DeliveryTime.afternoon,
        )
        db.commit()

        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.get("/api/delivery/families")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["id"] == fam.id)
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "afternoon"

    def test_admin_delivery_slips_carry_schedule(self, test_client: TestClient, db: Session, admin_user, delivery_user):
        make_family(
            db,
            family_name="Slip Delivery Family",
            family_wish="A warm coat",
            contact_name="Slip Contact",
            phone_number="555-000-0203",
            address="4 Delivery Lane",
            verification_status=FamilyVerificationStatus.verified,
            delivery_user_id=delivery_user.id,
            delivery_date=date(2026, 12, 15),
            delivery_time=DeliveryTime.evening,
        )
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/delivery-slips")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["family_name"] == "Slip Delivery Family")
        assert item["delivery_date"] == "2026-12-15"
        assert item["delivery_time"] == "evening"


# =========================================================================
# Audit log
# =========================================================================


def _schedule_events(caplog):
    return [
        (record.family_id, record.from_delivery_date, record.to_delivery_date, record.from_delivery_time, record.to_delivery_time)
        for record in caplog.records
        if getattr(record, "event", None) == "family_delivery_schedule_changed"
    ]


class TestAuditLog:
    def test_patch_set_and_clear_log_transitions(self, test_client: TestClient, admin_user, family_record, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": "2026-12-15", "delivery_time": "morning"})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_time": "evening"})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": "", "delivery_time": ""})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "No Schedule Change"})
        assert _schedule_events(caplog) == [
            (family_record.id, None, "2026-12-15", None, "morning"),
            (family_record.id, "2026-12-15", "2026-12-15", "morning", "evening"),
            (family_record.id, "2026-12-15", None, "evening", None),
        ]

    def test_resending_current_values_logs_nothing(self, test_client: TestClient, db: Session, admin_user, family_record, caplog):
        family_record.delivery_date = date(2026, 12, 15)
        family_record.delivery_time = DeliveryTime.morning
        db.commit()
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"delivery_date": "2026-12-15", "delivery_time": "morning"})
        assert _schedule_events(caplog) == []


# =========================================================================
# Admin list filter / sort
# =========================================================================


def _schedule_filter_family(
    db: Session,
    name: str,
    delivery_date: date | None,
    delivery_time: DeliveryTime | None,
) -> Family:
    fam = make_family(
        db,
        family_wish="A warm coat",
        family_name=name,
        contact_name="Filter Contact",
        phone_number="555-000-0210",
        address="5 Delivery Lane",
        verification_status=FamilyVerificationStatus.verified,
        delivery_date=delivery_date,
        delivery_time=delivery_time,
    )
    db.commit()
    return fam


class TestAdminListFilterByDeliverySchedule:
    def test_filter_by_each_time_value(self, test_client: TestClient, db: Session, admin_user):
        _schedule_filter_family(db, "Filter Morning Family", date(2026, 12, 15), DeliveryTime.morning)
        _schedule_filter_family(db, "Filter Afternoon Family", date(2026, 12, 15), DeliveryTime.afternoon)
        _schedule_filter_family(db, "Filter Evening Family", date(2026, 12, 15), DeliveryTime.evening)
        _schedule_filter_family(db, "Filter Unset Family", date(2026, 12, 15), None)

        _admin_login(test_client)
        for value in ("morning", "afternoon", "evening"):
            resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "delivery_time": value})
            assert resp.status_code == 200, resp.json()
            body = resp.json()
            assert body["total"] == 1
            assert body["families"][0]["delivery_time"] == value

    def test_filter_time_unset(self, test_client: TestClient, db: Session, admin_user):
        _schedule_filter_family(db, "Unset Morning Family", date(2026, 12, 15), DeliveryTime.morning)
        _schedule_filter_family(db, "Unset Plain Family", date(2026, 12, 15), None)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Unset", "delivery_time": "unset"})
        assert resp.status_code == 200, resp.json()
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Unset Plain Family"
        assert body["families"][0]["delivery_time"] is None

    def test_filter_date_range_is_inclusive(self, test_client: TestClient, db: Session, admin_user):
        _schedule_filter_family(db, "Range Early Family", date(2026, 12, 14), DeliveryTime.morning)
        _schedule_filter_family(db, "Range First Family", date(2026, 12, 15), DeliveryTime.morning)
        _schedule_filter_family(db, "Range Last Family", date(2026, 12, 16), DeliveryTime.morning)
        _schedule_filter_family(db, "Range Late Family", date(2026, 12, 17), DeliveryTime.morning)
        _schedule_filter_family(db, "Range Undated Family", None, DeliveryTime.morning)

        _admin_login(test_client)
        resp = test_client.get(
            "/api/admin/families",
            params={"search_name": "Range", "delivery_date_from": "2026-12-15", "delivery_date_to": "2026-12-16"},
        )
        assert resp.status_code == 200, resp.json()
        assert [f["family_name"] for f in resp.json()["families"]] == ["Range First Family", "Range Last Family"]

        resp = test_client.get("/api/admin/families", params={"search_name": "Range", "delivery_date_from": "2026-12-16"})
        assert resp.status_code == 200, resp.json()
        assert sorted(f["family_name"] for f in resp.json()["families"]) == ["Range Last Family", "Range Late Family"]

        resp = test_client.get("/api/admin/families", params={"search_name": "Range", "delivery_date_to": "2026-12-14"})
        assert resp.status_code == 200, resp.json()
        assert [f["family_name"] for f in resp.json()["families"]] == ["Range Early Family"]

    def test_invalid_time_422_and_invalid_date_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert test_client.get("/api/admin/families", params={"delivery_time": "noon"}).status_code == 422
        assert test_client.get("/api/admin/families", params={"delivery_date_from": "2026-13-01"}).status_code == 422

    def test_deleted_list_supports_filters(self, test_client: TestClient, db: Session, admin_user):
        evening = _schedule_filter_family(db, "Deleted Evening Family", date(2026, 12, 15), DeliveryTime.evening)
        _schedule_filter_family(db, "Deleted Morning Family", date(2026, 12, 15), DeliveryTime.morning)
        evening.deleted_at = datetime.now(timezone.utc)
        db.commit()

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "Deleted", "delivery_time": "evening"})
        assert resp.status_code == 200, resp.json()
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["delivery_time"] == "evening"

        resp = test_client.get(
            "/api/admin/families/deleted",
            params={"search_name": "Deleted", "delivery_date_from": "2026-12-15", "delivery_date_to": "2026-12-15"},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json()["total"] == 1

    def test_sort_by_date(self, test_client: TestClient, db: Session, admin_user):
        _schedule_filter_family(db, "Sort Late Family", date(2026, 12, 17), DeliveryTime.morning)
        _schedule_filter_family(db, "Sort Early Family", date(2026, 12, 14), DeliveryTime.morning)
        _schedule_filter_family(db, "Sort Middle Family", date(2026, 12, 15), DeliveryTime.morning)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "delivery_date"})
        assert resp.status_code == 200, resp.json()
        assert [f["delivery_date"] for f in resp.json()["families"]] == ["2026-12-14", "2026-12-15", "2026-12-17"]

        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "-delivery_date"})
        assert resp.status_code == 200, resp.json()
        assert [f["delivery_date"] for f in resp.json()["families"]] == ["2026-12-17", "2026-12-15", "2026-12-14"]

    def test_sort_by_time_is_chronological(self, test_client: TestClient, db: Session, admin_user):
        _schedule_filter_family(db, "Sort Morning Family", date(2026, 12, 15), DeliveryTime.morning)
        _schedule_filter_family(db, "Sort Evening Family", date(2026, 12, 15), DeliveryTime.evening)
        _schedule_filter_family(db, "Sort Afternoon Family", date(2026, 12, 15), DeliveryTime.afternoon)
        _schedule_filter_family(db, "Sort Unset Family", date(2026, 12, 15), None)

        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "delivery_time"})
        assert resp.status_code == 200, resp.json()
        # Day order, not alphabetical; unset sorts last.
        assert [f["delivery_time"] for f in resp.json()["families"]] == ["morning", "afternoon", "evening", None]

        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "-delivery_time"})
        assert resp.status_code == 200, resp.json()
        assert [f["delivery_time"] for f in resp.json()["families"]] == [None, "evening", "afternoon", "morning"]


# =========================================================================
# Batch set
# =========================================================================


@pytest.fixture()
def families_for_batch(db: Session, referrer_record):
    """Three verified families, one already set to a schedule."""
    families = [
        make_family(
            db,
            referrer_id=referrer_record.id,
            family_wish="A blanket",
            family_name=f"Batch Schedule Family {i}",
            contact_name="Test Contact",
            phone_number=f"555-400-210{i}",
            verification_status=FamilyVerificationStatus.verified,
        )
        for i in range(3)
    ]
    families[0].delivery_date = date(2026, 12, 14)
    families[0].delivery_time = DeliveryTime.morning
    db.commit()
    for fam in families:
        db.refresh(fam)
    return families


class TestBatchSetDeliverySchedule:
    def test_sets_both_fields_on_all(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_date": "2026-12-15", "delivery_time": "evening"},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            detail = test_client.get(f"/api/admin/families/{fam.id}").json()
            assert detail["delivery_date"] == "2026-12-15"
            assert detail["delivery_time"] == "evening"

    def test_nulls_clear_each_field(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [families_for_batch[0].id], "delivery_date": None, "delivery_time": "afternoon"},
        )
        assert resp.status_code == 200, resp.json()
        detail = test_client.get(f"/api/admin/families/{families_for_batch[0].id}").json()
        assert detail["delivery_date"] is None
        assert detail["delivery_time"] == "afternoon"

        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_date": None, "delivery_time": None},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            detail = test_client.get(f"/api/admin/families/{fam.id}").json()
            assert detail["delivery_date"] is None
            assert detail["delivery_time"] is None

    def test_dedupes_repeated_ids(self, test_client: TestClient, admin_user, families_for_batch):
        fam = families_for_batch[1]
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [fam.id, fam.id, fam.id], "delivery_date": "2026-12-15", "delivery_time": "morning"},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 1}

    def test_validation_errors(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        base = {"family_ids": [families_for_batch[0].id], "delivery_date": "2026-12-15", "delivery_time": "morning"}
        assert test_client.post("/api/admin/families/batch-set-delivery-schedule", json={**base, "family_ids": []}).status_code == 422
        assert (
            test_client.post("/api/admin/families/batch-set-delivery-schedule", json={**base, "delivery_time": "noon"}).status_code == 422
        )
        assert (
            test_client.post("/api/admin/families/batch-set-delivery-schedule", json={**base, "delivery_date": "15/12/2026"}).status_code
            == 422
        )
        assert (
            test_client.post(
                "/api/admin/families/batch-set-delivery-schedule",
                json={"family_ids": [families_for_batch[0].id], "delivery_time": "morning"},
            ).status_code
            == 422
        )
        assert (
            test_client.post(
                "/api/admin/families/batch-set-delivery-schedule",
                json={"family_ids": [families_for_batch[0].id], "delivery_date": "2026-12-15"},
            ).status_code
            == 422
        )

    def test_rejects_unknown_id_and_writes_nothing(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [families_for_batch[1].id, 999_999], "delivery_date": "2026-12-15", "delivery_time": "evening"},
        )
        assert resp.status_code == 400
        detail = test_client.get(f"/api/admin/families/{families_for_batch[1].id}").json()
        assert detail["delivery_date"] is None
        assert detail["delivery_time"] is None

    def test_rejects_deleted_family(self, test_client: TestClient, db: Session, admin_user, families_for_batch):
        deleted = families_for_batch[0]
        deleted.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [deleted.id], "delivery_date": "2026-12-15", "delivery_time": "evening"},
        )
        assert resp.status_code == 400

    def test_non_admin_403(self, test_client: TestClient, referrer_user, families_for_batch):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(
            "/api/admin/families/batch-set-delivery-schedule",
            json={"family_ids": [families_for_batch[0].id], "delivery_date": "2026-12-15", "delivery_time": "evening"},
        )
        assert resp.status_code == 403

    def test_noop_counts_but_logs_nothing(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-delivery-schedule",
                json={"family_ids": [families_for_batch[0].id], "delivery_date": "2026-12-14", "delivery_time": "morning"},
            )
        assert resp.status_code == 200
        assert resp.json() == {"updated_count": 1}
        assert _schedule_events(caplog) == []

    def test_logs_one_line_per_changed_family(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-delivery-schedule",
                json={"family_ids": [f.id for f in families_for_batch], "delivery_date": "2026-12-15", "delivery_time": "evening"},
            )
        assert resp.status_code == 200
        assert _schedule_events(caplog) == [
            (families_for_batch[0].id, "2026-12-14", "2026-12-15", "morning", "evening"),
            (families_for_batch[1].id, None, "2026-12-15", None, "evening"),
            (families_for_batch[2].id, None, "2026-12-15", None, "evening"),
        ]
