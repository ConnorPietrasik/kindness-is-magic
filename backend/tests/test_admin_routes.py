"""Tests for admin CRUD endpoints: referrers, families, people."""

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import login_as, make_family

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _admin_login(client: TestClient) -> dict:
    """Log in as admin and return cookies (sets them on the client)."""
    return login_as(client, "admin@test.com", "AdminPass123!")


def _referrer_login(client: TestClient) -> dict:
    """Log in as a referrer user."""
    return login_as(client, "referrer@test.com", "RefPass1234!")


def _family_login(client: TestClient) -> dict:
    """Log in as a family user."""
    return login_as(client, "family@test.com", "FamPass1234!")


# =========================================================================
#  Admin — Referrers
# =========================================================================


class TestAdminListReferrers:
    def test_200_empty(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/referrers")
        assert resp.status_code == 200
        body = resp.json()
        assert "referrers" in body
        assert len(body["referrers"]) == 0
        assert body["total"] == 0
        assert body["page"] == 1
        assert body["page_size"] == 50
        assert body["total_pages"] == 0

    def test_200_with_data(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/referrers")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["referrers"]) == 1
        assert body["referrers"][0]["name"] == "Test Referrer"
        assert body["referrers"][0]["pickup_window"] is None
        assert body["total"] == 1
        assert body["total_pages"] == 1

    def test_pagination(self, test_client: TestClient, admin_user, db: Session):
        from app.models import Referrer

        _admin_login(test_client)
        # Create 5 referrers
        for i in range(5):
            r = Referrer(name=f"Referrer {i}", family_limit=10, phone_number="555-000-0000", family_invite_code=f"KFI-RF00{i}")
            db.add(r)
        db.commit()

        # Page 1, page_size=2
        resp = test_client.get("/api/admin/referrers?page=1&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["referrers"]) == 2
        assert body["total"] == 5
        assert body["page"] == 1
        assert body["page_size"] == 2
        assert body["total_pages"] == 3

        # Page 3 (last page)
        resp = test_client.get("/api/admin/referrers?page=3&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["referrers"]) == 1

        # Page beyond range returns empty
        resp = test_client.get("/api/admin/referrers?page=10&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["referrers"]) == 0


class TestAdminGetReferrer:
    def test_200_detail_with_family_count(self, test_client: TestClient, admin_user, referrer_with_families):
        _admin_login(test_client)
        ref = referrer_with_families["referrer"]
        resp = test_client.get(f"/api/admin/referrers/{ref.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == ref.id
        assert body["name"] == "Test Referrer"
        assert body["family_count"] == 2

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/referrers/99999")
        assert resp.status_code == 404


class TestAdminCreateReferrer:
    def test_201_success(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/referrers",
            json={
                "name": "New Referrer",
                "family_limit": 5,
                "phone_number": "555-123-1234",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["name"] == "New Referrer"
        assert body["family_limit"] == 5
        assert body["phone_number"] == "555-123-1234"
        assert body["pickup_window"] is None
        assert body["family_count"] == 0
        assert body["approval_status"] == "approved"
        assert body["approved_by_admin_name"] is not None
        assert body["approved_at"] is not None

    def test_201_with_pickup_window(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/referrers",
            json={
                "name": "New Referrer",
                "family_limit": 5,
                "phone_number": "555-123-1234",
                "pickup_window": "2025-08-15T10:30:00Z",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["pickup_window"] == "2025-08-15T10:30:00Z"


class TestAdminUpdateReferrer:
    def test_200_partial_update(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"name": "Updated Name"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["name"] == "Updated Name"
        assert body["phone_number"] == "555-000-0001"  # unchanged

    def test_200_full_update(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={
                "name": "Fully Updated",
                "family_limit": 20,
                "phone_number": "999-000-0000",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["name"] == "Fully Updated"
        assert body["family_limit"] == 20
        assert body["phone_number"] == "999-000-0000"

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.patch(
            "/api/admin/referrers/99999",
            json={"name": "Nope"},
        )
        assert resp.status_code == 404

    def test_200_update_pickup_window(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"pickup_window": "2025-09-01T14:00:00Z"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["pickup_window"] == "2025-09-01T14:00:00Z"

    def test_200_update_pickup_window_to_null_is_noop(self, test_client: TestClient, admin_user, referrer_record, db: Session):
        """Sending null for pickup_window is a no-op (per partial_update convention)."""
        referrer_record.pickup_window = datetime(2025, 8, 15, 10, 30, 0, tzinfo=timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"pickup_window": None},
        )
        assert resp.status_code == 200
        body = resp.json()
        # null means no-op, so the value should be preserved
        assert body["pickup_window"] == "2025-08-15T10:30:00Z"

    def test_200_clear_pickup_window_with_empty_string(self, test_client: TestClient, admin_user, referrer_record, db: Session):
        """Sending empty string for pickup_window clears it to null."""
        referrer_record.pickup_window = datetime(2025, 8, 15, 10, 30, 0, tzinfo=timezone.utc)
        db.commit()
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"pickup_window": ""},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["pickup_window"] is None

    def test_422_invalid_pickup_window(self, test_client: TestClient, admin_user, referrer_record):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"pickup_window": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_422_pickup_window_junk_type(self, test_client: TestClient, admin_user, referrer_record):
        """Non-string junk is rejected with 422 (previously slipped through to the DB)."""
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/referrers/{referrer_record.id}",
            json={"pickup_window": [1]},
        )
        assert resp.status_code == 422


class TestAdminDeleteReferrer:
    def test_204_success(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/referrers/{referrer_record.id}")
        assert resp.status_code == 204

    def test_soft_delete_does_not_reassign_families(self, test_client: TestClient, admin_user, referrer_with_families, db: Session):
        from app.models import Family

        _admin_login(test_client)
        ref = referrer_with_families["referrer"]
        families = referrer_with_families["families"]

        # Before delete, families point to the referrer
        for f in families:
            db.refresh(f)
            assert f.referrer_id == ref.id

        resp = test_client.delete(f"/api/admin/referrers/{ref.id}")
        assert resp.status_code == 204

        # Referrer is soft-deleted
        db.refresh(ref)
        assert ref.deleted_at is not None

        # Families keep their referrer_id (no cascade reassignment)
        for fid in [f.id for f in families]:
            f = db.get(Family, fid)
            assert f.referrer_id == ref.id

    def test_soft_delete_does_not_null_user_referrer_id(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        _admin_login(test_client)
        ref_id = referrer_user.referrer_id

        # Before delete
        db.refresh(referrer_user)
        assert referrer_user.referrer_id == ref_id

        resp = test_client.delete(f"/api/admin/referrers/{ref_id}")
        assert resp.status_code == 204

        # User keeps their referrer_id (no cascade nulling)
        db.refresh(referrer_user)
        assert referrer_user.referrer_id == ref_id

    def test_soft_delete_disables_referrer_user(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        # Referrer user can log in before the delete
        pre = test_client.post("/api/auth/login", json={"email": referrer_user.email, "password": "RefPass1234!"})
        assert pre.status_code == 200

        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/referrers/{referrer_user.referrer_id}")
        assert resp.status_code == 204

        # Linked user is soft-deleted (referrer_id still kept — no nulling)
        db.refresh(referrer_user)
        assert referrer_user.deleted_at is not None
        assert referrer_user.referrer_id is not None

        # Login is now blocked as for any disabled account
        post = test_client.post("/api/auth/login", json={"email": referrer_user.email, "password": "RefPass1234!"})
        assert post.status_code == 403

    def test_soft_delete_unassigns_wishes_of_referrer_user(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        from app.models import Wish, WishType

        # A wish assigned to the referrer user must not outlive the disable
        fam = make_family(
            db,
            "A blanket",
            family_name="Cascade Fam",
            contact_name="Cascade",
            referrer_id=referrer_user.referrer_id,
        )
        wish = Wish(family_id=fam.id, type=WishType.practical, description="A coat", assigned_to_id=referrer_user.id)
        db.add(wish)
        db.commit()
        db.refresh(wish)
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/referrers/{referrer_user.referrer_id}")
        assert resp.status_code == 204

        db.refresh(wish)
        assert wish.assigned_to_id is None

    def test_restore_reenables_referrer_user(self, test_client: TestClient, admin_user, referrer_user, db: Session):
        _admin_login(test_client)
        ref_id = referrer_user.referrer_id
        assert test_client.delete(f"/api/admin/referrers/{ref_id}").status_code == 204

        resp = test_client.post(f"/api/admin/referrers/{ref_id}/restore")
        assert resp.status_code == 200

        # Linked user is back and can log in again
        db.refresh(referrer_user)
        assert referrer_user.deleted_at is None
        post = test_client.post("/api/auth/login", json={"email": referrer_user.email, "password": "RefPass1234!"})
        assert post.status_code == 200

    def test_soft_delete_revokes_referrer_user_sessions_restore_does_not_revive(
        self, test_client: TestClient, admin_user, referrer_user, db: Session
    ):
        """Deleting a referrer kills the linked user's sessions; restoring does not revive them."""
        from app.models import RefreshToken

        # Referrer user has an active session
        pre = test_client.post("/api/auth/login", json={"email": referrer_user.email, "password": "RefPass1234!"})
        assert pre.status_code == 200
        refresh_before = test_client.cookies.get("refresh_token")
        assert refresh_before is not None

        # Admin deletes the referrer (cascades to disabling the linked user)
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/referrers/{referrer_user.referrer_id}")
        assert resp.status_code == 204

        # All of the disabled user's refresh tokens are gone
        assert db.query(RefreshToken).filter(RefreshToken.user_id == referrer_user.id).count() == 0

        # While deleted, the pre-delete token 401s
        test_client.cookies.delete("refresh_token")
        test_client.cookies.set("refresh_token", refresh_before)
        resp = test_client.post("/api/auth/refresh")
        assert resp.status_code == 401

        # Admin restores the referrer (which restores the linked user)
        test_client.cookies.clear()
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/referrers/{referrer_user.referrer_id}/restore")
        assert resp.status_code == 200

        # The pre-delete token must still be dead after restore —
        # the user has to re-authenticate.
        test_client.cookies.delete("refresh_token")
        test_client.cookies.set("refresh_token", refresh_before)
        resp = test_client.post("/api/auth/refresh")
        assert resp.status_code == 401
        assert "session has ended" in resp.json()["detail"].lower()

    def test_200_restore_soft_deleted_referrer(self, test_client: TestClient, admin_user, referrer_record, db: Session):
        _admin_login(test_client)
        # Soft-delete the referrer
        referrer_record.deleted_at = datetime.now(timezone.utc)
        db.commit()
        # Restore it via POST /restore
        resp = test_client.post(f"/api/admin/referrers/{referrer_record.id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None

    def test_400_restore_referrer_not_deleted(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/referrers/{referrer_record.id}/restore")
        assert resp.status_code == 400

    def test_404_restore_referrer_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/referrers/99999/restore")
        assert resp.status_code == 404

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.delete("/api/admin/referrers/99999")
        assert resp.status_code == 404


# =========================================================================
#  Admin — Families
# =========================================================================


class TestAdminListFamilies:
    def test_200_empty(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["families"]) == 0
        assert body["total"] == 0
        assert body["total_pages"] == 0

    def test_200_with_data(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["families"]) == 1
        assert body["families"][0]["family_name"] == "TestFamily"
        assert body["families"][0]["family_wish"] == "World peace"
        assert body["families"][0]["person_count"] == 0
        assert body["total"] == 1
        assert body["total_pages"] == 1

    def test_pagination(self, test_client: TestClient, admin_user, db: Session):

        _admin_login(test_client)
        # Create 4 families
        for i in range(4):
            f = make_family(
                db,
                family_name=f"Family {i}",
                family_wish="Wish",
                contact_name="Contact",
            )
            db.add(f)
        db.commit()

        # Page 1, page_size=2
        resp = test_client.get("/api/admin/families?page=1&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["families"]) == 2
        assert body["total"] == 4
        assert body["page"] == 1
        assert body["page_size"] == 2
        assert body["total_pages"] == 2

        # Page 2
        resp = test_client.get("/api/admin/families?page=2&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["families"]) == 2


class TestAdminGetFamily:
    def test_200_detail_with_person_count(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        fam = family_with_people["family"]
        resp = test_client.get(f"/api/admin/families/{fam.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == fam.id
        assert body["family_name"] == "TestFamily"
        assert body["person_count"] == 2

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families/99999")
        assert resp.status_code == 404


class TestAdminCreateFamily:
    def test_201_success(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families",
            json={
                "referrer_id": referrer_record.id,
                "family_name": "New Family",
                "family_wish": "A bicycle",
                "contact_name": "New Contact",
                "address": "none",
                "phone_number": "555-000-0000",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["family_name"] == "New Family"
        assert body["referrer_id"] == referrer_record.id
        assert body["person_count"] == 0

    def test_201_with_optional_fields(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families",
            json={
                "referrer_id": referrer_record.id,
                "family_name": "New Family",
                "family_wish": "A bicycle",
                "contact_name": "New Contact",
                "bio": "We love bikes",
                "address": "123 Main St",
                "phone_number": "555-999-9999",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["bio"] == "We love bikes"
        assert body["address"] == "123 Main St"
        assert body["phone_number"] == "555-999-9999"

    def test_404_bad_referrer_id(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families",
            json={
                "referrer_id": 99999,
                "family_name": "New Family",
                "family_wish": "A bicycle",
                "contact_name": "New Contact",
                "address": "none",
                "phone_number": "555-000-0000",
            },
        )
        assert resp.status_code == 404

    def test_422_missing_required(self, test_client: TestClient, admin_user, referrer_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families",
            json={
                "referrer_id": referrer_record.id,
                "family_name": "New Family",
                # missing family_wish, contact_name, address, and phone_number
            },
        )
        assert resp.status_code == 422


class TestAdminUpdateFamily:
    def test_200_partial_update(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"family_name": "Updated Family"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["family_name"] == "Updated Family"
        assert body["contact_name"] == "Contact Person"  # unchanged

    def test_200_update_referrer_id(self, test_client: TestClient, admin_user, family_record, referrer_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"referrer_id": referrer_record.id},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["referrer_id"] == referrer_record.id

    def test_200_update_referrer_id_to_null(self, test_client: TestClient, admin_user, family_record, referrer_record, db: Session):
        _admin_login(test_client)
        # Set to a real referrer first, then clear with 0 sentinel
        family_record.referrer_id = referrer_record.id
        db.commit()
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"referrer_id": 0},
        )
        assert resp.status_code == 200
        assert resp.json()["referrer_id"] is None

    def test_404_update_referrer_id_invalid(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"referrer_id": 99999},
        )
        assert resp.status_code == 404

    def test_422_update_referrer_id_junk_type(self, test_client: TestClient, admin_user, family_record):
        """Non-integer junk (strings, booleans) is rejected with 422."""
        _admin_login(test_client)
        for junk in ("1", True):
            resp = test_client.patch(
                f"/api/admin/families/{family_record.id}",
                json={"referrer_id": junk},
            )
            assert resp.status_code == 422

    def test_200_restore_soft_deleted_family(self, test_client: TestClient, admin_user, family_record, db: Session):
        _admin_login(test_client)
        # Soft-delete the family
        family_record.deleted_at = datetime.now(timezone.utc)
        db.commit()
        # Restore it via POST /restore
        resp = test_client.post(f"/api/admin/families/{family_record.id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None

    def test_200_restore_family_cascades_to_people(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        _admin_login(test_client)
        family = family_with_people["family"]
        people = family_with_people["people"]
        # Soft-delete the family (which also soft-deletes its people)
        now = datetime.now(timezone.utc)
        for p in people:
            p.deleted_at = now
        family.deleted_at = now
        db.commit()
        assert family.deleted_at is not None
        assert all(p.deleted_at is not None for p in people)
        # Restore the family — should cascade to people
        resp = test_client.post(f"/api/admin/families/{family.id}/restore")
        assert resp.status_code == 200
        body = resp.json()
        assert body["deleted_at"] is None
        assert body["person_count"] == len(people)
        # Verify people are also restored in DB
        from app.models import Person

        restored = db.query(Person).filter(Person.family_id == family.id).all()
        assert all(p.deleted_at is None for p in restored)

    def test_200_restore_family_cascades_to_family_wish(self, test_client: TestClient, admin_user, family_record, db: Session):
        """Restore brings the soft-deleted family wish row back to active."""
        from app.models import Wish, WishType

        fam = family_record
        fam_wish = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family).first()
        assert fam_wish is not None
        fam_wish_id = fam_wish.id

        _admin_login(test_client)
        # Delete via the API — soft-deletes the family, its people, and its family wish
        resp = test_client.delete(f"/api/admin/families/{fam.id}")
        assert resp.status_code == 204

        db.expunge(fam_wish)
        assert db.get(Wish, fam_wish_id).deleted_at is not None

        resp = test_client.post(f"/api/admin/families/{fam.id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None
        assert db.get(Wish, fam_wish_id).deleted_at is None

    def test_200_restore_family_cascades_to_person_wishes(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        """Restore brings the people's soft-deleted wishes back to active."""
        from app.models import Wish

        family = family_with_people["family"]
        people = family_with_people["people"]
        person_wishes = db.query(Wish).filter(Wish.person_id.in_([p.id for p in people]), Wish.deleted_at.is_(None)).all()
        assert len(person_wishes) >= 1
        wids = [w.id for w in person_wishes]
        for w in person_wishes:
            db.expunge(w)

        _admin_login(test_client)
        # Delete via the API — soft-deletes the family and all its wishes
        resp = test_client.delete(f"/api/admin/families/{family.id}")
        assert resp.status_code == 204
        assert all(db.get(Wish, wid).deleted_at is not None for wid in wids)

        resp = test_client.post(f"/api/admin/families/{family.id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None
        assert all(db.get(Wish, wid).deleted_at is None for wid in wids)

    def test_200_restore_family_cascades_to_user(self, test_client: TestClient, admin_user, family_user, db: Session):
        """Restore brings the family's soft-deleted user account back to active."""
        _admin_login(test_client)
        # Delete via the API — disables the family user
        resp = test_client.delete(f"/api/admin/families/{family_user.family_id}")
        assert resp.status_code == 204

        db.refresh(family_user)
        assert family_user.deleted_at is not None

        # Restore the family — should cascade to the user
        resp = test_client.post(f"/api/admin/families/{family_user.family_id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None

        db.refresh(family_user)
        assert family_user.deleted_at is None

        # The restored user can log in again
        resp = test_client.post("/api/auth/login", json={"email": family_user.email, "password": "FamPass1234!"})
        assert resp.status_code == 200

    def test_400_restore_family_not_deleted(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/families/{family_record.id}/restore")
        assert resp.status_code == 400

    def test_404_restore_family_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/families/99999/restore")
        assert resp.status_code == 404

    def test_200_null_unchanges_nullable_field(self, test_client: TestClient, admin_user, family_record):
        """Sending null for a nullable field should leave it unchanged."""
        family_record.bio = "Some bio"
        family_record.address = "123 Main St"
        family_record.phone_number = "555-123-1234"
        family_record._sa_instance_state.session.commit()

        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"bio": None},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["bio"] == "Some bio"  # unchanged
        assert body["address"] == "123 Main St"  # unchanged
        assert body["phone_number"] == "555-123-1234"  # unchanged

    def test_200_empty_string_clears_nullable_field(self, test_client: TestClient, admin_user, family_record):
        """Sending '' for a nullable field should clear it to None."""
        family_record.bio = "Some bio"
        family_record.address = "123 Main St"
        family_record.phone_number = "555-123-1234"
        family_record._sa_instance_state.session.commit()

        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"bio": ""},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["bio"] is None  # cleared
        assert body["address"] == "123 Main St"  # unchanged
        assert body["phone_number"] == "555-123-1234"  # unchanged

    def test_422_empty_string_rejected_for_address(self, test_client: TestClient, admin_user, family_record):
        """Sending '' for address should be rejected — address is mandatory."""
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"address": ""},
        )
        assert resp.status_code == 422

    def test_422_empty_string_rejected_for_phone_number(self, test_client: TestClient, admin_user, family_record):
        """Sending '' for phone_number should be rejected — it is now mandatory."""
        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/families/{family_record.id}",
            json={"phone_number": ""},
        )
        assert resp.status_code == 422

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.patch(
            "/api/admin/families/99999",
            json={"family_name": "Nope"},
        )
        assert resp.status_code == 404


class TestAdminDeleteFamily:
    def test_204_success(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 204

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.delete("/api/admin/families/99999")
        assert resp.status_code == 404

    def test_delete_cascade_soft_deletes_persons(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        """Deleting a family must soft-delete all its persons."""
        from app.models import Person

        family = family_with_people["family"]
        people = family_with_people["people"]
        assert len(people) >= 1

        # Persons start live
        for p in people:
            assert p.deleted_at is None

        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family.id}")
        assert resp.status_code == 204

        # Family is soft-deleted
        assert family.deleted_at is not None

        # All persons in that family are also soft-deleted
        for p in people:
            pid = p.id
            db.expunge(p)
            refreshed = db.get(Person, pid)
            assert refreshed.deleted_at is not None

    def test_delete_soft_deletes_family_wish(self, test_client: TestClient, admin_user, family_record, db: Session):
        """Deleting a family must soft-delete its family wish row."""
        from app.models import Wish, WishType

        fam_wish = db.query(Wish).filter(Wish.family_id == family_record.id, Wish.type == WishType.family).first()
        assert fam_wish is not None
        assert fam_wish.deleted_at is None
        fam_wish_id = fam_wish.id

        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family_record.id}")
        assert resp.status_code == 204

        db.expunge(fam_wish)
        assert db.get(Wish, fam_wish_id).deleted_at is not None

    def test_delete_cascade_soft_deletes_person_wishes(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        """Deleting a family must soft-delete its people's wishes too."""
        from app.models import Wish

        family = family_with_people["family"]
        people = family_with_people["people"]
        person_wishes = db.query(Wish).filter(Wish.person_id.in_([p.id for p in people]), Wish.deleted_at.is_(None)).all()
        assert len(person_wishes) >= 1
        wids = [w.id for w in person_wishes]
        for w in person_wishes:
            db.expunge(w)

        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family.id}")
        assert resp.status_code == 204

        assert all(db.get(Wish, wid).deleted_at is not None for wid in wids)

    def test_delete_disables_family_user(self, test_client: TestClient, admin_user, family_user, db: Session):
        """Deleting a family must disable the family's user account (mirrors the referrer delete)."""
        # Family user can log in before the delete
        pre = test_client.post("/api/auth/login", json={"email": family_user.email, "password": "FamPass1234!"})
        assert pre.status_code == 200

        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family_user.family_id}")
        assert resp.status_code == 204

        # Linked user is soft-deleted (family_id still kept — no nulling)
        db.refresh(family_user)
        assert family_user.deleted_at is not None
        assert family_user.family_id is not None

        # Login is now blocked as for any disabled account
        post = test_client.post("/api/auth/login", json={"email": family_user.email, "password": "FamPass1234!"})
        assert post.status_code == 403

    def test_delete_revokes_family_user_sessions_restore_does_not_revive(
        self, test_client: TestClient, admin_user, family_user, db: Session
    ):
        """Deleting a family kills the family user's sessions; restoring does not revive them."""
        from app.models import RefreshToken

        # Family user has an active session
        pre = test_client.post("/api/auth/login", json={"email": family_user.email, "password": "FamPass1234!"})
        assert pre.status_code == 200
        refresh_before = test_client.cookies.get("refresh_token")
        assert refresh_before is not None

        # Admin deletes the family (cascades to disabling the family user)
        _admin_login(test_client)
        resp = test_client.delete(f"/api/admin/families/{family_user.family_id}")
        assert resp.status_code == 204

        # All of the disabled user's refresh tokens are gone
        assert db.query(RefreshToken).filter(RefreshToken.user_id == family_user.id).count() == 0

        # While deleted, the pre-delete token 401s
        test_client.cookies.delete("refresh_token")
        test_client.cookies.set("refresh_token", refresh_before)
        resp = test_client.post("/api/auth/refresh")
        assert resp.status_code == 401

        # Admin restores the family (which restores the family user)
        test_client.cookies.clear()
        _admin_login(test_client)
        resp = test_client.post(f"/api/admin/families/{family_user.family_id}/restore")
        assert resp.status_code == 200

        # The pre-delete token must still be dead after restore —
        # the user has to re-authenticate.
        test_client.cookies.delete("refresh_token")
        test_client.cookies.set("refresh_token", refresh_before)
        resp = test_client.post("/api/auth/refresh")
        assert resp.status_code == 401
        assert "session has ended" in resp.json()["detail"].lower()


# =========================================================================
#  Admin — People
# =========================================================================


class TestAdminListPeople:
    def test_200_empty(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/people")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["people"]) == 0
        assert body["total"] == 0
        assert body["total_pages"] == 0

    def test_200_with_data(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/people")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["people"]) == 2
        assert body["people"][0]["given_name"] == "Alice"
        assert body["total"] == 2
        assert body["total_pages"] == 1

    def test_pagination(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        _admin_login(test_client)
        # Create 5 people in the family
        for i in range(5):
            p = Person(
                family_id=family_record.id,
                given_name=f"Person {i}",
                age=10,
                role=PersonRole.son,
            )
            db.add(p)
            db.flush()
            w1 = Wish(person_id=p.id, type=WishType.practical, description="Wish")
            w2 = Wish(person_id=p.id, type=WishType.fun, description="Fun")
            db.add_all([w1, w2])
        db.commit()

        # Page 1, page_size=2
        resp = test_client.get("/api/admin/people?page=1&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["people"]) == 2
        assert body["total"] == 5
        assert body["page"] == 1
        assert body["page_size"] == 2
        assert body["total_pages"] == 3

        # Page 3 (last page, 1 item)
        resp = test_client.get("/api/admin/people?page=3&page_size=2")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["people"]) == 1


class TestAdminGetPerson:
    def test_200_detail(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.get(f"/api/admin/people/{person.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == person.id
        assert body["given_name"] == "Alice"
        assert body["age"] == 8
        # Wishes are now returned as an array
        assert len(body["wishes"]) == 2
        wish_types = {w["type"] for w in body["wishes"]}
        assert {"practical", "fun"} == wish_types
        practical_wish = next(w for w in body["wishes"] if w["type"] == "practical")
        assert practical_wish["description"] == "A backpack"
        fun_wish = next(w for w in body["wishes"] if w["type"] == "fun")
        assert fun_wish["description"] == "A doll"

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.get("/api/admin/people/99999")
        assert resp.status_code == 404


class TestAdminCreatePerson:
    def test_201_success(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": family_record.id,
                "given_name": "Diana",
                "role": "daughter",
                "age": 5,
                "wishes": [
                    {"type": "practical", "description": "A coat"},
                    {"type": "fun", "description": "A puzzle"},
                ],
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["given_name"] == "Diana"
        assert body["age"] == 5
        assert body["family_id"] == family_record.id
        assert body["note"] is None
        assert len(body["wishes"]) == 2

    def test_201_with_optional_fields(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": family_record.id,
                "given_name": "Diana",
                "age": 5,
                "wishes": [
                    {"type": "practical", "description": "A coat", "size": "Small"},
                    {"type": "fun", "description": "A puzzle"},
                ],
                "role": "daughter",
                "note": "Allergic to peanuts",
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["role"] == "daughter"
        assert body["note"] == "Allergic to peanuts"
        assert len(body["wishes"]) == 2
        assert body["wishes"][0]["size"] == "Small"

    def test_201_adult_person(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": family_record.id,
                "given_name": "Diana",
                "role": "mother",
                "age": 25,
                "wishes": [
                    {"type": "adult", "description": "A laptop"},
                ],
            },
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["given_name"] == "Diana"
        assert body["age"] == 25
        assert len(body["wishes"]) == 1
        assert body["wishes"][0]["type"] == "adult"

    def test_422_wrong_wish_type_for_age(self, test_client: TestClient, admin_user, family_record):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": family_record.id,
                "given_name": "Diana",
                "role": "mother",
                "age": 25,
                "wishes": [
                    {"type": "practical", "description": "A coat"},
                    {"type": "fun", "description": "A puzzle"},
                ],
            },
        )
        assert resp.status_code == 422

    def test_404_bad_family_id(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": 99999,
                "given_name": "Diana",
                "role": "daughter",
                "age": 5,
                "wishes": [
                    {"type": "practical", "description": "A coat"},
                    {"type": "fun", "description": "A puzzle"},
                ],
            },
        )
        assert resp.status_code == 404


class TestAdminUpdatePerson:
    def test_200_partial_update(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.patch(
            f"/api/admin/people/{person.id}",
            json={"given_name": "Alice Updated"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["given_name"] == "Alice Updated"
        assert body["age"] == 8  # unchanged

    def test_200_full_update(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.patch(
            f"/api/admin/people/{person.id}",
            json={
                "given_name": "Alicia",
                "age": 9,
                "wishes": [
                    {"type": "practical", "description": "A new coat"},
                    {"type": "fun", "description": "A board game"},
                ],
                "role": "granddaughter",
                "note": "Updated note",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["given_name"] == "Alicia"
        assert body["age"] == 9
        assert body["role"] == "granddaughter"
        assert body["note"] == "Updated note"
        # Wishes should be updated
        assert len(body["wishes"]) == 2
        wish_types = {w["type"] for w in body["wishes"]}
        assert {"practical", "fun"} == wish_types
        practical_wish = next(w for w in body["wishes"] if w["type"] == "practical")
        assert practical_wish["description"] == "A new coat"
        fun_wish = next(w for w in body["wishes"] if w["type"] == "fun")
        assert fun_wish["description"] == "A board game"

    def test_200_restore_soft_deleted_person(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        # Soft-delete the person
        person.deleted_at = datetime.now(timezone.utc)
        db.commit()
        # Restore it via POST /restore
        resp = test_client.post(f"/api/admin/people/{person.id}/restore")
        assert resp.status_code == 200
        assert resp.json()["deleted_at"] is None

    def test_400_restore_person_not_deleted(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.post(f"/api/admin/people/{person.id}/restore")
        assert resp.status_code == 400

    def test_404_restore_person_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.post("/api/admin/people/99999/restore")
        assert resp.status_code == 404

    def test_400_restore_person_family_deleted(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        """Restoring a person should fail when its family is soft-deleted."""
        from app.models import Person

        _admin_login(test_client)
        family = family_with_people["family"]
        person = family_with_people["people"][0]
        # Soft-delete the family (cascade-deletes its people)
        now = datetime.now(timezone.utc)
        db.query(Person).filter(Person.family_id == family.id).update({Person.deleted_at: now}, synchronize_session=False)
        family.deleted_at = now
        db.commit()
        resp = test_client.post(f"/api/admin/people/{person.id}/restore")
        assert resp.status_code == 400
        assert resp.json()["detail"] == "The person's family has already been deleted — restore the family first."

    def test_200_null_unchanges_nullable_field(self, test_client: TestClient, admin_user, family_with_people):
        """Sending null for a nullable field should leave it unchanged."""
        person = family_with_people["people"][0]
        person.note = "Important note"
        person._sa_instance_state.session.commit()

        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/people/{person.id}",
            json={"note": None},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["note"] == "Important note"  # unchanged

    def test_200_empty_string_clears_nullable_field(self, test_client: TestClient, admin_user, family_with_people):
        """Sending '' for a nullable field should clear it to None."""
        person = family_with_people["people"][0]
        person.note = "Important note"
        person._sa_instance_state.session.commit()

        _admin_login(test_client)
        resp = test_client.patch(
            f"/api/admin/people/{person.id}",
            json={"note": ""},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["note"] is None  # cleared

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.patch(
            "/api/admin/people/99999",
            json={"given_name": "Nope"},
        )
        assert resp.status_code == 404


class TestAdminDeletePerson:
    def test_204_success(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.delete(f"/api/admin/people/{person.id}")
        assert resp.status_code == 204

    def test_404_not_found(self, test_client: TestClient, admin_user):
        _admin_login(test_client)
        resp = test_client.delete("/api/admin/people/99999")
        assert resp.status_code == 404


# =========================================================================
#  Auth guards (parameterized — replaces per-endpoint 401/403 tests)
# =========================================================================

ADMIN_ENDPOINTS = [
    ("GET", "/api/admin/referrers", {}),
    ("GET", "/api/admin/referrers/1", {}),
    ("POST", "/api/admin/referrers", {"name": "R", "family_limit": 1, "phone_number": "555"}),
    ("PATCH", "/api/admin/referrers/1", {"name": "Updated"}),
    ("DELETE", "/api/admin/referrers/1", {}),
    ("GET", "/api/admin/families", {}),
    ("GET", "/api/admin/families/1", {}),
    ("POST", "/api/admin/families", {"referrer_id": 1, "family_name": "F", "family_wish": "W", "contact_name": "C"}),
    ("PATCH", "/api/admin/families/1", {"family_name": "Updated"}),
    ("DELETE", "/api/admin/families/1", {}),
    ("GET", "/api/admin/people", {}),
    ("GET", "/api/admin/people/1", {}),
    (
        "POST",
        "/api/admin/people",
        {
            "family_id": 1,
            "given_name": "P",
            "age": 5,
            "wishes": [{"type": "practical", "description": "W"}, {"type": "fun", "description": "W"}],
        },
    ),
    ("PATCH", "/api/admin/people/1", {"given_name": "Updated"}),
    ("DELETE", "/api/admin/people/1", {}),
]


class TestAdminAuthGuards:
    """Parameterized auth guard tests for all admin endpoints.

    Replaces the 15× test_401_unauthenticated + 14× test_403_non_admin
    tests that were previously duplicated across every CRUD class above.
    """

    @pytest.mark.parametrize("method,route,body", ADMIN_ENDPOINTS)
    def test_401_unauthenticated(self, test_client: TestClient, method: str, route: str, body: dict):
        """Unauthenticated requests to any admin endpoint return 401."""
        if body:
            resp = test_client.request(method, route, json=body)
        else:
            resp = test_client.request(method, route)
        assert resp.status_code == 401

    @pytest.mark.parametrize("method,route,body", ADMIN_ENDPOINTS)
    def test_403_non_admin(self, test_client: TestClient, referrer_user, method: str, route: str, body: dict):
        """Non-admin users get 403 on any admin endpoint."""
        _referrer_login(test_client)
        if body:
            resp = test_client.request(method, route, json=body)
        else:
            resp = test_client.request(method, route)
        assert resp.status_code == 403
