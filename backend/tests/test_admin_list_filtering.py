"""Tests for admin list endpoint filtering, searching, and sorting.

Covers the new query params added across all admin list endpoints:
- search, approval_status (referrers), verification_status (families), wish_approval_status, wish_type, sort
- /deleted endpoints accept the same search/filter/sort params as their
  live counterparts (default order stays deleted_at DESC)
"""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import login_as, make_family

# Helpers


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _make_referrers(db: Session, names: list[str], statuses: list[str] | None = None):
    """Create multiple referrers with given names and optional statuses."""
    from app.models import Referrer, ReferrerApprovalStatus

    referrers = []
    for i, name in enumerate(names):
        r = Referrer(
            name=name,
            family_limit=10,
            phone_number=f"555-000-{i:04d}",
            family_invite_code=f"KFI-R{i:04d}",
            approval_status=statuses[i] if statuses else ReferrerApprovalStatus.approved,
        )
        db.add(r)
        referrers.append(r)
    db.commit()
    return [db.refresh(r) or r for r in referrers]


def _make_families(
    db: Session,
    names: list[str],
    statuses: list[str] | None = None,
    lock_levels: list[str] | None = None,
    addresses: list[str] | None = None,
):
    """Create multiple families with given names and optional statuses/addresses."""
    from app.models import FamilyVerificationStatus, WishLockLevel

    families = []
    for i, name in enumerate(names):
        f = make_family(
            db,
            family_name=name,
            family_wish="A wish",
            contact_name=f"Contact {i}",
            phone_number=f"555-111-{i:04d}",
            verification_status=statuses[i] if statuses else FamilyVerificationStatus.verified,
            wish_lock_level=lock_levels[i] if lock_levels else WishLockLevel.family,
            **({"address": addresses[i]} if addresses else {}),
        )
        db.add(f)
        families.append(f)
    db.commit()
    return [db.refresh(f) or f for f in families]


def _make_family_approval_states(db: Session) -> list:
    """One family per derived approval status (for filter tests).

    Order: entering_wishes, waiting_referrer, waiting_admin, fully_approved.
    """
    families = _make_families(db, ["A", "B", "C", "D"], lock_levels=["family", "family", "referrer", "admin"])
    families[1].wish_review_requested_at = datetime.now(timezone.utc)
    db.commit()
    for f in families:
        db.refresh(f)
    return families


def _make_users(db: Session, emails: list[str], display_names: list[str], roles: list[str] | None = None):
    """Create multiple users."""
    from app.auth import get_password_hash
    from app.models import User, UserRole

    users = []
    for i, email in enumerate(emails):
        u = User(
            email=email,
            hashed_password=get_password_hash("TestPass123!"),
            role=roles[i] if roles else UserRole.purchaser,
            display_name=display_names[i],
        )
        db.add(u)
        users.append(u)
    db.commit()
    return [db.refresh(u) or u for u in users]


def _delete_families_api(client: TestClient, families: list) -> None:
    """Soft-delete each family through the real API endpoint.

    The cascade soft-deletes the family's people and family wish — the state
    the /deleted endpoints must handle — so tests build it through this path
    instead of setting deleted_at directly.
    """
    for f in families:
        resp = client.delete(f"/api/admin/families/{f.id}")
        assert resp.status_code == 204


def _delete_people_api(client: TestClient, people: list) -> None:
    """Soft-delete each person through the real API endpoint (cascades to their wishes)."""
    for p in people:
        resp = client.delete(f"/api/admin/people/{p.id}")
        assert resp.status_code == 204


def _delete_referrers_api(client: TestClient, referrers: list) -> None:
    for r in referrers:
        resp = client.delete(f"/api/admin/referrers/{r.id}")
        assert resp.status_code == 204


def _delete_users_api(client: TestClient, users: list) -> None:
    for u in users:
        resp = client.delete(f"/api/admin/users/{u.id}")
        assert resp.status_code == 204


# =========================================================================
# Referrers — search, approval_status, sort
# =========================================================================


class TestReferrersSearch:
    def test_search_by_name(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Alpha Org", "Beta Org", "Gamma Org"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"search": "Beta"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["referrers"][0]["name"] == "Beta Org"

    def test_search_case_insensitive(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Alpha Org", "Beta Org"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"search": "beta"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_no_match(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Alpha Org"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"search": "zzzzz"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0


class TestReferrersApprovalStatus:
    def test_filter_approved_only(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["A", "B", "C"], ["approved", "pending", "approved"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"approval_status": "approved"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2

    def test_filter_pending_only(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["A", "B", "C"], ["approved", "pending", "rejected"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"approval_status": "pending"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_filter_rejected_only(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["A", "B"], ["approved", "rejected"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"approval_status": "rejected"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_filter_invalid_422(self, test_client: TestClient, admin_user):
        """An invalid approval_status value is rejected with 422, not a 500 from the DB."""
        _admin_login(test_client)
        resp = test_client.get("/api/admin/referrers", params={"approval_status": "bogus"})
        assert resp.status_code == 422


class TestReferrersSort:
    def test_sort_name_asc(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Charlie", "Alice", "Bob"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"sort": "name"})
        assert resp.status_code == 200
        names = [r["name"] for r in resp.json()["referrers"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_sort_name_desc(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Charlie", "Alice", "Bob"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"sort": "-name"})
        assert resp.status_code == 200
        names = [r["name"] for r in resp.json()["referrers"]]
        assert names == ["Charlie", "Bob", "Alice"]

    def test_sort_created_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import Referrer, ReferrerApprovalStatus

        # Create referrers with explicit timestamps to avoid same-second collision
        now = datetime.now(timezone.utc)
        for i, name in enumerate(["First", "Second", "Third"]):
            r = Referrer(
                name=name,
                family_limit=10,
                phone_number=f"555-000-{i:04d}",
                family_invite_code=f"KFI-R{i:04d}",
                approval_status=ReferrerApprovalStatus.approved,
                created_at=now + timedelta(seconds=i),
            )
            db.add(r)
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"sort": "-created_at"})
        assert resp.status_code == 200
        names = [r["name"] for r in resp.json()["referrers"]]
        # Most recently created first
        assert names == ["Third", "Second", "First"]

    def test_sort_invalid_field_uses_default(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["A", "B"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"sort": "nonexistent_field"})
        assert resp.status_code == 200
        # Should still work (falls back to default id ASC)
        assert resp.json()["total"] == 2


# =========================================================================
# Families — search, verification_status, wish_approval_status, sort
# =========================================================================


class TestFamiliesSearch:
    def test_search_name(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family", "Brown Family"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_name": "Jones"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Jones Family"

    def test_search_contact(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_contact": "Contact 1"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_phone(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_phone": "111-0001"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_address(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family"], addresses=["10 Oak Street", "22 Pine Avenue"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_address": "pine ave"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Jones Family"

    def test_search_matches_address(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family"], addresses=["10 Oak Street", "22 Pine Avenue"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search": "Oak Street"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Smith Family"

    def test_search_address_wildcards_match_literally(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith Family", "Jones Family"], addresses=["50% Off Lane", "50 Off Lane"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_address": "50%"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Smith Family"

    def test_search_by_wish(self, test_client: TestClient, admin_user, db: Session):
        from app.models import FamilyVerificationStatus, WishLockLevel

        f1 = make_family(
            db,
            family_name="Alpha",
            family_wish="Bicycle for the kids",
            contact_name="C1",
            phone_number="555-000-0001",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        f2 = make_family(
            db,
            family_name="Beta",
            family_wish="Winter coats please",
            contact_name="C2",
            phone_number="555-000-0002",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        db.add_all([f1, f2])
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_wish": "Bicycle"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Alpha"

    def test_search_wildcards_match_literally(self, test_client: TestClient, admin_user, db: Session):
        """LIKE wildcards in targeted search input match literally, not as pattern syntax."""
        _make_families(db, ["Smith 50% Family", "Smith 50 Family"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search_name": "50%"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Smith 50% Family"

    def test_search_all_fields(self, test_client: TestClient, admin_user, db: Session):
        from app.models import Family
        from app.response_builders import attach_family_wish

        _make_families(db, ["Smith Family", "Jones Family"])
        # Also set distinct family wish values (on the wish rows)
        for f in db.query(Family).all():
            if f.family_name == "Smith Family":
                attach_family_wish(db, f, "Toys and games")
            else:
                attach_family_wish(db, f, "School supplies")
        db.commit()
        _admin_login(test_client)

        # search across name
        resp = test_client.get("/api/admin/families", params={"search": "Jones"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

        # search across contact
        resp = test_client.get("/api/admin/families", params={"search": "Contact 1"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

        # search across phone
        resp = test_client.get("/api/admin/families", params={"search": "111-0001"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

        # search across wish
        resp = test_client.get("/api/admin/families", params={"search": "Toys"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_matches_family_people(self, test_client: TestClient, admin_user, db: Session):
        """The global search also ORs across the family's people (name/note substrings, whole-value role)."""
        from app.models import Person, PersonRole

        families = _make_families(db, ["Smith Family", "Jones Family"])
        db.add_all(
            [
                Person(family_id=families[0].id, given_name="Maple", role=PersonRole.cat, age=3, note="fluffy"),
                Person(family_id=families[1].id, given_name="Ash", role=PersonRole.son, age=10),
            ]
        )
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search": "Maple"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Smith Family"

        # matches via role rather than any family field
        resp = test_client.get("/api/admin/families", params={"search": "son"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Jones Family"

        # role is a whole-value match (closed vocabulary), not a substring:
        # "so" does not match the role "son", and nothing else matches "so"
        resp = test_client.get("/api/admin/families", params={"search": "so"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_search_ignores_soft_deleted_people(self, test_client: TestClient, admin_user, db: Session):
        """The live list's people search only matches active people."""
        from app.models import Person, PersonRole

        families = _make_families(db, ["Smith Family"])
        db.add(Person(family_id=families[0].id, given_name="Ghost", role=PersonRole.cat, age=2, deleted_at=datetime.now(timezone.utc)))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search": "Ghost"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_targeted_filters_combine_with_and(self, test_client: TestClient, admin_user, db: Session):
        from app.models import FamilyVerificationStatus, WishLockLevel

        f1 = make_family(
            db,
            family_name="Smith Family",
            family_wish="Bicycle",
            contact_name="John Smith",
            phone_number="555-000-0001",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        f2 = make_family(
            db,
            family_name="Smith Family",
            family_wish="Coats",
            contact_name="Jane Doe",
            phone_number="555-000-0002",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        f3 = make_family(
            db,
            family_name="Jones Family",
            family_wish="Bicycle",
            contact_name="Bob Jones",
            phone_number="555-000-0003",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        db.add_all([f1, f2, f3])
        db.commit()
        _admin_login(test_client)

        # search_name="Smith" + search_wish="Bicycle" → only f1
        resp = test_client.get(
            "/api/admin/families",
            params={"search_name": "Smith", "search_wish": "Bicycle"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["contact_name"] == "John Smith"


class TestFamiliesVerificationStatus:
    def test_filter_verified(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["A", "B", "C"], ["verified", "pending", "verified"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"verification_status": "verified"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 2

    def test_filter_pending(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["A", "B"], ["verified", "pending"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"verification_status": "pending"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_filter_invalid_422(self, test_client: TestClient, admin_user):
        """An invalid verification_status value is rejected with 422, not a 500 from the DB."""
        _admin_login(test_client)
        resp = test_client.get("/api/admin/families", params={"verification_status": "bogus"})
        assert resp.status_code == 422


class TestFamiliesWishApprovalStatus:
    def test_filter_entering_wishes(self, test_client: TestClient, admin_user, db: Session):
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"wish_approval_status": "entering_wishes"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "A"

    def test_filter_waiting_referrer(self, test_client: TestClient, admin_user, db: Session):
        """The family lock with a pending review request filters separately from entering_wishes."""
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"wish_approval_status": "waiting_referrer"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "B"

    def test_filter_waiting_admin(self, test_client: TestClient, admin_user, db: Session):
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"wish_approval_status": "waiting_admin"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "C"

    def test_filter_fully_approved(self, test_client: TestClient, admin_user, db: Session):
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"wish_approval_status": "fully_approved"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "D"

    def test_filter_invalid_422(self, test_client: TestClient, admin_user, db: Session):
        """An invalid status value (incl. old lock values) is rejected with 422, not a 500 from the DB."""
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"wish_approval_status": "family"})
        assert resp.status_code == 422


class TestFamiliesSort:
    def test_sort_family_name_asc(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Charlie", "Alice", "Bob"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "family_name"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_sort_family_name_desc(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Charlie", "Alice", "Bob"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "-family_name"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Charlie", "Bob", "Alice"]

    def test_sort_address_asc(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Charlie", "Alice", "Bob"], addresses=["30 Cherry Road", "10 Apple Street", "20 Birch Lane"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "address"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_sort_address_desc(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Charlie", "Alice", "Bob"], addresses=["30 Cherry Road", "10 Apple Street", "20 Birch Lane"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "-address"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Charlie", "Bob", "Alice"]

    def test_sort_created_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import FamilyVerificationStatus

        # Explicit timestamps to avoid same-second collision
        now = datetime.now(timezone.utc)
        for i, name in enumerate(["First", "Second", "Third"]):
            make_family(
                db,
                family_wish="A wish",
                family_name=name,
                contact_name=f"Contact {i}",
                phone_number=f"555-111-{i:04d}",
                verification_status=FamilyVerificationStatus.verified,
                created_at=now + timedelta(seconds=i),
            )
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "-created_at"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        # Most recently created first
        assert names == ["Third", "Second", "First"]

    def test_sort_wish_approval_status(self, test_client: TestClient, admin_user, db: Session):
        """Approval status sorts by workflow progression (entering < waiting_referrer < waiting_admin < fully_approved)."""
        _make_family_approval_states(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "wish_approval_status"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["A", "B", "C", "D"]

        resp = test_client.get("/api/admin/families", params={"sort": "-wish_approval_status"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["D", "C", "B", "A"]


# =========================================================================
# People — search, sort
# =========================================================================


class TestPeopleSearch:
    def test_search_name(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        for name in ["Alice", "Bob", "Charlie"]:
            db.add(Person(family_id=family_record.id, given_name=name, age=10, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_name": "Bob"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Bob"

    def test_search_role(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        db.add(Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son))
        db.add(Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.mother))
        db.commit()
        _admin_login(test_client)

        # Role matches as a whole (case-insensitive) value, not a substring
        resp = test_client.get("/api/admin/people", params={"search_role": "Son"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        resp = test_client.get("/api/admin/people", params={"search_role": "SON"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        resp = test_client.get("/api/admin/people", params={"search_role": "so"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_search_note(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        db.add(Person(family_id=family_record.id, given_name="Alice", age=10, note="Allergic to peanuts", role=PersonRole.son))
        db.add(Person(family_id=family_record.id, given_name="Bob", age=10, note="", role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_note": "peanuts"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_by_wish(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Warm jacket size M"))
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Lego set"))

        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son)
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.practical, description="Backpack"))
        db.add(Wish(person_id=p2.id, type=WishType.fun, description="Art supplies"))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_wish": "Lego"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"

    def test_search_all_fields(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.daughter, note="Tall kid")
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Science kit"))
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Board game"))

        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son, note="Quiet")
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.practical, description="Jacket"))
        db.commit()
        _admin_login(test_client)

        # search across name
        resp = test_client.get("/api/admin/people", params={"search": "Alice"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

        # search across role (whole value — the "daugh" prefix matches nothing)
        resp = test_client.get("/api/admin/people", params={"search": "Daughter"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        resp = test_client.get("/api/admin/people", params={"search": "Daugh"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

        # search across note
        resp = test_client.get("/api/admin/people", params={"search": "Tall"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

        # search across wish description
        resp = test_client.get("/api/admin/people", params={"search": "Science"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_wish_search_with_non_id_sort(self, test_client: TestClient, admin_user, family_record, db: Session):
        # Two matching wishes still yield one person row, under any sort.
        from app.models import Person, PersonRole, Wish, WishType

        # Alice has two matching wishes; the EXISTS match counts her once.
        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Lego set"))
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Lego truck"))

        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son)
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.fun, description="Art supplies"))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_wish": "Lego", "sort": "given_name"})
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"

        # The broad `search` param goes through the same wish match.
        resp = test_client.get("/api/admin/people", params={"search": "Lego", "sort": "-age"})
        assert resp.status_code == 200, resp.text
        assert resp.json()["total"] == 1

    def test_targeted_filters_combine_with_and(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        # Alice: role="Daughter", wish="Lego"
        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.daughter)
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Lego set"))

        # Bob: role="Daughter", wish="Art"
        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.daughter)
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.fun, description="Art supplies"))

        # Charlie: role="Son", wish="Lego"
        p3 = Person(family_id=family_record.id, given_name="Charlie", age=10, role=PersonRole.son)
        db.add(p3)
        db.flush()
        db.add(Wish(person_id=p3.id, type=WishType.fun, description="Lego truck"))
        db.commit()
        _admin_login(test_client)

        # search_role="Daughter" + search_wish="Lego" → only Alice
        resp = test_client.get(
            "/api/admin/people",
            params={"search_role": "Daughter", "search_wish": "Lego"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"


class TestPeopleSort:
    def test_sort_given_name_asc(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        for name in ["Charlie", "Alice", "Bob"]:
            db.add(Person(family_id=family_record.id, given_name=name, age=10, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"sort": "given_name"})
        assert resp.status_code == 200
        names = [p["given_name"] for p in resp.json()["people"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_sort_age_desc(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        db.add(Person(family_id=family_record.id, given_name="A", age=5, role=PersonRole.son))
        db.add(Person(family_id=family_record.id, given_name="B", age=15, role=PersonRole.son))
        db.add(Person(family_id=family_record.id, given_name="C", age=10, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"sort": "-age"})
        assert resp.status_code == 200
        ages = [p["age"] for p in resp.json()["people"]]
        assert ages == [15, 10, 5]


# =========================================================================
# Users — sort
# =========================================================================


class TestUsersSort:
    def test_sort_display_name_asc(self, test_client: TestClient, admin_user, db: Session):
        _make_users(db, ["a@test.com", "b@test.com", "c@test.com"], ["Charlie", "Alice", "Bob"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/users", params={"sort": "display_name"})
        assert resp.status_code == 200
        names = [u["display_name"] for u in resp.json()["users"]]
        # Filter out admin user from conftest fixture
        non_admin = [n for n in names if n not in ("admin@test.com",)]
        # Should include Alice, Bob, Charlie in order
        assert "Alice" in non_admin
        assert non_admin.index("Alice") < non_admin.index("Bob") < non_admin.index("Charlie")

    def test_sort_email_desc(self, test_client: TestClient, admin_user, db: Session):
        _make_users(db, ["a@test.com", "b@test.com", "c@test.com"], ["A", "B", "C"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/users", params={"sort": "-email"})
        assert resp.status_code == 200
        emails = [u["email"] for u in resp.json()["users"]]
        # All emails should be present
        assert "c@test.com" in emails
        assert "a@test.com" in emails

    def test_sort_role_asc(self, test_client: TestClient, admin_user, db: Session):
        _make_users(
            db,
            ["a@test.com", "b@test.com", "c@test.com"],
            ["A", "B", "C"],
            ["delivery", "admin", "purchaser"],
        )
        _admin_login(test_client)

        resp = test_client.get("/api/admin/users", params={"sort": "role"})
        assert resp.status_code == 200
        assert resp.json()["total"] >= 3


# =========================================================================
# Wishes — wish_type filter, sort
# =========================================================================


class TestWishesWishType:
    def test_filter_adult(self, test_client: TestClient, admin_user, family_with_people, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        # Create an adult person with an adult wish
        adult = Person(family_id=family_with_people["family"].id, given_name="Adult", age=25, role=PersonRole.son)
        db.add(adult)
        db.flush()
        db.add(Wish(person_id=adult.id, type=WishType.adult, description="Laptop"))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/wishes", params={"wish_type": "adult"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["wishes"][0]["type"] == "adult"

    def test_filter_practical(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)

        resp = test_client.get("/api/admin/wishes", params={"wish_type": "practical"})
        assert resp.status_code == 200
        body = resp.json()
        # family_with_people has 2 children, each with 1 practical wish
        assert body["total"] == 2
        assert all(w["type"] == "practical" for w in body["wishes"])

    def test_filter_fun(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)

        resp = test_client.get("/api/admin/wishes", params={"wish_type": "fun"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2
        assert all(w["type"] == "fun" for w in body["wishes"])


class TestWishesSort:
    def test_sort_description_asc(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)

        # Filter to a specific person to get predictable results
        person_id = family_with_people["people"][0].id
        resp = test_client.get("/api/admin/wishes", params={"sort": "description", "person_id": person_id})
        assert resp.status_code == 200
        descs = [w["description"] for w in resp.json()["wishes"]]
        assert descs == sorted(descs)

    def test_sort_type_asc(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)

        # Filter to a specific person for predictable results
        person_id = family_with_people["people"][0].id
        resp = test_client.get("/api/admin/wishes", params={"sort": "type", "person_id": person_id})
        assert resp.status_code == 200
        types = [w["type"] for w in resp.json()["wishes"]]
        # PostgreSQL sorts enums by their DB definition order: adult < practical < fun
        assert types == ["practical", "fun"]

    def test_sort_id_desc(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)

        resp = test_client.get("/api/admin/wishes", params={"sort": "-id"})
        assert resp.status_code == 200
        ids = [w["id"] for w in resp.json()["wishes"]]
        assert ids == sorted(ids, reverse=True)


# =========================================================================
# Invites — search, sort
# =========================================================================


class TestInvitesSearch:
    def test_search_by_code(self, test_client: TestClient, admin_user, db: Session):
        from app.models import ReferrerInviteToken

        now = datetime.now(timezone.utc)
        t1 = ReferrerInviteToken(
            code="KRI-ABC123",
            family_limit=10,
            expires_at=now + timedelta(days=30),
            created_by_admin_id=admin_user.id,
        )
        t2 = ReferrerInviteToken(
            code="KRI-XYZ987",
            family_limit=5,
            expires_at=now + timedelta(days=30),
            created_by_admin_id=admin_user.id,
        )
        db.add_all([t1, t2])
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/invites", params={"search": "ABC"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["invites"][0]["code"] == "KRI-ABC123"

    def test_search_by_locked_email(self, test_client: TestClient, admin_user, db: Session):
        from app.models import ReferrerInviteToken

        now = datetime.now(timezone.utc)
        t1 = ReferrerInviteToken(
            code="KRI-LK0001",
            family_limit=10,
            locked_email="test@example.com",
            expires_at=now + timedelta(days=30),
            created_by_admin_id=admin_user.id,
        )
        t2 = ReferrerInviteToken(
            code="KRI-LK0002",
            family_limit=5,
            locked_email="other@example.com",
            expires_at=now + timedelta(days=30),
            created_by_admin_id=admin_user.id,
        )
        db.add_all([t1, t2])
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/invites", params={"search": "test@"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1


class TestInvitesSort:
    def test_sort_code_asc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import ReferrerInviteToken

        now = datetime.now(timezone.utc)
        for code in ["KRI-ZZZ000", "KRI-AAA000", "KRI-MMM000"]:
            db.add(
                ReferrerInviteToken(
                    code=code,
                    family_limit=10,
                    expires_at=now + timedelta(days=30),
                    created_by_admin_id=admin_user.id,
                )
            )
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/invites", params={"sort": "code"})
        assert resp.status_code == 200
        codes = [i["code"] for i in resp.json()["invites"]]
        assert codes == sorted(codes)

    def test_sort_created_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import ReferrerInviteToken

        now = datetime.now(timezone.utc)
        for i, code in enumerate(["KRI-FIRST0", "KRI-SECO00", "KRI-THIRD0"]):
            db.add(
                ReferrerInviteToken(
                    code=code,
                    family_limit=10,
                    expires_at=now + timedelta(days=30),
                    created_by_admin_id=admin_user.id,
                    created_at=now + timedelta(seconds=i),
                )
            )
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/invites", params={"sort": "-created_at"})
        assert resp.status_code == 200
        codes = [i["code"] for i in resp.json()["invites"]]
        assert codes == ["KRI-THIRD0", "KRI-SECO00", "KRI-FIRST0"]


# =========================================================================
# Deleted endpoints — sort by deleted_at DESC
# =========================================================================


class TestDeletedReferrersSort:
    def test_deleted_sorted_by_deleted_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import Referrer

        r1 = Referrer(name="First", family_limit=10, phone_number="555", family_invite_code="KFI-DEL001")
        r2 = Referrer(name="Second", family_limit=10, phone_number="555", family_invite_code="KFI-DEL002")
        db.add_all([r1, r2])
        db.commit()

        # Delete r2 first, then r1 (so r1 has later deleted_at)
        now1 = datetime(2025, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        now2 = datetime(2025, 1, 2, 12, 0, 0, tzinfo=timezone.utc)
        r2.deleted_at = now1
        r1.deleted_at = now2
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers/deleted")
        assert resp.status_code == 200
        names = [r["name"] for r in resp.json()["referrers"]]
        # r1 (deleted later) should come first
        assert names == ["First", "Second"]


class TestDeletedFamiliesSort:
    def test_deleted_sorted_by_deleted_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.models import FamilyVerificationStatus

        f1 = make_family(db, family_name="First", family_wish="W", contact_name="C", verification_status=FamilyVerificationStatus.verified)
        f2 = make_family(db, family_name="Second", family_wish="W", contact_name="C", verification_status=FamilyVerificationStatus.verified)
        db.add_all([f1, f2])
        db.commit()

        now1 = datetime(2025, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        now2 = datetime(2025, 1, 2, 12, 0, 0, tzinfo=timezone.utc)
        f2.deleted_at = now1
        f1.deleted_at = now2
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families/deleted")
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["First", "Second"]


class TestDeletedPeopleSort:
    def test_deleted_sorted_by_deleted_at_desc(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        p1 = Person(family_id=family_record.id, given_name="First", age=10, role=PersonRole.son)
        p2 = Person(family_id=family_record.id, given_name="Second", age=10, role=PersonRole.son)
        db.add_all([p1, p2])
        db.commit()

        now1 = datetime(2025, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        now2 = datetime(2025, 1, 2, 12, 0, 0, tzinfo=timezone.utc)
        p2.deleted_at = now1
        p1.deleted_at = now2
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people/deleted")
        assert resp.status_code == 200
        names = [p["given_name"] for p in resp.json()["people"]]
        assert names == ["First", "Second"]


class TestDeletedUsersSort:
    def test_deleted_sorted_by_deleted_at_desc(self, test_client: TestClient, admin_user, db: Session):
        from app.auth import get_password_hash
        from app.models import User, UserRole

        u1 = User(email="first@test.com", hashed_password=get_password_hash("Pass123!"), role=UserRole.purchaser, display_name="First")
        u2 = User(email="second@test.com", hashed_password=get_password_hash("Pass123!"), role=UserRole.purchaser, display_name="Second")
        db.add_all([u1, u2])
        db.commit()

        now1 = datetime(2025, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        now2 = datetime(2025, 1, 2, 12, 0, 0, tzinfo=timezone.utc)
        u2.deleted_at = now1
        u1.deleted_at = now2
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/users/deleted")
        assert resp.status_code == 200
        names = [u["display_name"] for u in resp.json()["users"]]
        assert names == ["First", "Second"]


# =========================================================================
# Deleted endpoints — search/filter/sort params
# (regression: these params were previously declared only on the live
# endpoints; FastAPI silently dropped them on the /deleted variants)
#
# Deleted state is created through the real DELETE endpoints so the cascade
# (people/wishes soft-deleted) is part of the state under test.
# =========================================================================


class TestDeletedFamiliesFiltering:
    def _make_deleted_families(self, test_client: TestClient, db: Session, names: list[str], **kwargs):
        families = _make_families(db, names, **kwargs)
        _admin_login(test_client)
        _delete_families_api(test_client, families)
        return families

    def test_search_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Smith Family", "Jones Family", "Brown Family"])

        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "Jones"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Jones Family"

    def test_search_contact(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Smith Family", "Jones Family"])

        resp = test_client.get("/api/admin/families/deleted", params={"search_contact": "Contact 1"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_phone(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Smith Family", "Jones Family"])

        resp = test_client.get("/api/admin/families/deleted", params={"search_phone": "111-0001"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_address(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Smith Family", "Jones Family"], addresses=["10 Oak Street", "22 Pine Avenue"])

        resp = test_client.get("/api/admin/families/deleted", params={"search_address": "Pine"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Jones Family"

    def test_search_wish(self, test_client: TestClient, admin_user, db: Session):
        """Wish search matches the family wish even though the cascade soft-deleted it."""
        from app.models import FamilyVerificationStatus, WishLockLevel

        f1 = make_family(
            db,
            family_name="Alpha",
            family_wish="Bicycle for the kids",
            contact_name="C1",
            phone_number="555-000-0001",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        f2 = make_family(
            db,
            family_name="Beta",
            family_wish="Winter coats please",
            contact_name="C2",
            phone_number="555-000-0002",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.family,
        )
        db.add_all([f1, f2])
        db.commit()
        _admin_login(test_client)
        _delete_families_api(test_client, [f1, f2])

        resp = test_client.get("/api/admin/families/deleted", params={"search_wish": "Bicycle"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Alpha"

    def test_search_all_fields(self, test_client: TestClient, admin_user, db: Session):
        from app.response_builders import attach_family_wish

        families = _make_families(db, ["Smith Family", "Jones Family"])
        for f in families:
            attach_family_wish(db, f, "Toys and games" if f.family_name == "Smith Family" else "School supplies")
        db.commit()
        _admin_login(test_client)
        _delete_families_api(test_client, families)

        for value in ("Jones", "Contact 1", "111-0001", "Toys"):
            resp = test_client.get("/api/admin/families/deleted", params={"search": value})
            assert resp.status_code == 200
            assert resp.json()["total"] == 1, f"search={value!r} should match exactly one family"

    def test_search_ignores_soft_deleted_people(self, test_client: TestClient, admin_user, db: Session):
        """The people-search term matches active roster rows only — never a deleted family's former roster."""
        from app.models import Person, PersonRole

        families = _make_families(db, ["Smith Family"])
        db.add(Person(family_id=families[0].id, given_name="Maple", role=PersonRole.cat, age=3))
        db.commit()
        _admin_login(test_client)
        _delete_families_api(test_client, families)

        resp = test_client.get("/api/admin/families/deleted", params={"search": "Maple"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_verification_status_filter(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["A", "B", "C"], statuses=["verified", "pending", "verified"])

        resp = test_client.get("/api/admin/families/deleted", params={"verification_status": "pending"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "B"

    def test_wish_approval_status_filter(self, test_client: TestClient, admin_user, db: Session):
        families = _make_family_approval_states(db)
        _admin_login(test_client)
        _delete_families_api(test_client, families)

        resp = test_client.get("/api/admin/families/deleted", params={"wish_approval_status": "waiting_referrer"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "B"

    def test_min_max_person_count(self, test_client: TestClient, admin_user, db: Session):
        """Person-count filter reads the full roster, which the cascade soft-deletes."""
        from app.models import Person, PersonRole

        f1 = make_family(
            db,
            family_name="Big Family",
            family_wish="W",
            contact_name="C1",
            phone_number="555-222-0001",
        )
        f2 = make_family(
            db,
            family_name="Small Family",
            family_wish="W",
            contact_name="C2",
            phone_number="555-222-0002",
        )
        db.add_all([f1, f2])
        db.commit()
        # Two persons in f1, none in f2
        db.add(Person(family_id=f1.id, given_name="P1", age=10, role=PersonRole.son))
        db.add(Person(family_id=f1.id, given_name="P2", age=12, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)
        _delete_families_api(test_client, [f1, f2])

        resp = test_client.get("/api/admin/families/deleted", params={"min_person_count": 1})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Big Family"

        resp = test_client.get("/api/admin/families/deleted", params={"max_person_count": 1})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Small Family"

    def test_sort_family_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Charlie", "Alice", "Bob"])

        resp = test_client.get("/api/admin/families/deleted", params={"sort": "family_name"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Alice", "Bob", "Charlie"]

        resp = test_client.get("/api/admin/families/deleted", params={"sort": "-family_name"})
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Charlie", "Bob", "Alice"]

    def test_filter_and_sort_combined(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_families(test_client, db, ["Smith A", "Smith B", "Jones A"])

        resp = test_client.get(
            "/api/admin/families/deleted",
            params={"search_name": "Smith", "sort": "-family_name"},
        )
        assert resp.status_code == 200
        names = [f["family_name"] for f in resp.json()["families"]]
        assert names == ["Smith B", "Smith A"]


class TestDeletedPeopleFiltering:
    def _make_deleted_people(self, test_client: TestClient, db: Session, family, specs: list[tuple[str, int, str, str | None]]) -> list:
        """Create people, then soft-delete them through the real API endpoint.

        The cascade soft-deletes the people's wishes — the /deleted list
        must stay searchable by that (now soft-deleted) wish text.
        """
        from app.models import Person, PersonRole

        people = []
        for name, age, role, note in specs:
            p = Person(family_id=family.id, given_name=name, age=age, role=PersonRole[role], note=note or "")
            db.add(p)
            people.append(p)
        db.commit()
        _admin_login(test_client)
        _delete_people_api(test_client, people)
        return people

    def test_search_name(self, test_client: TestClient, admin_user, family_record, db: Session):
        self._make_deleted_people(
            test_client, db, family_record, [("Alice", 10, "son", None), ("Bob", 10, "son", None), ("Charlie", 10, "son", None)]
        )

        resp = test_client.get("/api/admin/people/deleted", params={"search_name": "Bob"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Bob"

    def test_search_role(self, test_client: TestClient, admin_user, family_record, db: Session):
        self._make_deleted_people(test_client, db, family_record, [("Alice", 30, "mother", None), ("Bob", 10, "son", None)])

        resp = test_client.get("/api/admin/people/deleted", params={"search_role": "Son"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_note(self, test_client: TestClient, admin_user, family_record, db: Session):
        self._make_deleted_people(test_client, db, family_record, [("Alice", 10, "son", "Allergic to peanuts"), ("Bob", 10, "son", None)])

        resp = test_client.get("/api/admin/people/deleted", params={"search_note": "peanuts"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1

    def test_search_wish(self, test_client: TestClient, admin_user, family_record, db: Session):
        """Wish search matches the person's wishes even though the cascade soft-deleted them."""
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Lego set"))
        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son)
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.practical, description="Backpack"))
        db.commit()
        _admin_login(test_client)
        _delete_people_api(test_client, [p1, p2])

        resp = test_client.get("/api/admin/people/deleted", params={"search_wish": "Lego"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"

    def test_search_all_fields(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.daughter, note="Tall kid")
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Science kit"))
        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son, note="Quiet")
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.practical, description="Jacket"))
        db.commit()
        _admin_login(test_client)
        _delete_people_api(test_client, [p1, p2])

        for value in ("Alice", "Daughter", "Tall", "Science"):
            resp = test_client.get("/api/admin/people/deleted", params={"search": value})
            assert resp.status_code == 200
            assert resp.json()["total"] == 1, f"search={value!r} should match exactly one person"

    def test_min_max_age(self, test_client: TestClient, admin_user, family_record, db: Session):
        self._make_deleted_people(test_client, db, family_record, [("A", 5, "son", None), ("B", 10, "son", None), ("C", 15, "son", None)])

        resp = test_client.get("/api/admin/people/deleted", params={"min_age": 10})
        assert resp.status_code == 200
        assert resp.json()["total"] == 2

        resp = test_client.get("/api/admin/people/deleted", params={"min_age": 10, "max_age": 10})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "B"

    def test_sort_given_name(self, test_client: TestClient, admin_user, family_record, db: Session):
        self._make_deleted_people(
            test_client, db, family_record, [("Charlie", 10, "son", None), ("Alice", 10, "son", None), ("Bob", 10, "son", None)]
        )

        resp = test_client.get("/api/admin/people/deleted", params={"sort": "given_name"})
        assert resp.status_code == 200
        names = [p["given_name"] for p in resp.json()["people"]]
        assert names == ["Alice", "Bob", "Charlie"]

        resp = test_client.get("/api/admin/people/deleted", params={"sort": "-age"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 3

    def test_wish_search_with_non_id_sort(self, test_client: TestClient, admin_user, family_record, db: Session):
        """The deleted view shares the live list's wish match.

        Alice's two matching wishes are cascade soft-deleted with her, so the
        EXISTS match must not filter Wish.deleted_at — and she still counts
        once.
        """
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p1)
        db.flush()
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Lego set"))
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Lego truck"))
        p2 = Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son)
        db.add(p2)
        db.flush()
        db.add(Wish(person_id=p2.id, type=WishType.fun, description="Art supplies"))
        db.commit()
        _admin_login(test_client)
        _delete_people_api(test_client, [p1, p2])

        resp = test_client.get("/api/admin/people/deleted", params={"search_wish": "Lego", "sort": "given_name"})
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"

    def test_filter_and_sort_combined(self, test_client: TestClient, admin_user, family_record, db: Session):
        # Alice and Bob are daughters, Charlie is a son
        self._make_deleted_people(
            test_client,
            db,
            family_record,
            [("Alice", 10, "daughter", None), ("Bob", 12, "daughter", None), ("Charlie", 8, "son", None)],
        )

        resp = test_client.get(
            "/api/admin/people/deleted",
            params={"search_role": "Daughter", "sort": "given_name"},
        )
        assert resp.status_code == 200
        names = [p["given_name"] for p in resp.json()["people"]]
        assert names == ["Alice", "Bob"]


class TestDeletedReferrersFiltering:
    def _make_deleted_referrers(self, test_client: TestClient, db: Session, names: list[str], statuses: list[str] | None = None):
        referrers = _make_referrers(db, names, statuses)
        _admin_login(test_client)
        _delete_referrers_api(test_client, referrers)
        return referrers

    def test_search_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_referrers(test_client, db, ["Alpha Org", "Beta Org", "Gamma Org"])

        resp = test_client.get("/api/admin/referrers/deleted", params={"search": "Beta"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["referrers"][0]["name"] == "Beta Org"

    def test_approval_status_filter(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_referrers(test_client, db, ["A", "B", "C"], ["approved", "pending", "approved"])

        resp = test_client.get("/api/admin/referrers/deleted", params={"approval_status": "pending"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["referrers"][0]["name"] == "B"

    def test_sort_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_referrers(test_client, db, ["Charlie", "Alice", "Bob"])

        resp = test_client.get("/api/admin/referrers/deleted", params={"sort": "name"})
        assert resp.status_code == 200
        names = [r["name"] for r in resp.json()["referrers"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_search_and_status_combined(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_referrers(
            test_client, db, ["Alpha Approved", "Alpha Pending", "Beta Approved"], ["approved", "pending", "approved"]
        )

        resp = test_client.get("/api/admin/referrers/deleted", params={"search": "Alpha", "approval_status": "approved"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["referrers"][0]["name"] == "Alpha Approved"


class TestDeletedUsersFiltering:
    def _make_deleted_users(
        self, test_client: TestClient, db: Session, emails: list[str], display_names: list[str], roles: list[str] | None = None
    ) -> list:
        users = _make_users(db, emails, display_names, roles)
        _admin_login(test_client)
        _delete_users_api(test_client, users)
        return users

    def test_search_email(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_users(test_client, db, ["alpha@test.com", "beta@test.com"], ["Alpha", "Beta"])

        resp = test_client.get("/api/admin/users/deleted", params={"search": "alpha@"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["users"][0]["email"] == "alpha@test.com"

    def test_search_display_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_users(test_client, db, ["a@test.com", "b@test.com"], ["Alice", "Bob"])

        resp = test_client.get("/api/admin/users/deleted", params={"search": "ali"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["users"][0]["display_name"] == "Alice"

    def test_roles_filter(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_users(test_client, db, ["a@test.com", "b@test.com"], ["A", "B"], ["delivery", "purchaser"])

        resp = test_client.get("/api/admin/users/deleted", params={"roles": "delivery"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["users"][0]["email"] == "a@test.com"

    def test_sort_display_name(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_users(test_client, db, ["a@test.com", "b@test.com", "c@test.com"], ["Charlie", "Alice", "Bob"])

        resp = test_client.get("/api/admin/users/deleted", params={"sort": "display_name"})
        assert resp.status_code == 200
        names = [u["display_name"] for u in resp.json()["users"]]
        assert names == ["Alice", "Bob", "Charlie"]

    def test_search_and_roles_combined(self, test_client: TestClient, admin_user, db: Session):
        self._make_deleted_users(
            test_client,
            db,
            ["alpha@test.com", "beta@test.com", "gamma@test.com"],
            ["Alpha One", "Beta One", "Gamma Two"],
            ["delivery", "delivery", "purchaser"],
        )

        resp = test_client.get("/api/admin/users/deleted", params={"search": "One", "roles": "delivery"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 2


# =========================================================================
# Combined filters
# =========================================================================


class TestCombinedFilters:
    def test_referrers_search_and_status(self, test_client: TestClient, admin_user, db: Session):
        _make_referrers(db, ["Alpha Approved", "Alpha Pending", "Beta Approved"], ["approved", "pending", "approved"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/referrers", params={"search": "Alpha", "approval_status": "approved"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["referrers"][0]["name"] == "Alpha Approved"

    def test_families_search_and_lock_level(self, test_client: TestClient, admin_user, db: Session):
        _make_families(db, ["Smith A", "Smith B"], lock_levels=["family", "admin"])
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"search": "Smith", "wish_approval_status": "fully_approved"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Smith B"


# =========================================================================
# display_id sort / filter (families and people)
# =========================================================================


def _display_id_tree(db: Session):
    """A ref2 family created first, two ref1 families, an orphan, and a pending ref1 family."""
    from app.models import FamilyVerificationStatus

    refs = _make_referrers(db, ["Ref One", "Ref Two"])
    ref1, ref2 = refs

    def fam(name, referrer_id, status=FamilyVerificationStatus.verified):
        f = make_family(
            db,
            family_wish="A wish",
            family_name=name,
            contact_name=f"{name} Contact",
            phone_number="555-222-0000",
            referrer_id=referrer_id,
            verification_status=status,
        )
        db.add(f)
        return f

    f_ref2 = fam("Ref2 First", ref2.id)
    f_ref1_a = fam("Ref1 A", ref1.id)
    f_ref1_b = fam("Ref1 B", ref1.id)
    f_orphan = fam("Orphan", None)
    f_pending = fam("Pending", ref1.id, FamilyVerificationStatus.pending)
    db.commit()
    for f in (f_ref2, f_ref1_a, f_ref1_b, f_orphan, f_pending):
        db.refresh(f)
    return {
        "ref1": ref1,
        "ref2": ref2,
        "ref2_first": f_ref2,
        "ref1_a": f_ref1_a,
        "ref1_b": f_ref1_b,
        "orphan": f_orphan,
        "pending": f_pending,
    }


class TestFamiliesDisplayIdSort:
    def test_display_id_asc_orders_by_referrer_then_position(self, test_client: TestClient, admin_user, db: Session):
        tree = _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "display_id"})
        assert resp.status_code == 200
        got = [(f["display_id"], f["family_name"]) for f in resp.json()["families"]]
        assert got == [
            ("0-1", "Orphan"),
            (f"{tree['ref1'].id}-1", "Ref1 A"),
            (f"{tree['ref1'].id}-2", "Ref1 B"),
            (f"{tree['ref2'].id}-1", "Ref2 First"),
            ("PENDING", "Pending"),
        ]

    def test_display_id_desc_reverses_enumerated_unenumerated_last(self, test_client: TestClient, admin_user, db: Session):
        tree = _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "-display_id"})
        assert resp.status_code == 200
        got = [(f["display_id"], f["family_name"]) for f in resp.json()["families"]]
        assert got == [
            (f"{tree['ref2'].id}-1", "Ref2 First"),
            (f"{tree['ref1'].id}-2", "Ref1 B"),
            (f"{tree['ref1'].id}-1", "Ref1 A"),
            ("0-1", "Orphan"),
            ("PENDING", "Pending"),
        ]

    def test_display_id_sort_keeps_global_positions_under_referrer_filter(self, test_client: TestClient, admin_user, db: Session):
        tree = _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"sort": "display_id", "referrer_id": tree["ref1"].id})
        assert resp.status_code == 200
        got = [f["display_id"] for f in resp.json()["families"]]
        assert got == [f"{tree['ref1'].id}-1", f"{tree['ref1'].id}-2", "PENDING"]


class TestFamiliesDisplayIdFilter:
    def test_prefix_matches_one_family(self, test_client: TestClient, admin_user, db: Session):
        tree = _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"display_id": f"{tree['ref1'].id}-2"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total"] == 1
        assert body["families"][0]["family_name"] == "Ref1 B"

    def test_referrer_prefix_matches_its_verified_families_only(self, test_client: TestClient, admin_user, db: Session):
        tree = _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"display_id": str(tree["ref1"].id)})
        assert resp.status_code == 200
        names = sorted(f["family_name"] for f in resp.json()["families"])
        assert names == ["Ref1 A", "Ref1 B"]  # pending family never matches

    def test_segment_boundary(self, test_client: TestClient, admin_user, db: Session):
        from app.models import FamilyVerificationStatus

        refs = _make_referrers(db, ["Boundary Ref"])
        for i in range(10):
            db.add(
                make_family(
                    db,
                    family_wish="A wish",
                    family_name=f"Fam {i + 1}",
                    contact_name="Contact",
                    phone_number="555-333-0000",
                    referrer_id=refs[0].id,
                    verification_status=FamilyVerificationStatus.verified,
                )
            )
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"display_id": f"{refs[0].id}-1"})
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "Fam 1"

    def test_filter_works_without_display_id_column(self, test_client: TestClient, admin_user, db: Session):
        _display_id_tree(db)
        _admin_login(test_client)

        resp = test_client.get("/api/admin/families", params={"display_id": "0-1", "columns": "id,family_name"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == "Orphan"


class TestPeopleDisplayIdSort:
    def _people_tree(self, db: Session):
        from app.models import FamilyVerificationStatus, Person, PersonRole

        refs = _make_referrers(db, ["P Ref One", "P Ref Two"])
        ref1, ref2 = refs
        fam_b = make_family(
            db,
            family_wish="B wish",
            family_name="B Fam",
            contact_name="B",
            phone_number="555-444-0001",
            referrer_id=ref2.id,
            verification_status=FamilyVerificationStatus.verified,
        )
        fam_a = make_family(
            db,
            family_wish="A wish",
            family_name="A Fam",
            contact_name="A",
            phone_number="555-444-0002",
            referrer_id=ref1.id,
            verification_status=FamilyVerificationStatus.verified,
        )
        db.add_all([fam_b, fam_a])
        db.flush()
        people = {}
        for key, fam, name in [
            ("b1", fam_b, "B One"),
            ("a1", fam_a, "A One"),
            ("a2", fam_a, "A Two"),
            ("b2", fam_b, "B Two"),
        ]:
            p = Person(family_id=fam.id, given_name=name, age=9, role=PersonRole.son)
            db.add(p)
            people[key] = p
        db.commit()
        for p in people.values():
            db.refresh(p)
        return {"ref1": ref1, "ref2": ref2, **people}

    def test_display_id_asc_and_desc(self, test_client: TestClient, admin_user, db: Session):
        tree = self._people_tree(db)
        _admin_login(test_client)

        asc = test_client.get("/api/admin/people", params={"sort": "display_id"}).json()
        assert [(p["display_id"], p["given_name"]) for p in asc["people"]] == [
            (f"{tree['ref1'].id}-1-1", "A One"),
            (f"{tree['ref1'].id}-1-2", "A Two"),
            (f"{tree['ref2'].id}-1-1", "B One"),
            (f"{tree['ref2'].id}-1-2", "B Two"),
        ]
        desc = test_client.get("/api/admin/people", params={"sort": "-display_id"}).json()
        assert [p["given_name"] for p in desc["people"]] == ["B Two", "B One", "A Two", "A One"]

    def test_display_id_filter_prefix_and_segment(self, test_client: TestClient, admin_user, family_record, db: Session):
        from app.models import Person, PersonRole

        for i in range(10):
            db.add(Person(family_id=family_record.id, given_name=f"Kid {i + 1}", age=9, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        one = test_client.get("/api/admin/people", params={"display_id": "0-1-1"}).json()
        assert one["total"] == 1 and one["people"][0]["given_name"] == "Kid 1"
        fam = test_client.get("/api/admin/people", params={"display_id": "0-1"}).json()
        assert fam["total"] == 10
        scoped = test_client.get("/api/admin/people", params={"display_id": "0-1-2", "family_id": family_record.id}).json()
        assert scoped["total"] == 1 and scoped["people"][0]["given_name"] == "Kid 2"

    def test_display_id_sort_with_wish_search(self, test_client: TestClient, admin_user, family_record, db: Session):
        # Regression: the wish-search path used to LEFT JOIN Wish and dedupe with
        # DISTINCT over person.*, which 500s on any family-column ORDER BY
        # (sort=display_id). Wish conditions are EXISTS subqueries now.
        from app.models import Person, PersonRole, Wish, WishType

        p1 = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p1)
        db.flush()
        # Two matching wishes so a join would really duplicate the row.
        db.add(Wish(person_id=p1.id, type=WishType.fun, description="Lego set"))
        db.add(Wish(person_id=p1.id, type=WishType.practical, description="Lego truck"))
        db.add(Person(family_id=family_record.id, given_name="Bob", age=10, role=PersonRole.son))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_wish": "Lego", "sort": "display_id"})
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["people"][0]["given_name"] == "Alice"

        # The broad `search` param goes through the same path.
        resp = test_client.get("/api/admin/people", params={"search": "Lego", "sort": "-display_id"})
        assert resp.status_code == 200, resp.text
        assert resp.json()["total"] == 1

    def test_wish_search_matches_soft_deleted_wishes(self, test_client: TestClient, admin_user, family_record, db: Session):
        # The /deleted people list relies on cascade-soft-deleted wish text
        # matching search_wish, so the wish condition must not filter deleted_at.
        from app.models import Person, PersonRole, Wish, WishType

        p = Person(family_id=family_record.id, given_name="Alice", age=10, role=PersonRole.son)
        db.add(p)
        db.flush()
        db.add(Wish(person_id=p.id, type=WishType.fun, description="Lego set", deleted_at=datetime.now(timezone.utc)))
        db.commit()
        _admin_login(test_client)

        resp = test_client.get("/api/admin/people", params={"search_wish": "Lego"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
