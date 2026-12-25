"""Tests for the family hand-off timestamp (``handed_off_at``).

Covers the admin write path (create / set / change / clear / no-op), admin
reads, the role boundary (referrer and family neither write nor read it),
and the delivery-capable write path (now default, backdate, clear, scoping).
"""

import logging
from datetime import datetime, timedelta, timezone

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
    "family_name": "Handed Off Family",
    "family_wish": "A warm coat",
    "contact_name": "Handed Off Contact",
    "address": "1 Handed Off Lane",
    "phone_number": "555-000-0300",
}
HANDOFF = "2026-12-15T14:30:00Z"
HANDOFF_ISO = "2026-12-15T14:30:00+00:00"  # audit logs use datetime.isoformat()


def _admin_login(client: TestClient) -> None:
    login_as(client, ADMIN_EMAIL, ADMIN_PASSWORD)


@pytest.fixture()
def delivery_user(db: Session) -> User:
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


@pytest.fixture()
def assigned_family(db: Session, delivery_user: User, referrer_record) -> Family:
    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Assigned Handed Off Family",
        family_wish="A warm coat",
        contact_name="Assigned Contact",
        phone_number="555-000-0301",
        address="2 Handed Off Lane",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    db.commit()
    db.refresh(fam)
    return fam


def _handoff_events(caplog):
    return [
        (record.family_id, record.from_handed_off_at, record.to_handed_off_at)
        for record in caplog.records
        if getattr(record, "event", None) == "family_handed_off_changed"
    ]


class TestAdminWritePath:
    def test_create_with_handed_off_at(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json={**CREATE_BODY, "handed_off_at": HANDOFF})
        assert resp.status_code == 201, resp.json()
        assert resp.json()["handed_off_at"] == HANDOFF
        fam = db.query(Family).filter(Family.family_name == "Handed Off Family").first()
        assert fam.handed_off_at == datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)

    def test_create_without_handed_off_at_defaults_to_none(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families", json=CREATE_BODY)
        assert resp.status_code == 201, resp.json()
        assert resp.json()["handed_off_at"] is None

    def test_invalid_handed_off_at_is_rejected(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        assert test_client.post("/api/admin/families", json={**CREATE_BODY, "handed_off_at": "2026-13-15T14:30:00Z"}).status_code == 422
        assert test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": "tomorrow"}).status_code == 422

    def test_patch_sets_changes_and_clears(self, test_client: TestClient, db: Session, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": HANDOFF})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] == HANDOFF

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": "2026-12-16T09:00:00Z"})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] == "2026-12-16T09:00:00Z"

        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": ""})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] is None
        db.refresh(family_record)
        assert family_record.handed_off_at is None

    def test_omitted_handed_off_at_is_a_noop(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.patch(f"/api/admin/families/{family_record.id}", json={"contact_name": "Renamed Contact"})
        assert resp.status_code == 200, resp.json()
        db.refresh(family_record)
        assert family_record.handed_off_at == datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)


class TestAdminReads:
    def test_detail_and_list_carry_handed_off_at(self, test_client: TestClient, db: Session, admin_user, family_record):
        family_record.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.get(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] == HANDOFF

        resp = test_client.get("/api/admin/families", params={"search_name": "TestFamily"})
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["handed_off_at"] == HANDOFF

    def test_list_returns_handed_off_at_even_when_column_not_requested(
        self, test_client: TestClient, db: Session, admin_user, family_record
    ):
        family_record.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "TestFamily", "columns": "display_id,family_name"})
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json()["families"] if f["id"] == family_record.id)
        assert item["handed_off_at"] == HANDOFF

    def test_sort_by_handed_off_at(self, test_client: TestClient, db: Session, admin_user):
        late = make_family(
            db,
            family_name="Sort Late Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0310",
            verification_status=FamilyVerificationStatus.verified,
            handed_off_at=datetime(2026, 12, 17, tzinfo=timezone.utc),
        )
        early = make_family(
            db,
            family_name="Sort Early Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0311",
            verification_status=FamilyVerificationStatus.verified,
            handed_off_at=datetime(2026, 12, 14, tzinfo=timezone.utc),
        )
        db.commit()
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "handed_off_at"})
        assert [f["id"] for f in resp.json()["families"]] == [early.id, late.id]
        resp = test_client.get("/api/admin/families", params={"search_name": "Sort", "sort": "-handed_off_at"})
        assert [f["id"] for f in resp.json()["families"]] == [late.id, early.id]


class TestAdminListHandedOffFilters:
    def _seed(self, db: Session):
        # 14:30Z is 06:30 Pacific — inside the 2026-12-15 Pacific day.
        stamped = make_family(
            db,
            family_name="Filter Stamped Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0320",
            verification_status=FamilyVerificationStatus.verified,
            handed_off_at=datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc),
        )
        unstamped = make_family(
            db,
            family_name="Filter Unstamped Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0321",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.commit()
        return stamped, unstamped

    def test_handed_off_boolean_true_and_false(self, test_client: TestClient, db: Session, admin_user):
        stamped, unstamped = self._seed(db)
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "handed_off": "true"})
        assert [f["id"] for f in resp.json()["families"]] == [stamped.id]
        resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "handed_off": "false"})
        assert [f["id"] for f in resp.json()["families"]] == [unstamped.id]
        resp = test_client.get("/api/admin/families", params={"search_name": "Filter"})
        assert {f["id"] for f in resp.json()["families"]} == {stamped.id, unstamped.id}

    def test_handed_off_at_date_range_uses_pacific_days(self, test_client: TestClient, db: Session, admin_user):
        stamped, _ = self._seed(db)
        # 07:30Z on 2026-12-15 is 23:30 Pacific on 2026-12-14 — the two stamps
        # share a UTC day but fall on different Pacific days.
        pacific_prev_day = make_family(
            db,
            family_name="Filter Pacific Previous Day Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0322",
            verification_status=FamilyVerificationStatus.verified,
            handed_off_at=datetime(2026, 12, 15, 7, 30, tzinfo=timezone.utc),
        )
        db.commit()
        _admin_login(test_client)
        resp = test_client.get(
            "/api/admin/families", params={"search_name": "Filter", "handed_off_at_from": "2026-12-14", "handed_off_at_to": "2026-12-14"}
        )
        assert [f["id"] for f in resp.json()["families"]] == [pacific_prev_day.id]
        resp = test_client.get(
            "/api/admin/families", params={"search_name": "Filter", "handed_off_at_from": "2026-12-15", "handed_off_at_to": "2026-12-15"}
        )
        assert [f["id"] for f in resp.json()["families"]] == [stamped.id]
        resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "handed_off_at_from": "2026-12-16"})
        assert resp.json()["families"] == []
        resp = test_client.get("/api/admin/families", params={"search_name": "Filter", "handed_off_at_to": "2026-12-14"})
        assert [f["id"] for f in resp.json()["families"]] == [pacific_prev_day.id]

    def test_deleted_list_supports_handed_off_filters(self, test_client: TestClient, db: Session, admin_user):
        stamped, _ = self._seed(db)
        stamped.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/deleted", params={"handed_off": "true", "handed_off_at_from": "2026-12-15"})
        assert [f["id"] for f in resp.json()["families"]] == [stamped.id]


class TestRoleBoundary:
    def test_referrer_never_sees_the_value(self, test_client: TestClient, db: Session, referrer_user, referrer_with_families):
        fam = referrer_with_families["families"][0]
        fam.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.get(f"/api/referrer/families/{fam.id}")
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] is None
        resp = test_client.patch(f"/api/referrer/families/{fam.id}", json={"handed_off_at": "2026-12-16T09:00:00Z"})
        assert resp.status_code == 200, resp.json()
        db.refresh(fam)
        assert fam.handed_off_at == datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)

    def test_family_self_service_carries_handed_off_at(self, test_client: TestClient, family_user):
        login_as(test_client, "family@test.com", "FamPass1234!")
        resp = test_client.get("/api/family/me")
        assert resp.status_code == 200, resp.json()
        # The hand-off stamp gates the thank-you photos card, so the family
        # self-service detail carries it (admin- and delivery-set, read-only).
        assert "handed_off_at" in resp.json()


class TestDeliveryWritePath:
    def test_list_carries_handed_off_at(self, test_client: TestClient, db: Session, delivery_user, assigned_family):
        assigned_family.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.get("/api/delivery/families")
        assert resp.status_code == 200, resp.json()
        item = next(f for f in resp.json() if f["id"] == assigned_family.id)
        assert item["handed_off_at"] == HANDOFF

    def test_omitted_value_stamps_now(self, test_client: TestClient, db: Session, delivery_user, assigned_family):
        before = datetime.now(timezone.utc) - timedelta(seconds=5)
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={})
        assert resp.status_code == 200, resp.json()
        stamped = datetime.fromisoformat(resp.json()["handed_off_at"].replace("Z", "+00:00"))
        assert before <= stamped <= datetime.now(timezone.utc) + timedelta(seconds=5)
        db.refresh(assigned_family)
        assert assigned_family.handed_off_at is not None

    def test_explicit_value_backdates(self, test_client: TestClient, db: Session, delivery_user, assigned_family):
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={"handed_off_at": HANDOFF})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] == HANDOFF
        db.refresh(assigned_family)
        assert assigned_family.handed_off_at == datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)

    def test_empty_string_clears(self, test_client: TestClient, db: Session, delivery_user, assigned_family):
        assigned_family.handed_off_at = datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc)
        db.commit()
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        resp = test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={"handed_off_at": ""})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["handed_off_at"] is None
        db.refresh(assigned_family)
        assert assigned_family.handed_off_at is None

    def test_unassigned_family_is_404(self, test_client: TestClient, db: Session, delivery_user, referrer_record):
        other = make_family(
            db,
            referrer_id=referrer_record.id,
            family_name="Unassigned Handed Off",
            family_wish="A coat",
            contact_name="C",
            phone_number="555-000-0320",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.commit()
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        assert test_client.patch(f"/api/delivery/families/{other.id}", json={}).status_code == 404

    def test_deleted_family_is_404(self, test_client: TestClient, db: Session, delivery_user, assigned_family):
        assigned_family.deleted_at = datetime.now(timezone.utc)
        db.commit()
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        assert test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={}).status_code == 404

    def test_referrer_and_family_get_403(self, test_client: TestClient, referrer_user, family_user, assigned_family):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        assert test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={}).status_code == 403
        login_as(test_client, "family@test.com", "FamPass1234!")
        assert test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={}).status_code == 403

    def test_invalid_value_is_422(self, test_client: TestClient, delivery_user, assigned_family):
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        assert test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={"handed_off_at": "tomorrow"}).status_code == 422


class TestAuditLog:
    def test_admin_patch_logs_transitions_only(self, test_client: TestClient, admin_user, family_record, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": HANDOFF})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": HANDOFF})
            test_client.patch(f"/api/admin/families/{family_record.id}", json={"handed_off_at": ""})
        assert _handoff_events(caplog) == [(family_record.id, None, HANDOFF_ISO), (family_record.id, HANDOFF_ISO, None)]

    def test_delivery_patch_logs_transition(self, test_client: TestClient, delivery_user, assigned_family, caplog):
        login_as(test_client, DELIVERY_EMAIL, DELIVERY_PASSWORD)
        with caplog.at_level(logging.INFO, logger="app.delivery_routes"):
            test_client.patch(f"/api/delivery/families/{assigned_family.id}", json={"handed_off_at": HANDOFF})
        assert _handoff_events(caplog) == [(assigned_family.id, None, HANDOFF_ISO)]


@pytest.fixture()
def families_for_batch(db: Session, referrer_record):
    """Three verified families, one already handed off."""
    families = [
        make_family(
            db,
            referrer_id=referrer_record.id,
            family_name=f"Batch Handed Off Family {i}",
            family_wish="A blanket",
            contact_name="Test Contact",
            phone_number=f"555-400-300{i}",
            verification_status=FamilyVerificationStatus.verified,
        )
        for i in range(3)
    ]
    families[0].handed_off_at = datetime(2026, 12, 14, tzinfo=timezone.utc)
    db.commit()
    for fam in families:
        db.refresh(fam)
    return families


class TestBatchSetHandedOff:
    def test_sets_on_all(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [f.id for f in families_for_batch], "handed_off_at": HANDOFF},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            assert test_client.get(f"/api/admin/families/{fam.id}").json()["handed_off_at"] == HANDOFF

    def test_null_clears_all(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [f.id for f in families_for_batch], "handed_off_at": None},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 3}
        for fam in families_for_batch:
            assert test_client.get(f"/api/admin/families/{fam.id}").json()["handed_off_at"] is None

    def test_dedupes_repeated_ids(self, test_client: TestClient, admin_user, families_for_batch):
        fam = families_for_batch[1]
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [fam.id, fam.id, fam.id], "handed_off_at": HANDOFF},
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json() == {"updated_count": 1}

    def test_empty_family_ids_422(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        assert (
            test_client.post(
                "/api/admin/families/batch-set-handed-off",
                json={"family_ids": [], "handed_off_at": HANDOFF},
            ).status_code
            == 422
        )

    def test_invalid_datetime_422(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        assert (
            test_client.post(
                "/api/admin/families/batch-set-handed-off",
                json={"family_ids": [families_for_batch[0].id], "handed_off_at": "tomorrow"},
            ).status_code
            == 422
        )

    def test_missing_handed_off_at_422(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        assert (
            test_client.post(
                "/api/admin/families/batch-set-handed-off",
                json={"family_ids": [families_for_batch[0].id]},
            ).status_code
            == 422
        )

    def test_rejects_unknown_id_and_writes_nothing(self, test_client: TestClient, admin_user, families_for_batch):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [families_for_batch[1].id, 999_999], "handed_off_at": HANDOFF},
        )
        assert resp.status_code == 400
        assert test_client.get(f"/api/admin/families/{families_for_batch[1].id}").json()["handed_off_at"] is None

    def test_rejects_deleted_family(self, test_client: TestClient, db: Session, admin_user, families_for_batch):
        deleted = families_for_batch[0]
        deleted.deleted_at = datetime.now(timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [deleted.id], "handed_off_at": HANDOFF},
        )
        assert resp.status_code == 400

    def test_non_admin_403(self, test_client: TestClient, referrer_user, families_for_batch):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        resp = test_client.post(
            "/api/admin/families/batch-set-handed-off",
            json={"family_ids": [families_for_batch[0].id], "handed_off_at": HANDOFF},
        )
        assert resp.status_code == 403

    def test_noop_counts_but_logs_nothing(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-handed-off",
                json={"family_ids": [families_for_batch[0].id], "handed_off_at": "2026-12-14T00:00:00Z"},
            )
        assert resp.status_code == 200
        assert resp.json() == {"updated_count": 1}
        assert _handoff_events(caplog) == []

    def test_logs_one_line_per_changed_family(self, test_client: TestClient, admin_user, families_for_batch, caplog):
        _admin_login(test_client)
        with caplog.at_level(logging.INFO, logger="app.admin_families"):
            resp = test_client.post(
                "/api/admin/families/batch-set-handed-off",
                json={"family_ids": [f.id for f in families_for_batch], "handed_off_at": HANDOFF},
            )
        assert resp.status_code == 200
        assert _handoff_events(caplog) == [
            (families_for_batch[0].id, "2026-12-14T00:00:00+00:00", HANDOFF_ISO),
            (families_for_batch[1].id, None, HANDOFF_ISO),
            (families_for_batch[2].id, None, HANDOFF_ISO),
        ]
