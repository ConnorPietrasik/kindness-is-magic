"""Tests for the three-tier wish approval workflow."""

import pytest
from datetime import datetime, timezone

from app.models import (
    FamilyVerificationStatus,
    Person,
    PersonRole,
    Referrer,
    ReferrerApprovalStatus,
    User,
    UserRole,
    Wish,
    WishType,
)
from tests.conftest import make_family
from app.auth import get_password_hash

# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def admin(db):
    user = User(
        email="admin@test.com",
        hashed_password=get_password_hash("AdminPass123!"),
        role=UserRole.admin,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def referrer(db):
    r = Referrer(
        name="Test Referrer",
        family_limit=10,
        phone_number="555-000-0001",
        family_invite_code="KFI-TEST01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(r)
    db.commit()
    db.refresh(r)
    return r


@pytest.fixture()
def referrer_user(db, referrer):
    user = User(
        email="referrer@test.com",
        hashed_password=get_password_hash("RefPass1234!"),
        role=UserRole.referrer,
        display_name=None,
        referrer_id=referrer.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def family(db, referrer):
    f = make_family(
        db,
        referrer_id=referrer.id,
        family_name="Test Family",
        family_wish="World peace",
        contact_name="Contact Person",
        phone_number="555-000-0000",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(f)
    db.commit()
    db.refresh(f)
    return f


@pytest.fixture()
def family_user(db, family):
    user = User(
        email="family@test.com",
        hashed_password=get_password_hash("FamPass1234!"),
        role=UserRole.family,
        display_name=None,
        family_id=family.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def person_in_family(db, family):
    p = Person(
        family_id=family.id,
        given_name="Alice",
        age=10,
        role=PersonRole.son,
    )
    db.add(p)
    db.flush()
    w1 = Wish(person_id=p.id, type=WishType.practical, description="A backpack")
    w2 = Wish(person_id=p.id, type=WishType.fun, description="A doll")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(p)
    return p


@pytest.fixture()
def second_family(db, referrer):
    f = make_family(
        db,
        referrer_id=referrer.id,
        family_name="Second Family",
        family_wish="Warm clothes",
        contact_name="Second Contact",
        phone_number="555-000-0002",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(f)
    db.commit()
    db.refresh(f)
    return f


@pytest.fixture()
def another_referrer(db):
    r = Referrer(
        name="Another Referrer",
        family_limit=10,
        phone_number="555-100-1000",
        family_invite_code="KFI-ANOT01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(r)
    db.commit()
    db.refresh(r)
    return r


@pytest.fixture()
def another_referrer_user(db, another_referrer):
    user = User(
        email="another_referrer@test.com",
        hashed_password=get_password_hash("AnotherRef1234!"),
        role=UserRole.referrer,
        display_name=None,
        referrer_id=another_referrer.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def family_for_another_referrer(db, another_referrer):
    f = make_family(
        db,
        referrer_id=another_referrer.id,
        family_name="Another Family",
        family_wish="A computer",
        contact_name="Another Contact",
        phone_number="555-200-2000",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(f)
    db.commit()
    db.refresh(f)
    return f


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _login(client, email, password):
    return client.post("/api/auth/login", json={"email": email, "password": password})


# ---------------------------------------------------------------------------
# 1. Family request/cancel review
# ---------------------------------------------------------------------------


class TestFamilyRequestCancelReview:
    def test_family_can_request_review(self, test_client, family_user, family):
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.post("/api/family/me/request-review")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "waiting_referrer"
        assert data["wish_review_requested_at"] is not None
        assert data["wish_rejection_reason"] is None

    def test_family_cannot_request_review_twice(self, test_client, family_user, family):
        _login(test_client, family_user.email, "FamPass1234!")
        test_client.post("/api/family/me/request-review")
        resp = test_client.post("/api/family/me/request-review")
        assert resp.status_code == 400

    def test_family_can_cancel_review(self, test_client, family_user, family):
        _login(test_client, family_user.email, "FamPass1234!")
        test_client.post("/api/family/me/request-review")
        resp = test_client.post("/api/family/me/cancel-review")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_review_requested_at"] is None

    def test_family_cannot_cancel_without_pending_request(self, test_client, family_user, family):
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.post("/api/family/me/cancel-review")
        assert resp.status_code == 400

    def test_cannot_cancel_review_when_locked(self, test_client, family_user, family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.post("/api/family/me/cancel-review")
        assert resp.status_code == 400
        assert "now locked" in resp.json()["detail"]
        assert "Contact your referrer" in resp.json()["detail"]

    def test_request_review_clears_stale_rejection(self, test_client, family_user, family, db):
        family.wish_rejection_reason = "Old reason"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.post("/api/family/me/request-review")
        assert resp.status_code == 200
        assert resp.json()["wish_rejection_reason"] is None


# ---------------------------------------------------------------------------
# 2. Lock enforcement on family edits
# ---------------------------------------------------------------------------


class TestFamilyLockEnforcement:
    def test_family_can_edit_when_unlocked(self, test_client, family_user, family):
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.patch("/api/family/me", json={"family_name": "Updated Family"})
        assert resp.status_code == 200
        assert resp.json()["family_name"] == "Updated Family"

    def test_family_cannot_edit_at_referrer_lock(self, test_client, family_user, family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.patch("/api/family/me", json={"family_name": "Updated Family"})
        assert resp.status_code == 403

    def test_family_cannot_edit_at_admin_lock(self, test_client, family_user, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.patch("/api/family/me", json={"family_name": "Updated Family"})
        assert resp.status_code == 403

    def test_family_cannot_create_person_when_locked(self, test_client, family_user, family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.post(
            "/api/family/people",
            json={
                "given_name": "Bob",
                "role": "son",
                "age": 5,
                "wishes": [{"type": "practical", "description": "Shoes"}, {"type": "fun", "description": "Ball"}],
            },
        )
        assert resp.status_code == 403

    def test_family_cannot_update_person_when_locked(self, test_client, family_user, family, person_in_family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.patch(f"/api/people/{person_in_family.id}", json={"given_name": "Bob"})
        assert resp.status_code == 403

    def test_family_cannot_delete_person_when_locked(self, test_client, family_user, family, person_in_family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, family_user.email, "FamPass1234!")
        resp = test_client.delete(f"/api/people/{person_in_family.id}")
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 3. Referrer approve/reject
# ---------------------------------------------------------------------------


class TestReferrerApproveReject:
    def test_referrer_can_approve_wishes(self, test_client, referrer_user, family, db):
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(f"/api/referrer/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "waiting_admin"
        assert data["wish_review_requested_at"] is not None

    def test_referrer_can_reject_wishes(self, test_client, referrer_user, family, db):
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(
            f"/api/referrer/families/{family.id}/reject-wishes",
            json={"reason": "Wishes need more detail"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "entering_wishes"
        assert data["wish_review_requested_at"] is None
        assert data["wish_rejection_reason"] == "Wishes need more detail"

    def test_referrer_cannot_act_on_another_referrer_family(self, test_client, another_referrer_user, family):
        _login(test_client, another_referrer_user.email, "AnotherRef1234!")
        resp = test_client.post(f"/api/referrer/families/{family.id}/approve-wishes")
        assert resp.status_code in (403, 404)

    def test_referrer_approve_without_request(self, test_client, referrer_user, family, db):
        """Referrer can approve wishes on any family at lock=family (no requested_at needed)."""
        family.wish_review_requested_at = None
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(f"/api/referrer/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "waiting_admin"
        assert data["wish_review_requested_at"] is not None

    def test_referrer_cannot_approve_when_fully_approved(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(f"/api/referrer/families/{family.id}/approve-wishes")
        assert resp.status_code == 400
        assert "already been approved" in resp.json()["detail"]
        assert "Contact an admin" in resp.json()["detail"]

    def test_referrer_cannot_reject_when_submitted(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(
            f"/api/referrer/families/{family.id}/reject-wishes",
            json={"reason": "Wishes need more detail"},
        )
        assert resp.status_code == 400
        assert "can no longer be rejected" in resp.json()["detail"]
        assert "Contact an admin" in resp.json()["detail"]


# ---------------------------------------------------------------------------
# 4. Admin approve/reject
# ---------------------------------------------------------------------------


class TestAdminApproveReject:
    def test_admin_can_approve_wishes(self, test_client, admin, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(f"/api/admin/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "fully_approved"
        assert data["wish_review_requested_at"] is None

    def test_admin_can_reject_wishes(self, test_client, admin, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(
            f"/api/admin/families/{family.id}/reject-wishes",
            json={"reason": "Please add more details"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "waiting_admin"
        assert data["wish_review_requested_at"] is None
        assert data["wish_rejection_reason"] == "Please add more details"

    def test_admin_can_approve_at_family_lock_no_request(self, test_client, admin, family, db):
        """Admin can fully approve a family at lock=family with no requested_at — skips the review flow."""
        family.wish_lock_level = "family"
        family.wish_review_requested_at = None
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(f"/api/admin/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "fully_approved"
        assert data["wish_review_requested_at"] is None
        assert data["wish_rejection_reason"] is None

    def test_admin_cannot_approve_already_admin_locked(self, test_client, admin, family, db):
        """Admin cannot approve wishes that are already fully approved."""
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(f"/api/admin/families/{family.id}/approve-wishes")
        assert resp.status_code == 400

    def test_admin_cannot_reject_unsubmitted_wishes(self, test_client, admin, family, db):
        """Rejecting at lock=family: the referrer hasn't approved yet (admins may
        still fully approve directly, so no referrer-first guidance)."""
        family.wish_lock_level = "family"
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(
            f"/api/admin/families/{family.id}/reject-wishes",
            json={"reason": "Please add more details"},
        )
        assert resp.status_code == 400
        assert "haven't been approved by a referrer yet" in resp.json()["detail"]

    def test_admin_cannot_reject_fully_approved_wishes(self, test_client, admin, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(
            f"/api/admin/families/{family.id}/reject-wishes",
            json={"reason": "Please add more details"},
        )
        assert resp.status_code == 400
        assert "already fully approved" in resp.json()["detail"]

    def test_fully_approved_family_appears_in_packing_slips(self, test_client, admin, family, person_in_family, db):
        """A fully-approved family shows up in packing slips."""
        family.wish_lock_level = "family"
        family.wish_review_requested_at = None
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(f"/api/admin/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        # Now check packing slips
        resp = test_client.get("/api/admin/families/packing-slips")
        assert resp.status_code == 200
        slips = resp.json()
        assert len(slips) == 1
        assert slips[0]["id"] == family.id

    def test_admin_cannot_reject_at_wrong_lock(self, test_client, admin, family, db):
        family.wish_lock_level = "family"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.post(
            f"/api/admin/families/{family.id}/reject-wishes",
            json={"reason": "No"},
        )
        assert resp.status_code == 400


# ---------------------------------------------------------------------------
# 5. Referrer approve without prior family request (covered above)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 6. Referrer re-submit after admin rejection
# ---------------------------------------------------------------------------


class TestReferrerResubmitAfterAdminRejection:
    def test_referrer_can_resubmit_after_admin_rejection(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "referrer"
        family.wish_rejection_reason = "Admin said no"
        family.wish_review_requested_at = None
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(f"/api/referrer/families/{family.id}/approve-wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["wish_approval_status"] == "waiting_admin"
        assert data["wish_review_requested_at"] is not None
        assert data["wish_rejection_reason"] is None


# ---------------------------------------------------------------------------
# 7. Lock enforcement on referrer edits
# ---------------------------------------------------------------------------


class TestReferrerLockEnforcement:
    def test_referrer_can_edit_at_family_lock(self, test_client, referrer_user, family):
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.patch(f"/api/referrer/families/{family.id}", json={"family_name": "Updated"})
        assert resp.status_code == 200

    def test_referrer_can_edit_at_referrer_lock(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.patch(f"/api/referrer/families/{family.id}", json={"family_name": "Updated"})
        assert resp.status_code == 200

    def test_referrer_cannot_edit_at_admin_lock(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.patch(f"/api/referrer/families/{family.id}", json={"family_name": "Updated"})
        assert resp.status_code == 403

    def test_referrer_cannot_delete_at_admin_lock(self, test_client, referrer_user, family, db):
        """Admin-approved families are off-limits to the referrer — the family survives."""
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.delete(f"/api/referrer/families/{family.id}")
        assert resp.status_code == 403
        db.refresh(family)
        assert family.deleted_at is None

    def test_referrer_cannot_create_person_at_admin_lock(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.post(
            f"/api/referrer/families/{family.id}/people",
            json={
                "given_name": "Bob",
                "role": "son",
                "age": 5,
                "wishes": [{"type": "practical", "description": "Shoes"}, {"type": "fun", "description": "Ball"}],
            },
        )
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 8. Lock enforcement on admin edits (no backend restriction)
# ---------------------------------------------------------------------------


class TestAdminLockEnforcement:
    def test_admin_can_edit_at_all_lock_levels(self, test_client, admin, family, db):
        _login(test_client, admin.email, "AdminPass123!")
        for lock_level in ("family", "referrer", "admin"):
            family.wish_lock_level = lock_level
            db.commit()
            resp = test_client.patch(f"/api/admin/families/{family.id}", json={"family_name": f"Updated at {lock_level}"})
            assert resp.status_code == 200, f"Admin should be able to edit at lock_level={lock_level}"


# ---------------------------------------------------------------------------
# 9. Review queue endpoints
# ---------------------------------------------------------------------------


class TestReviewQueues:
    def test_referrer_queue_shows_only_their_families(self, test_client, referrer_user, family, second_family, db):
        family.wish_review_requested_at = datetime.now(timezone.utc)
        second_family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.get("/api/referrer/review-queue")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 2
        ids = {item["id"] for item in data}
        assert ids == {family.id, second_family.id}

    def test_referrer_queue_empty_when_no_requests(self, test_client, referrer_user, family):
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.get("/api/referrer/review-queue")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_referrer_queue_excludes_non_family_lock(self, test_client, referrer_user, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, referrer_user.email, "RefPass1234!")
        resp = test_client.get("/api/referrer/review-queue")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_admin_queue_shows_referrer_locked_families(self, test_client, admin, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.get("/api/admin/families/review-queue")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        assert data[0]["id"] == family.id

    def test_admin_queue_excludes_family_lock(self, test_client, admin, family, db):
        family.wish_lock_level = "family"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.get("/api/admin/families/review-queue")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_admin_queue_empty_when_no_requests(self, test_client, admin, family):
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.get("/api/admin/families/review-queue")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_review_queue_includes_referrer_name(self, test_client, admin, family, db):
        family.wish_lock_level = "referrer"
        family.wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()
        _login(test_client, admin.email, "AdminPass123!")
        resp = test_client.get("/api/admin/families/review-queue")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        assert data[0]["referrer_name"] == "Test Referrer"


# ---------------------------------------------------------------------------
# 10. Public wish list filtering
# ---------------------------------------------------------------------------


class TestPublicWishListFiltering:
    def test_only_admin_locked_families_appear(self, test_client, family):
        # Default lock level is "family" — not fully approved yet
        resp = test_client.get(f"/api/families/{family.id}/wish-list")
        assert resp.status_code == 403

    def test_admin_locked_family_is_visible(self, test_client, family, db):
        family.wish_lock_level = "admin"
        db.commit()
        resp = test_client.get(f"/api/families/{family.id}/wish-list")
        assert resp.status_code == 200

    def test_referrer_locked_family_is_hidden(self, test_client, family, db):
        family.wish_lock_level = "referrer"
        db.commit()
        resp = test_client.get(f"/api/families/{family.id}/wish-list")
        assert resp.status_code == 403
