"""Tests for admin wish CRUD endpoints."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy.orm import Session

from app.models import (
    ClaimPaymentStatus,
    CommitmentType,
    Family,
    FamilyClaim,
    FamilyVerificationStatus,
    Person,
    PersonRole,
    Referrer,
    ReferrerApprovalStatus,
    User,
    UserRole,
    Wish,
    WishLockLevel,
    WishType,
)
from app.search_sort import pacific_today
from tests.conftest import make_family


@pytest.fixture()
def wish_tree(db: Session):
    """Create a referrer → family → person → wishes tree for testing."""
    from app.auth import get_password_hash

    ref = Referrer(
        name="Wish Referrer",
        family_limit=10,
        phone_number="555-000-0001",
        family_invite_code="KFI-WISH01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)

    fam = make_family(
        db,
        referrer_id=ref.id,
        family_name="Wish Family",
        family_wish="Warm clothes",
        contact_name="Wish Contact",
        phone_number="555-000-0002",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    person = Person(
        family_id=fam.id,
        given_name="WishChild",
        age=10,
        role=PersonRole.son,
    )
    db.add(person)
    db.flush()

    w1 = Wish(person_id=person.id, type=WishType.practical, description="A backpack", size="Medium")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A doll")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(w1)
    db.refresh(w2)

    admin = User(
        email="wish_admin@test.com",
        hashed_password=get_password_hash("AdminPass123!"),
        role=UserRole.admin,
        display_name=None,
    )
    db.add(admin)
    db.commit()
    db.refresh(admin)

    return {
        "referrer": ref,
        "family": fam,
        "person": person,
        "wishes": [w1, w2],
        "admin": admin,
    }


@pytest.fixture()
def second_family_with_wishes(db: Session, wish_tree):
    """Second family with wishes for filter tests."""
    fam2 = make_family(
        db,
        referrer_id=wish_tree["referrer"].id,
        family_name="Second Family",
        family_wish="Food",
        contact_name="Second Contact",
        phone_number="555-000-0003",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)

    person2 = Person(
        family_id=fam2.id,
        given_name="SecondChild",
        age=12,
        role=PersonRole.son,
    )
    db.add(person2)
    db.flush()

    w3 = Wish(person_id=person2.id, type=WishType.practical, description="New shoes", size="3Y")
    w4 = Wish(person_id=person2.id, type=WishType.fun, description="A football")
    db.add_all([w3, w4])
    db.commit()
    db.refresh(w3)
    db.refresh(w4)

    return {"family": fam2, "person": person2, "wishes": [w3, w4]}


@pytest.fixture()
def sort_tree(db: Session):
    """Three families under two referrers with interleaved wish ids.

    ``fam_c`` (under ``ref2``) is created first so it has the lowest
    family id, while the referrer group must still sort it last. Person
    wishes are inserted interleaved across families so plain wish-id
    order differs from the grouped default.
    """
    ref1 = Referrer(
        name="Sort Ref 1",
        family_limit=10,
        phone_number="555-3000-0001",
        family_invite_code="KFI-SORT01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    ref2 = Referrer(
        name="Sort Ref 2",
        family_limit=10,
        phone_number="555-3000-0002",
        family_invite_code="KFI-SORT02",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add_all([ref1, ref2])
    db.flush()

    def new_family(name, referrer_id, phone):
        fam = make_family(
            db,
            family_wish=f"{name} family wish",
            referrer_id=referrer_id,
            family_name=name,
            contact_name=f"{name} Contact",
            phone_number=phone,
            verification_status=FamilyVerificationStatus.verified,
        )
        db.flush()
        return fam

    fam_c = new_family("Sort Family C", ref2.id, "555-3000-0003")
    fam_a = new_family("Sort Family A", ref1.id, "555-3000-0004")
    fam_b = new_family("Sort Family B", ref1.id, "555-3000-0005")

    def new_person(family, name):
        p = Person(family_id=family.id, given_name=name, age=10, role=PersonRole.son)
        db.add(p)
        db.flush()
        return p

    a1, a2 = new_person(fam_a, "Sort A One"), new_person(fam_a, "Sort A Two")
    c1, c2 = new_person(fam_c, "Sort C One"), new_person(fam_c, "Sort C Two")
    b1, b2 = new_person(fam_b, "Sort B One"), new_person(fam_b, "Sort B Two")

    def new_wish(person, wtype, label):
        w = Wish(person_id=person.id, type=wtype, description=f"Sort {label}")
        db.add(w)
        db.flush()
        return w

    # Interleaved inserts so wish ids alternate across families
    wishes = {
        "a1_practical": new_wish(a1, WishType.practical, "A1 practical"),
        "c1_practical": new_wish(c1, WishType.practical, "C1 practical"),
        "b1_practical": new_wish(b1, WishType.practical, "B1 practical"),
        "a1_fun": new_wish(a1, WishType.fun, "A1 fun"),
        "c1_fun": new_wish(c1, WishType.fun, "C1 fun"),
        "b1_fun": new_wish(b1, WishType.fun, "B1 fun"),
        "a2_practical": new_wish(a2, WishType.practical, "A2 practical"),
        "c2_practical": new_wish(c2, WishType.practical, "C2 practical"),
        "b2_practical": new_wish(b2, WishType.practical, "B2 practical"),
        "a2_fun": new_wish(a2, WishType.fun, "A2 fun"),
        "c2_fun": new_wish(c2, WishType.fun, "C2 fun"),
        "b2_fun": new_wish(b2, WishType.fun, "B2 fun"),
    }

    family_wishes = {}
    for label, family in (("a", fam_a), ("b", fam_b), ("c", fam_c)):
        w = db.query(Wish).filter(Wish.family_id == family.id, Wish.type == WishType.family).first()
        assert w is not None
        family_wishes[label] = w

    return {
        "ref1": ref1,
        "ref2": ref2,
        "fam_a": fam_a,
        "fam_b": fam_b,
        "fam_c": fam_c,
        "family_wishes": family_wishes,
        "wishes": wishes,
    }


@pytest.fixture()
def unassigned_tree(db: Session):
    """One assigned and one unassigned family, each with only its family wish.

    The unassigned family is created last so it has the higher family id,
    while the grouped order must still place it first.
    """
    ref = Referrer(
        name="Unassigned Sort Referrer",
        family_limit=10,
        phone_number="555-5000-0001",
        family_invite_code="KFI-UNAS01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.flush()

    assigned = make_family(
        db,
        family_wish="Unassigned Sort: assigned family wish",
        referrer_id=ref.id,
        family_name="Unassigned Sort Assigned",
        contact_name="Unassigned Sort Assigned Contact",
        phone_number="555-5000-0002",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.flush()
    unassigned = make_family(
        db,
        family_wish="Unassigned Sort: unassigned family wish",
        family_name="Unassigned Sort Unassigned",
        contact_name="Unassigned Sort Unassigned Contact",
        phone_number="555-5000-0003",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.flush()

    return {"assigned": assigned, "unassigned": unassigned}


def family_wish(db: Session, tree) -> Wish:
    """The tree family's family wish row (created by make_family)."""
    w = db.query(Wish).filter(Wish.family_id == tree["family"].id, Wish.type == WishType.family).first()
    assert w is not None
    return w


@pytest.fixture()
def logged_in_admin(test_client, admin_user):
    """Login as admin_user and return the test_client (cookies auto-handled)."""
    resp = test_client.post(
        "/api/auth/login",
        json={"email": admin_user.email, "password": "AdminPass123!"},
    )
    assert resp.status_code == 200
    return test_client


@pytest.fixture()
def logged_in_referrer(test_client, referrer_user):
    """Login as referrer_user for 403 tests."""
    resp = test_client.post(
        "/api/auth/login",
        json={"email": referrer_user.email, "password": "RefPass1234!"},
    )
    assert resp.status_code == 200
    return test_client


# List endpoint tests


class TestListWishes:
    def test_default_list(self, test_client, admin_user, wish_tree):
        """Default list returns all active wishes (person wishes + family wish)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3
        assert len(data["wishes"]) == 3
        assert data["page"] == 1
        assert data["page_size"] == 50

        # The family wish appears as a wish row with no person
        fam_wish = [w for w in data["wishes"] if w["type"] == "family"]
        assert len(fam_wish) == 1
        assert fam_wish[0]["description"] == "Warm clothes"
        assert fam_wish[0]["person_id"] is None
        assert fam_wish[0]["person_given_name"] is None
        assert fam_wish[0]["family_id"] == wish_tree["family"].id

    def test_list_includes_color(self, test_client, admin_user, wish_tree, db):
        """List items include the color field (None when unset)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].color = "Blue"
        db.commit()

        resp = test_client.get("/api/admin/wishes")
        assert resp.status_code == 200
        colors = {w["id"]: w["color"] for w in resp.json()["wishes"]}
        assert colors[wish_tree["wishes"][0].id] == "Blue"
        assert colors[wish_tree["wishes"][1].id] is None

    def test_pagination(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Pagination works correctly."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes?page=1&page_size=2")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 6
        assert len(data["wishes"]) == 2
        assert data["total_pages"] == 3

        resp2 = test_client.get("/api/admin/wishes?page=2&page_size=2")
        assert resp2.status_code == 200
        data2 = resp2.json()
        assert len(data2["wishes"]) == 2

    def test_filter_by_family_id(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Filter by family_id returns only wishes for that family."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get(f"/api/admin/wishes?family_id={wish_tree['family'].id}")
        assert resp.status_code == 200
        data = resp.json()
        # 2 person wishes + the family wish (bound to the family directly)
        assert data["total"] == 3
        for w in data["wishes"]:
            assert w["family_id"] == wish_tree["family"].id

    def test_filter_by_person_id(self, test_client, admin_user, wish_tree):
        """Filter by person_id returns only wishes for that person."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get(f"/api/admin/wishes?person_id={wish_tree['person'].id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        for w in data["wishes"]:
            assert w["person_id"] == wish_tree["person"].id

    def test_filter_by_assigned_to_id(self, test_client, admin_user, wish_tree, db):
        """Filter by assigned_to_id returns only assigned wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # Assign one wish
        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = admin_user.id
        db.commit()

        resp = test_client.get(f"/api/admin/wishes?assigned_to_id={admin_user.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["assigned_to_id"] == admin_user.id

    def test_filter_by_assigned_to_id_zero(self, test_client, admin_user, wish_tree, db):
        """Filter by assigned_to_id=0 returns only unassigned wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # Assign one wish
        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = admin_user.id
        db.commit()

        resp = test_client.get("/api/admin/wishes?assigned_to_id=0")
        assert resp.status_code == 200
        data = resp.json()
        # The other person wish + the family wish are unassigned
        assert data["total"] == 2
        for w in data["wishes"]:
            assert w["assigned_to_id"] is None

    def test_filter_by_purchased_true(self, test_client, admin_user, wish_tree, db):
        """Filter by purchased=true returns only purchased wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        now = date.today()
        wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = test_client.get("/api/admin/wishes?purchased=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1

    def test_filter_by_purchased_false(self, test_client, admin_user, wish_tree, db):
        """Filter by purchased=false returns only unpurchased wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        now = date.today()
        wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = test_client.get("/api/admin/wishes?purchased=false")
        assert resp.status_code == 200
        data = resp.json()
        # The other person wish + the family wish are unpurchased
        assert data["total"] == 2

    def test_filter_by_purchased_all(self, test_client, admin_user, wish_tree, db):
        """Filter by purchased=all returns all wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        now = date.today()
        wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = test_client.get("/api/admin/wishes?purchased=all")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3

    def test_filter_by_printed_true(self, test_client, admin_user, wish_tree, db):
        """Filter by printed=true returns only wishes whose card was marked printed."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.get("/api/admin/wishes?printed=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1

    def test_filter_by_printed_false(self, test_client, admin_user, wish_tree, db):
        """Filter by printed=false returns only wishes whose card was never marked printed."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.get("/api/admin/wishes?printed=false")
        assert resp.status_code == 200
        data = resp.json()
        # The other person wish + the family wish are unprinted
        assert data["total"] == 2

    def test_filter_by_printed_all(self, test_client, admin_user, wish_tree, db):
        """Filter by printed=all returns all wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.get("/api/admin/wishes?printed=all")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3

    def test_filter_by_received_true(self, test_client, admin_user, wish_tree, db):
        """Filter by received=true returns only wishes marked received."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].received_at = date.today()
        db.commit()

        resp = test_client.get("/api/admin/wishes?received=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1

    def test_filter_by_received_false(self, test_client, admin_user, wish_tree, db):
        """Filter by received=false returns only wishes not yet marked received."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].received_at = date.today()
        db.commit()

        resp = test_client.get("/api/admin/wishes?received=false")
        assert resp.status_code == 200
        data = resp.json()
        # The other person wish + the family wish are unreceived
        assert data["total"] == 2

    def test_filter_by_received_all(self, test_client, admin_user, wish_tree, db):
        """Filter by received=all returns all wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].received_at = date.today()
        db.commit()

        resp = test_client.get("/api/admin/wishes?received=all")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3

    def test_filter_search(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Search filters by wish description and person/family name."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes?search=backpack")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["description"] == "A backpack"

        resp2 = test_client.get("/api/admin/wishes?search=WishChild")
        assert resp2.status_code == 200
        data2 = resp2.json()
        assert data2["total"] == 2

        resp3 = test_client.get("/api/admin/wishes?search=Second+Family")
        assert resp3.status_code == 200
        data3 = resp3.json()
        # 2 person wishes (family via person) + the family wish (family directly)
        assert data3["total"] == 3

    def test_filter_search_exact_fields_whole_value(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Global search matches WISH_SEARCH_EXACT_FIELDS as whole values, never substrings."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # All four fixture wishes belong to "son" people (case-insensitive whole value)
        for value in ("son", "SON"):
            resp = test_client.get("/api/admin/wishes", params={"search": value})
            assert resp.status_code == 200
            assert resp.json()["total"] == 4, f"search={value!r} should match all son wishes"
        # The prefix "so" matches no role, and appears in no other searched field
        resp = test_client.get("/api/admin/wishes", params={"search": "so"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0
        # person_age: whole value — "12" matches only the 12-year-old's two
        # wishes, never the 10-year-old's. (A pure substring-vs-whole probe
        # isn't possible for single digits here: every digit also occurs in a
        # searched phone number, so "1"/"0"/"2" match via those regardless.)
        resp = test_client.get("/api/admin/wishes", params={"search": "12"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        # family_verification_status: whole value — "verified" matches all six
        # wishes (both fixture families are verified); the prefix "ver" would
        # substring-match all six too, but whole-value matching yields none
        resp = test_client.get("/api/admin/wishes", params={"search": "verified"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 6
        resp = test_client.get("/api/admin/wishes", params={"search": "ver"})
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_search_wildcards_match_literally(self, test_client, admin_user, wish_tree, second_family_with_wishes, db):
        """LIKE wildcards typed by the user match literally, not as pattern syntax."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"] + second_family_with_wishes["wishes"]
        wishes[0].description = "Get 50% off"
        wishes[1].description = "Get 50 off"
        wishes[2].description = "a_b toy"
        wishes[3].description = "aXb toy"
        db.commit()

        # "50%" must not degenerate into a "contains 50" pattern
        resp = test_client.get("/api/admin/wishes?search=50%25")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[0].id

        # "_" must not match any single character
        resp = test_client.get("/api/admin/wishes?search=a_b")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[2].id

    def test_filter_wish_type_invalid_422(self, test_client, admin_user):
        """An invalid wish_type value is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes?wish_type=banana")
        assert resp.status_code == 422

    def test_combined_filters(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Multiple filters can be combined."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get(f"/api/admin/wishes?family_id={wish_tree['family'].id}&person_id={wish_tree['person'].id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2

    def test_empty_results(self, test_client, admin_user, wish_tree):
        """Non-matching filter returns empty list."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes?search=nonexistentxyz")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 0
        assert data["wishes"] == []
        assert data["total_pages"] == 0


# New list fields: columns selection and owner-path resolution


class TestListWishesNewFields:
    def test_default_request_includes_new_fields(self, logged_in_admin, wish_tree):
        """Without a columns param every field (new and old) is sent."""
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        item = resp.json()["wishes"][0]
        for field in (
            "created_at",
            "person_role",
            "person_age",
            "person_note",
            "family_name",
            "family_contact_name",
            "family_phone_number",
            "family_address",
            "family_verification_status",
            "family_bio",
            "family_referrer_notes",
            "family_cash_only",
            "family_wish_approval_status",
            "referrer_name",
            "referrer_phone_number",
            "referrer_pickup_window",
            "printed_at",
        ):
            assert field in item

    def test_columns_selection_printed_at(self, logged_in_admin, wish_tree, db):
        """printed_at is selectable via columns and carries the record value."""
        wish_tree["wishes"][0].printed_at = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()
        resp = logged_in_admin.get(f"/api/admin/wishes?columns=printed_at&person_id={wish_tree['person'].id}")
        assert resp.status_code == 200
        by_desc = {w["description"]: w for w in resp.json()["wishes"]}
        assert by_desc["A backpack"]["printed_at"] == "2026-06-01T09:00:00Z"
        assert by_desc["A doll"]["printed_at"] is None

    def test_columns_selection_sends_only_requested_new_fields(self, logged_in_admin, wish_tree):
        """columns=... sends exactly the requested fields (+ required fields)."""
        resp = logged_in_admin.get("/api/admin/wishes?columns=family_name,referrer_name")
        assert resp.status_code == 200
        for item in resp.json()["wishes"]:
            # Required fields (id/type/description/family_id) and the
            # always-included id/assigned_to_id (confirm-gate counts) are sent
            assert set(item) == {
                "id",
                "assigned_to_id",
                "type",
                "description",
                "family_id",
                "family_name",
                "referrer_name",
            }
        # The gated referrer lookup still populates the values
        assert {w["referrer_name"] for w in resp.json()["wishes"]} == {"Wish Referrer"}

    def test_created_at_matches_record(self, logged_in_admin, wish_tree, db):
        """The new created_at field carries the wish's actual creation time."""
        created = datetime(2026, 1, 5, 10, 30, 0, tzinfo=timezone.utc)
        wish_tree["wishes"][0].created_at = created
        db.commit()
        resp = logged_in_admin.get(f"/api/admin/wishes?person_id={wish_tree['person'].id}")
        assert resp.status_code == 200
        by_desc = {w["description"]: w for w in resp.json()["wishes"]}
        assert by_desc["A backpack"]["created_at"] == created.isoformat().replace("+00:00", "Z")


class TestOwnerFamilyStateFields:
    def test_fields_mirrors_owner_family(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Both owner paths (person wishes and the family wish) carry the family's raw state."""
        wish_tree["family"].cash_only = True
        wish_tree["family"].wish_lock_level = WishLockLevel.admin
        second_family_with_wishes["family"].wish_lock_level = WishLockLevel.referrer
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        by_family: dict[str, list[dict]] = {}
        for item in resp.json()["wishes"]:
            by_family.setdefault(item["family_name"], []).append(item)
        assert len(by_family["Wish Family"]) == 3
        assert len(by_family["Second Family"]) == 3
        for item in by_family["Wish Family"]:
            assert item["family_cash_only"] is True
            assert item["family_wish_approval_status"] == "fully_approved"
        for item in by_family["Second Family"]:
            assert item["family_cash_only"] is False
            assert item["family_wish_approval_status"] == "waiting_admin"

    def test_columns_selection_sends_requested_state_fields(self, logged_in_admin, wish_tree):
        """columns=... whitelists the new fields like the other family fields."""
        resp = logged_in_admin.get("/api/admin/wishes?columns=family_cash_only,family_wish_approval_status")
        assert resp.status_code == 200
        for item in resp.json()["wishes"]:
            assert set(item) == {
                "id",
                "assigned_to_id",
                "type",
                "description",
                "family_id",
                "family_cash_only",
                "family_wish_approval_status",
            }

    def test_filter_by_cash_only(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """cash-only filter matches across both owner paths (3 wishes per family)."""
        wish_tree["family"].cash_only = True
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?family_cash_only=true")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        resp = logged_in_admin.get("/api/admin/wishes?family_cash_only=false")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Second Family"}

    def test_filter_by_wish_approval_status(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Each approval status keeps only that family's wishes."""
        wish_tree["family"].wish_lock_level = WishLockLevel.admin
        second_family_with_wishes["family"].wish_lock_level = WishLockLevel.referrer
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?family_wish_approval_status=fully_approved")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        resp = logged_in_admin.get("/api/admin/wishes?family_wish_approval_status=waiting_admin")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Second Family"}

        # No family remains entering wishes
        resp = logged_in_admin.get("/api/admin/wishes?family_wish_approval_status=entering_wishes")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_waiting_referrer(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """waiting_referrer matches the family lock with a pending review request only."""
        from datetime import datetime, timezone

        wish_tree["family"].wish_lock_level = WishLockLevel.family
        wish_tree["family"].wish_review_requested_at = datetime.now(timezone.utc)
        second_family_with_wishes["family"].wish_lock_level = WishLockLevel.family
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?family_wish_approval_status=waiting_referrer")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

    def test_filter_by_wish_approval_status_invalid_422(self, logged_in_admin, wish_tree):
        resp = logged_in_admin.get("/api/admin/wishes?family_wish_approval_status=bogus")
        assert resp.status_code == 422


class TestOwnerFamilySponsorship:
    """The family_sponsored field, filters, and sort (active claim = sponsored)."""

    def _sponsor(self, db: Session, family: Family, commitment_type: CommitmentType = CommitmentType.gifts) -> FamilyClaim:
        """Create a donor user and its active claim on *family*."""
        from app.auth import get_password_hash

        donor = User(
            email=f"donor_{family.id}@sponsored.test",
            hashed_password=get_password_hash("DonorPass123!"),
            role=UserRole.donor,
            display_name=None,
        )
        db.add(donor)
        db.commit()
        db.refresh(donor)

        claim = FamilyClaim(
            donor_user_id=donor.id,
            family_id=family.id,
            commitment_type=commitment_type,
            payment_status=ClaimPaymentStatus.pending if commitment_type == CommitmentType.cash else ClaimPaymentStatus.paid,
        )
        db.add(claim)
        db.commit()
        db.refresh(claim)
        return claim

    def test_field_reflects_active_claim_on_both_owner_paths(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Every wish (person and family) of a claimed family reports the active claim."""
        claim = self._sponsor(db, wish_tree["family"])

        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        by_family: dict[str, list[dict]] = {}
        for item in resp.json()["wishes"]:
            by_family.setdefault(item["family_name"], []).append(item)
        # Three wishes per family: two person wishes + the family wish
        assert len(by_family["Wish Family"]) == 3
        assert len(by_family["Second Family"]) == 3
        for item in by_family["Wish Family"]:
            assert item["family_sponsored"] == {"claim_id": claim.id, "commitment_type": "gifts"}
        for item in by_family["Second Family"]:
            assert item["family_sponsored"] is None

    def test_soft_deleted_claim_not_sponsored(self, logged_in_admin, wish_tree, db):
        """A soft-deleted claim no longer counts as a sponsorship."""
        claim = self._sponsor(db, wish_tree["family"])
        claim.deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        assert all(item["family_sponsored"] is None for item in resp.json()["wishes"])

    def test_pending_cash_claim_is_sponsored(self, logged_in_admin, wish_tree, db):
        """The sponsorship exists from claim creation, payment pending or not."""
        self._sponsor(db, wish_tree["family"], commitment_type=CommitmentType.cash)

        resp = logged_in_admin.get("/api/admin/wishes?columns=family_sponsored,family_name")
        assert resp.status_code == 200
        assert all(item["family_sponsored"]["commitment_type"] == "cash" for item in resp.json()["wishes"])

    def test_filter_family_sponsored(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Opt-in filter keeps only sponsored (or only unsponsored) families' wishes."""
        self._sponsor(db, wish_tree["family"])

        resp = logged_in_admin.get("/api/admin/wishes?family_sponsored=true")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        resp = logged_in_admin.get("/api/admin/wishes?family_sponsored=false")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Second Family"}

        # Omitted = no filter
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        assert resp.json()["total"] == 6

    def test_filter_family_sponsored_by(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Donor-scoped filter keeps only that donor's sponsored family's wishes."""
        claim = self._sponsor(db, wish_tree["family"])

        resp = logged_in_admin.get(f"/api/admin/wishes?family_sponsored_by={claim.donor_user_id}")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        # A donor id with no claims matches nothing
        resp = logged_in_admin.get("/api/admin/wishes?family_sponsored_by=999999")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

        # A cancelled claim by that donor no longer counts
        claim.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = logged_in_admin.get(f"/api/admin/wishes?family_sponsored_by={claim.donor_user_id}")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_family_sponsorship_type(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Type filter keeps only families whose active claim matches the commitment type."""
        self._sponsor(db, wish_tree["family"], commitment_type=CommitmentType.cash)
        self._sponsor(db, second_family_with_wishes["family"], commitment_type=CommitmentType.gifts)

        resp = logged_in_admin.get("/api/admin/wishes?family_sponsorship_type=cash")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        resp = logged_in_admin.get("/api/admin/wishes?family_sponsorship_type=gifts")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Second Family"}

    def test_filter_invalid_sponsorship_type_422(self, logged_in_admin, wish_tree):
        resp = logged_in_admin.get("/api/admin/wishes?family_sponsorship_type=bogus")
        assert resp.status_code == 422

    def test_filter_sponsorship_type_combined_with_donor(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Donor and type filters AND: matching pair keeps the family, mismatching empties."""
        cash_claim = self._sponsor(db, wish_tree["family"], commitment_type=CommitmentType.cash)
        self._sponsor(db, second_family_with_wishes["family"], commitment_type=CommitmentType.gifts)

        # Same donor, matching type → the family's wishes
        resp = logged_in_admin.get(f"/api/admin/wishes?family_sponsored_by={cash_claim.donor_user_id}&family_sponsorship_type=cash")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        # Same donor, mismatching type → nothing (the other family belongs to another donor)
        resp = logged_in_admin.get(f"/api/admin/wishes?family_sponsored_by={cash_claim.donor_user_id}&family_sponsorship_type=gifts")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_family_gift_sponsored(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Gift-sponsorship filter: only a gifts commitment hides the family's wishes.

        A cash commitment is not a gift promise, so cash-sponsored families stay
        visible under family_gift_sponsored=false alongside unsponsored ones.
        """
        self._sponsor(db, wish_tree["family"])
        self._sponsor(db, second_family_with_wishes["family"], commitment_type=CommitmentType.cash)

        resp = logged_in_admin.get("/api/admin/wishes?family_gift_sponsored=true")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Wish Family"}

        resp = logged_in_admin.get("/api/admin/wishes?family_gift_sponsored=false")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3
        assert {w["family_name"] for w in resp.json()["wishes"]} == {"Second Family"}

        # Omitted = no filter
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        assert resp.json()["total"] == 6

    def test_filter_family_gift_sponsored_false_includes_unsponsored(self, logged_in_admin, wish_tree, db):
        """With only one family, family_gift_sponsored=false still shows its unsponsored wishes."""
        resp = logged_in_admin.get("/api/admin/wishes?family_gift_sponsored=false")
        assert resp.status_code == 200
        assert resp.json()["total"] == 3

        # A gifts commitment removes them; a soft-deleted one does not
        claim = self._sponsor(db, wish_tree["family"])
        resp = logged_in_admin.get("/api/admin/wishes?family_gift_sponsored=false")
        assert resp.json()["total"] == 0
        claim.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?family_gift_sponsored=false")
        assert resp.json()["total"] == 3

    def test_filter_family_gift_sponsored_combinations_422(self, logged_in_admin, wish_tree, db):
        """family_gift_sponsored stands alone — pairing it with other sponsorship filters 422s."""
        claim = self._sponsor(db, wish_tree["family"])

        for qs in (
            "family_gift_sponsored=true&family_sponsored=true",
            "family_gift_sponsored=false&family_sponsored=false",
            f"family_gift_sponsored=true&family_sponsored_by={claim.donor_user_id}",
            f"family_gift_sponsored=false&family_sponsored_by={claim.donor_user_id}",
            "family_gift_sponsored=false&family_sponsorship_type=cash",
            "family_gift_sponsored=true&family_sponsorship_type=gifts",
        ):
            resp = logged_in_admin.get(f"/api/admin/wishes?{qs}")
            assert resp.status_code == 422, f"{qs} combination should 422"

    def test_filter_family_sponsored_with_scope_422(self, logged_in_admin, wish_tree, db):
        """family_sponsored + a scope param is contradictory and rejected."""
        claim = self._sponsor(db, wish_tree["family"])

        for qs in (
            f"family_sponsored=true&family_sponsored_by={claim.donor_user_id}",
            "family_sponsored=true&family_sponsorship_type=gifts",
            f"family_sponsored=false&family_sponsored_by={claim.donor_user_id}",
            "family_sponsored=false&family_sponsorship_type=gifts",
        ):
            resp = logged_in_admin.get(f"/api/admin/wishes?{qs}")
            assert resp.status_code == 422, f"{qs} combination should 422"

        # ...but each scope alone still works
        assert logged_in_admin.get(f"/api/admin/wishes?family_sponsored_by={claim.donor_user_id}").status_code == 200
        assert logged_in_admin.get("/api/admin/wishes?family_sponsored=true").status_code == 200

    def test_sort_family_sponsored(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Asc: unsponsored families first; desc flips the order."""
        self._sponsor(db, wish_tree["family"])

        resp = logged_in_admin.get("/api/admin/wishes?sort=family_sponsored")
        assert resp.status_code == 200
        assert [w["family_name"] for w in resp.json()["wishes"]] == ["Second Family"] * 3 + ["Wish Family"] * 3

        resp = logged_in_admin.get("/api/admin/wishes?sort=-family_sponsored")
        assert resp.status_code == 200
        assert [w["family_name"] for w in resp.json()["wishes"]] == ["Wish Family"] * 3 + ["Second Family"] * 3

    def test_columns_selection_family_sponsored(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """family_sponsored is whitelisted in the columns param."""
        claim = self._sponsor(db, wish_tree["family"])

        resp = logged_in_admin.get("/api/admin/wishes?columns=family_sponsored")
        assert resp.status_code == 200
        for item in resp.json()["wishes"]:
            assert set(item) == {"id", "assigned_to_id", "type", "description", "family_id", "family_sponsored"}
        values = [item["family_sponsored"] for item in resp.json()["wishes"]]
        assert {"claim_id": claim.id, "commitment_type": "gifts"} in values
        assert None in values


class TestOwnerResolution:
    def test_person_wish_resolves_family_and_referrer(self, logged_in_admin, wish_tree):
        """A person wish resolves family/referrer through the person's family."""
        resp = logged_in_admin.get(f"/api/admin/wishes?person_id={wish_tree['person'].id}")
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert len(items) == 2
        for item in items:
            assert item["family_id"] == wish_tree["family"].id
            assert item["family_name"] == "Wish Family"
            assert item["family_contact_name"] == "Wish Contact"
            assert item["family_phone_number"] == "555-000-0002"
            assert item["family_verification_status"] == "verified"
            assert item["referrer_name"] == "Wish Referrer"
            assert item["referrer_phone_number"] == "555-000-0001"
            assert item["person_role"] == "son"
            assert item["person_age"] == 10

    def test_family_wish_resolves_family_and_referrer(self, logged_in_admin, wish_tree):
        """A family wish resolves family/referrer through its own family; person fields stay None."""
        resp = logged_in_admin.get(f"/api/admin/wishes?family_id={wish_tree['family'].id}")
        assert resp.status_code == 200
        by_type = {w["type"]: w for w in resp.json()["wishes"]}
        fam = by_type["family"]
        assert fam["person_id"] is None
        for field in ("person_given_name", "person_role", "person_age", "person_note"):
            assert fam[field] is None
        assert fam["family_id"] == wish_tree["family"].id
        assert fam["family_name"] == "Wish Family"
        assert fam["referrer_name"] == "Wish Referrer"
        # Same owner family as the person wishes in this response
        assert by_type["practical"]["family_name"] == fam["family_name"]

    def test_family_without_referrer_has_null_referrer_fields(self, logged_in_admin, unassigned_tree, db):
        """Family (and its person's) wishes with no referrer show None referrer fields."""
        person = Person(
            family_id=unassigned_tree["unassigned"].id,
            given_name="Lonely Kid",
            age=8,
            role=PersonRole.son,
        )
        db.add(person)
        db.flush()
        db.add(Wish(person_id=person.id, type=WishType.fun, description="A kite"))
        db.commit()

        resp = logged_in_admin.get(f"/api/admin/wishes?family_id={unassigned_tree['unassigned'].id}")
        assert resp.status_code == 200
        by_type = {w["type"]: w for w in resp.json()["wishes"]}
        for item in by_type.values():
            assert item["family_name"] == "Unassigned Sort Unassigned"
            assert item["referrer_name"] is None
            assert item["referrer_phone_number"] is None

    def test_soft_deleted_referrer_displays_none(self, logged_in_admin, wish_tree, db):
        """A soft-deleted referrer shows as None in items (join excludes it)."""
        wish_tree["referrer"].deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        assert len(resp.json()["wishes"]) == 3
        for item in resp.json()["wishes"]:
            assert item["referrer_name"] is None
            assert item["referrer_phone_number"] is None

    def test_soft_deleted_referrer_unmatchable_in_search(self, logged_in_admin, wish_tree, db):
        """Search and per-column referrer params cannot match a soft-deleted referrer."""
        wish_tree["referrer"].deleted_at = datetime.now(timezone.utc)
        db.commit()
        for param in ("search", "referrer_name"):
            resp = logged_in_admin.get(f"/api/admin/wishes?{param}=Wish+Referrer")
            assert resp.status_code == 200
            assert resp.json()["total"] == 0


# Per-column search


class TestPerColumnSearch:
    def test_person_fields(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Person column params match as text (enum/age included)."""
        resp = logged_in_admin.get("/api/admin/wishes?person_given_name=WishChild")
        assert resp.json()["total"] == 2

        # Enum role matches as a case-insensitive whole value: "son" and
        # "SON" hit, the prefix "so" does not
        resp = logged_in_admin.get("/api/admin/wishes?person_role=son")
        assert resp.json()["total"] == 4
        resp = logged_in_admin.get("/api/admin/wishes?person_role=SON")
        assert resp.json()["total"] == 4
        resp = logged_in_admin.get("/api/admin/wishes?person_role=so")
        assert resp.json()["total"] == 0

        # Age matches as a whole value, not a substring: "1" hits nothing,
        # "10" only 10
        resp = logged_in_admin.get("/api/admin/wishes?person_age=1")
        assert resp.json()["total"] == 0
        resp = logged_in_admin.get("/api/admin/wishes?person_age=10")
        assert resp.json()["total"] == 2

        wish_tree["person"].note = "Allergic to peanuts"
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?person_note=peanuts")
        assert resp.json()["total"] == 2

    def test_family_fields(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Family column params resolve on both owner paths (6 wishes total)."""
        second_fam = second_family_with_wishes["family"]

        resp = logged_in_admin.get("/api/admin/wishes?family_name=Second")
        assert resp.json()["total"] == 3  # 2 person wishes + the family wish

        resp = logged_in_admin.get("/api/admin/wishes?family_contact_name=Second+Contact")
        assert resp.json()["total"] == 3

        resp = logged_in_admin.get("/api/admin/wishes?family_phone_number=555-000-0003")
        assert resp.json()["total"] == 3

        wish_tree["family"].address = "12 Maple St"
        wish_tree["family"].referrer_notes = "Prefers evening calls"
        second_fam.bio = "Loves gardening"
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?family_address=Maple")
        assert resp.json()["total"] == 3
        resp = logged_in_admin.get("/api/admin/wishes?family_bio=gardening")
        assert resp.json()["total"] == 3
        resp = logged_in_admin.get("/api/admin/wishes?family_referrer_notes=evening")
        assert resp.json()["total"] == 3

        # Enum verification status matches as a whole value: "verified" hits,
        # the prefix "ver" does not
        resp = logged_in_admin.get("/api/admin/wishes?family_verification_status=verified")
        assert resp.json()["total"] == 6
        resp = logged_in_admin.get("/api/admin/wishes?family_verification_status=ver")
        assert resp.json()["total"] == 0

    def test_referrer_and_assigned_fields(self, logged_in_admin, wish_tree, second_family_with_wishes, admin_user, db):
        """Referrer and assigned-user column params."""
        resp = logged_in_admin.get("/api/admin/wishes?referrer_name=Wish+Referrer")
        assert resp.json()["total"] == 6

        resp = logged_in_admin.get("/api/admin/wishes?referrer_phone_number=555-000-0001")
        assert resp.json()["total"] == 6

        admin_user.display_name = "Buyer Bob"
        wish_tree["wishes"][0].assigned_to_id = admin_user.id
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?assigned_to_name=Bob")
        assert resp.json()["total"] == 1

    def test_wish_own_fields(self, logged_in_admin, wish_tree, db):
        """The wish's own text columns are per-column searchable."""
        wish1, wish2 = wish_tree["wishes"]
        wish1.color = "Blue"
        wish2.purchased_where = "Target"
        wish2.purchaser_note = "Got it on sale"
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?description=doll")
        assert resp.json()["total"] == 1
        resp = logged_in_admin.get("/api/admin/wishes?size=Medium")
        assert resp.json()["total"] == 1
        resp = logged_in_admin.get("/api/admin/wishes?color=Blue")
        assert resp.json()["total"] == 1
        resp = logged_in_admin.get("/api/admin/wishes?purchased_where=Target")
        assert resp.json()["total"] == 1
        resp = logged_in_admin.get("/api/admin/wishes?purchaser_note=on+sale")
        assert resp.json()["total"] == 1

    def test_multiple_params_and_together(self, logged_in_admin, wish_tree, second_family_with_wishes):
        """Several per-column params at once are ANDed."""
        resp = logged_in_admin.get("/api/admin/wishes?referrer_name=Wish+Referrer&person_age=10")
        assert resp.json()["total"] == 2

        # ANDing across families yields nothing
        resp = logged_in_admin.get("/api/admin/wishes?family_name=Wish+Family&person_given_name=SecondChild")
        assert resp.json()["total"] == 0

        resp = logged_in_admin.get("/api/admin/wishes?description=shoes&size=3Y")
        assert resp.json()["total"] == 1


# Date-range search


class TestDateRangeSearch:
    def test_to_boundary(self, logged_in_admin, wish_tree, db):
        """to is inclusive: the to-day is selected, the next day excluded.

        purchased_at is a pure date — the comparison is by calendar day.
        """
        w1, w2 = wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 10)
        w2.purchased_at = date(2026, 3, 11)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_to=2026-03-10")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]

    def test_from_boundary(self, logged_in_admin, wish_tree, db):
        """from is inclusive: the from-day is selected, the prior day excluded."""
        w1, w2 = wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 10)
        w2.purchased_at = date(2026, 3, 11)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_from=2026-03-11")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w2.id]

    def test_from_and_to_same_day(self, logged_in_admin, wish_tree, db):
        """from and to on one day select that day only."""
        w1, w2 = wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 11)
        w2.purchased_at = date(2026, 3, 12)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_from=2026-03-11&purchased_at_to=2026-03-11")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]

    def test_created_at_range(self, logged_in_admin, wish_tree, db):
        w1, w2 = wish_tree["wishes"]
        w1.created_at = datetime(2026, 1, 15, 10, 0, 0, tzinfo=timezone.utc)
        w2.created_at = datetime(2026, 2, 15, 10, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?created_at_from=2026-02-01")
        assert resp.status_code == 200
        # Other rows keep their original (now) timestamps — restrict to w1/w2
        items = [w for w in resp.json()["wishes"] if w["id"] in (w1.id, w2.id)]
        assert [w["id"] for w in items] == [w2.id]

    def test_received_at_range(self, logged_in_admin, wish_tree, db):
        wish_tree["wishes"][0].received_at = date(2026, 4, 5)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?received_at_from=2026-04-05&received_at_to=2026-04-05")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [wish_tree["wishes"][0].id]

    def test_printed_at_range(self, logged_in_admin, wish_tree, db):
        """printed_at from/to day boundaries (same-day selects that day only)."""
        w1, w2 = wish_tree["wishes"]
        w1.printed_at = datetime(2026, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        w2.printed_at = datetime(2026, 6, 2, 23, 59, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?printed_at_from=2026-06-01&printed_at_to=2026-06-01")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]
        resp = logged_in_admin.get("/api/admin/wishes?printed_at_from=2026-06-02")
        assert [w["id"] for w in resp.json()["wishes"]] == [w2.id]

    def test_referrer_pickup_window_both_owner_paths(self, logged_in_admin, wish_tree, db):
        """The pickup-window range resolves on both the person and direct family paths."""
        wish_tree["referrer"].pickup_window = datetime(2026, 4, 5, 12, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?referrer_pickup_window_from=2026-04-05&referrer_pickup_window_to=2026-04-05")
        assert resp.status_code == 200
        ids = {w["id"] for w in resp.json()["wishes"]}
        # Person wishes (owner family via person) + the family wish (direct family)
        assert ids == {w.id for w in wish_tree["wishes"]} | {family_wish(db, wish_tree).id}

    def test_date_range_anded_with_text_search(self, logged_in_admin, wish_tree, db):
        """Date ranges AND with the global search box."""
        w1, w2 = wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 10)
        w2.purchased_at = date(2026, 3, 12)
        db.commit()

        # "A backpack" was purchased before the window
        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_from=2026-03-11&search=backpack")
        assert resp.json()["total"] == 0
        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_to=2026-03-10&search=backpack")
        assert resp.json()["total"] == 1

    def test_malformed_date_422(self, logged_in_admin, wish_tree):
        resp = logged_in_admin.get("/api/admin/wishes?purchased_at_from=not-a-date")
        assert resp.status_code == 422
        resp = logged_in_admin.get("/api/admin/wishes?referrer_pickup_window_to=2026-13-45")
        assert resp.status_code == 422


# Global search across deep fields


class TestGlobalSearchDeepFields:
    def test_referrer_name_and_phone(self, logged_in_admin, wish_tree, second_family_with_wishes):
        """The global box matches referrer name/phone (all wishes under one referrer)."""
        resp = logged_in_admin.get("/api/admin/wishes?search=Wish+Referrer")
        assert resp.json()["total"] == 6
        resp = logged_in_admin.get("/api/admin/wishes?search=555-000-0001")
        assert resp.json()["total"] == 6

    def test_family_address(self, logged_in_admin, wish_tree, db):
        wish_tree["family"].address = "12 Maple St"
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?search=Maple")
        assert resp.json()["total"] == 3

    def test_assigned_user_name(self, logged_in_admin, wish_tree, admin_user, db):
        admin_user.display_name = "Buyer Bob"
        wish_tree["wishes"][0].assigned_to_id = admin_user.id
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?search=Bob")
        assert resp.json()["total"] == 1

    def test_person_note(self, logged_in_admin, wish_tree, db):
        wish_tree["person"].note = "Allergic to peanuts"
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?search=peanuts")
        assert resp.json()["total"] == 2


# Sorting on the new sort fields


class TestWishSorting:
    def test_sort_person_age_asc_nulls_last(self, logged_in_admin, wish_tree, second_family_with_wishes):
        """person_age asc: children first, family wishes (NULL) at the end."""
        resp = logged_in_admin.get("/api/admin/wishes?sort=person_age")
        assert resp.status_code == 200
        ages = [w["person_age"] for w in resp.json()["wishes"]]
        assert ages == [10, 10, 12, 12, None, None]

    def test_sort_person_age_desc_nulls_last(self, logged_in_admin, wish_tree, second_family_with_wishes):
        """person_age desc still leaves family wishes (NULL) at the end."""
        resp = logged_in_admin.get("/api/admin/wishes?sort=-person_age")
        assert resp.status_code == 200
        ages = [w["person_age"] for w in resp.json()["wishes"]]
        assert ages == [12, 12, 10, 10, None, None]

    def test_sort_purchased_at_desc_nulls_last(self, logged_in_admin, wish_tree, db):
        """purchased_at desc: purchased first, unpurchased (NULL) last."""
        wish_tree["wishes"][0].purchased_at = date(2026, 3, 10)
        db.commit()
        resp = logged_in_admin.get("/api/admin/wishes?sort=-purchased_at")
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert items[0]["id"] == wish_tree["wishes"][0].id
        assert all(w["purchased_at"] is None for w in items[1:])

    def test_sort_printed_at_desc_nulls_last(self, logged_in_admin, wish_tree, db):
        """printed_at desc: the printed wish leads, unmarked (NULL) last in both directions."""
        wishes = wish_tree["wishes"]
        wishes[0].printed_at = datetime(2026, 3, 10, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()
        for sort_param in ("-printed_at", "printed_at"):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert items[0]["id"] == wishes[0].id
            assert all(w["printed_at"] is None for w in items[1:])

    def test_sort_family_name(self, logged_in_admin, wish_tree, second_family_with_wishes):
        resp = logged_in_admin.get("/api/admin/wishes?sort=family_name")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Second Family"] * 3 + ["Wish Family"] * 3

    def test_sort_family_cash_only(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """cash_only asc: non-cash-only families first; desc flips the order."""
        wish_tree["family"].cash_only = True
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?sort=family_cash_only")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Second Family"] * 3 + ["Wish Family"] * 3

        resp = logged_in_admin.get("/api/admin/wishes?sort=-family_cash_only")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Wish Family"] * 3 + ["Second Family"] * 3

    def test_sort_family_wish_approval_status(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Approval statuses sort by workflow progression (entering < waiting_referrer < waiting_admin < fully_approved)."""
        wish_tree["family"].wish_lock_level = WishLockLevel.admin
        second_family_with_wishes["family"].wish_lock_level = WishLockLevel.referrer
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?sort=family_wish_approval_status")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Second Family"] * 3 + ["Wish Family"] * 3

        resp = logged_in_admin.get("/api/admin/wishes?sort=-family_wish_approval_status")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Wish Family"] * 3 + ["Second Family"] * 3

    def test_sort_family_wish_approval_status_waiting_states(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Below the referrer lock, the pending review request decides the rank: entering sorts before waiting_referrer."""
        wish_tree["family"].wish_review_requested_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?sort=family_wish_approval_status")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Second Family"] * 3 + ["Wish Family"] * 3

        resp = logged_in_admin.get("/api/admin/wishes?sort=-family_wish_approval_status")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Wish Family"] * 3 + ["Second Family"] * 3

    def test_sort_family_referrer_notes_nulls_last(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        """Wishes whose owner family has no referrer notes (NULL) sort last in both directions."""
        wish_tree["family"].referrer_notes = "Prefers evening calls"
        db.commit()
        for sort_param in ("family_referrer_notes", "-family_referrer_notes"):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert [w["family_name"] for w in items] == ["Wish Family"] * 3 + ["Second Family"] * 3
            assert items[0]["family_referrer_notes"] == "Prefers evening calls"
            assert all(w["family_referrer_notes"] is None for w in items[3:])

    def test_sort_referrer_pickup_window(self, logged_in_admin, wish_tree, second_family_with_wishes, db):
        # Two families need distinct referrers to carry distinct windows —
        # reassign the second family to a fresh referrer for this test only.
        second_ref = Referrer(
            name="Second Referrer",
            family_limit=10,
            phone_number="555-000-0099",
            family_invite_code="KFI-SECO01",
            approval_status=ReferrerApprovalStatus.approved,
        )
        db.add(second_ref)
        db.flush()
        second_family_with_wishes["family"].referrer_id = second_ref.id
        wish_tree["referrer"].pickup_window = datetime(2026, 4, 1, 9, 0, 0, tzinfo=timezone.utc)
        second_ref.pickup_window = datetime(2026, 3, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?sort=referrer_pickup_window")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Second Family"] * 3 + ["Wish Family"] * 3

        resp = logged_in_admin.get("/api/admin/wishes?sort=-referrer_pickup_window")
        assert resp.status_code == 200
        names = [w["family_name"] for w in resp.json()["wishes"]]
        assert names == ["Wish Family"] * 3 + ["Second Family"] * 3

    def test_sort_referrer_name_nulls_last_both_directions(self, logged_in_admin, unassigned_tree):
        """Families without a referrer (NULL) sort last in both directions."""
        for sort_param in ("referrer_name", "-referrer_name"):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert items[0]["referrer_name"] == "Unassigned Sort Referrer"
            assert items[-1]["referrer_name"] is None

    def test_sort_assigned_to_name_nulls_last(self, logged_in_admin, wish_tree, admin_user, db):
        """NULLs sort last in both directions — the single assigned wish leads."""
        admin_user.display_name = "Buyer Bob"
        wish_tree["wishes"][0].assigned_to_id = admin_user.id
        db.commit()
        for sort_param in ("assigned_to_name", "-assigned_to_name"):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert items[0]["assigned_to_name"] == "Buyer Bob"
            assert all(w["assigned_to_name"] is None for w in items[1:])

    def test_sort_created_at(self, logged_in_admin, wish_tree, db):
        w1, w2 = wish_tree["wishes"]
        w1.created_at = datetime(2026, 1, 15, 10, 0, 0, tzinfo=timezone.utc)
        w2.created_at = datetime(2026, 2, 15, 10, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_admin.get("/api/admin/wishes?sort=created_at")
        assert resp.status_code == 200
        items = [w for w in resp.json()["wishes"] if w["id"] in (w1.id, w2.id)]
        assert [w["id"] for w in items] == [w1.id, w2.id]

        resp = logged_in_admin.get("/api/admin/wishes?sort=-created_at")
        assert resp.status_code == 200
        items = [w for w in resp.json()["wishes"] if w["id"] in (w1.id, w2.id)]
        assert [w["id"] for w in items] == [w2.id, w1.id]


# Default (grouped) order tests


def expected_sort_order(tree):
    """The canonical grouped default order for the sort_tree fixture."""
    fw = tree["family_wishes"]
    w = tree["wishes"]
    return [
        fw["a"].id,
        w["a1_practical"].id,
        w["a1_fun"].id,
        w["a2_practical"].id,
        w["a2_fun"].id,
        fw["b"].id,
        w["b1_practical"].id,
        w["b1_fun"].id,
        w["b2_practical"].id,
        w["b2_fun"].id,
        fw["c"].id,
        w["c1_practical"].id,
        w["c1_fun"].id,
        w["c2_practical"].id,
        w["c2_fun"].id,
    ]


class TestDefaultOrder:
    """The grouped default order (referrer → family → person, family wish first)."""

    def test_default_groups_by_family(self, logged_in_admin, sort_tree):
        """Each family's wishes form a contiguous block; blocks follow referrer, family id."""
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert len(items) == 15

        fam_ids = [item["family_id"] for item in items]
        # Collapse consecutive runs — one run per family, in referrer/family order
        runs = [fam_ids[0]]
        for fam_id in fam_ids[1:]:
            if fam_id != runs[-1]:
                runs.append(fam_id)
        assert runs == [sort_tree["fam_a"].id, sort_tree["fam_b"].id, sort_tree["fam_c"].id]
        for fam in (sort_tree["fam_a"], sort_tree["fam_b"], sort_tree["fam_c"]):
            assert fam_ids.count(fam.id) == 5

    def test_default_order_within_family(self, logged_in_admin, sort_tree):
        """Family wish first, then persons in order, practical before fun."""
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        ids = [item["id"] for item in resp.json()["wishes"]]
        assert ids == expected_sort_order(sort_tree)

    def test_default_referrer_group_dominates_family_id(self, logged_in_admin, sort_tree):
        """The lowest family id belongs to ref2's family and sorts after ref1's families."""
        assert sort_tree["fam_c"].id < sort_tree["fam_a"].id
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        ids = [item["id"] for item in resp.json()["wishes"]]
        assert ids.index(sort_tree["family_wishes"]["c"].id) > ids.index(sort_tree["wishes"]["b2_fun"].id)

    def test_explicit_sort_still_applies(self, logged_in_admin, wish_tree):
        """An explicit sort= still orders by that field."""
        resp = logged_in_admin.get("/api/admin/wishes?sort=description")
        assert resp.status_code == 200
        descs = [w["description"] for w in resp.json()["wishes"]]
        assert descs == sorted(descs)

        resp = logged_in_admin.get("/api/admin/wishes?sort=-description")
        assert resp.status_code == 200
        assert [w["description"] for w in resp.json()["wishes"]] == sorted(descs, reverse=True)

    def test_unknown_or_empty_sort_falls_back_to_default(self, logged_in_admin, wish_tree):
        """Unknown or empty sort values fall back to the grouped default (family wish first)."""
        for sort_param in ("bogus", ""):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            by_type = {w["type"]: w for w in items}
            assert [w["id"] for w in items] == [by_type["family"]["id"], by_type["practical"]["id"], by_type["fun"]["id"]]

    def test_default_order_across_pages(self, logged_in_admin, sort_tree):
        """The grouped order continues correctly across pages."""
        full = logged_in_admin.get("/api/admin/wishes")
        assert full.status_code == 200
        full_ids = [w["id"] for w in full.json()["wishes"]]

        paged_ids = []
        for page in (1, 2, 3):
            resp = logged_in_admin.get(f"/api/admin/wishes?page={page}&page_size=5")
            assert resp.status_code == 200
            data = resp.json()
            assert data["total"] == 15
            assert data["total_pages"] == 3
            assert len(data["wishes"]) == 5
            paged_ids.extend(w["id"] for w in data["wishes"])

        assert paged_ids == full_ids
        assert paged_ids == expected_sort_order(sort_tree)

    def test_type_order_practical_fun_adult(self, logged_in_admin, wish_tree, db):
        """A person's wishes order by type: practical, fun, adult.

        An adult wish on a child violates the age-based type rules, but is
        inserted directly at the DB level to exercise the sort key itself.
        """
        adult = Wish(person_id=wish_tree["person"].id, type=WishType.adult, description="A board game night")
        db.add(adult)
        db.commit()

        fam_wish = db.query(Wish).filter(Wish.family_id == wish_tree["family"].id, Wish.type == WishType.family).first()
        resp = logged_in_admin.get(f"/api/admin/wishes?family_id={wish_tree['family'].id}")
        assert resp.status_code == 200
        ids = [w["id"] for w in resp.json()["wishes"]]
        assert ids == [fam_wish.id, wish_tree["wishes"][0].id, wish_tree["wishes"][1].id, adult.id]

    def test_unassigned_families_sort_first(self, logged_in_admin, unassigned_tree):
        """Families without a referrer sort ahead of assigned ones, before family id."""
        assert unassigned_tree["unassigned"].id > unassigned_tree["assigned"].id
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        fam_ids = [w["family_id"] for w in resp.json()["wishes"]]
        assert fam_ids == [unassigned_tree["unassigned"].id, unassigned_tree["assigned"].id]


# Explicit display_id sort tests


class TestDisplayIdSort:
    """sort=display_id orders by the display-ID hierarchy (wish_display_order)."""

    @staticmethod
    def _desc_order(tree):
        """The descending display-ID order for the sort_tree fixture: reversed
        family blocks (referrer/family/person reversed), and within a block
        persons descending, fun before practical, family wish last."""
        fw = tree["family_wishes"]
        w = tree["wishes"]
        return [
            w["c2_fun"].id,
            w["c2_practical"].id,
            w["c1_fun"].id,
            w["c1_practical"].id,
            fw["c"].id,
            w["b2_fun"].id,
            w["b2_practical"].id,
            w["b1_fun"].id,
            w["b1_practical"].id,
            fw["b"].id,
            w["a2_fun"].id,
            w["a2_practical"].id,
            w["a1_fun"].id,
            w["a1_practical"].id,
            fw["a"].id,
        ]

    def test_display_id_asc_matches_grouped_default(self, logged_in_admin, sort_tree):
        """Ascending display_id order is the grouped order for fully enumerated trees."""
        resp = logged_in_admin.get("/api/admin/wishes?sort=display_id")
        assert resp.status_code == 200
        ids = [w["id"] for w in resp.json()["wishes"]]
        assert ids == expected_sort_order(sort_tree)

    def test_display_id_desc_reverses_hierarchy(self, logged_in_admin, sort_tree):
        """Descending reverses the referrer/family/person blocks and the block layout."""
        resp = logged_in_admin.get("/api/admin/wishes?sort=-display_id")
        assert resp.status_code == 200
        ids = [w["id"] for w in resp.json()["wishes"]]
        assert ids == self._desc_order(sort_tree)

    def test_display_id_unenumerated_owners_last_both_directions(self, logged_in_admin, sort_tree, db):
        """Wishes whose owner display id would be "0" (pending family, deleted person) sort last in both directions."""
        pending = make_family(
            db,
            family_wish="Pending family wish",
            referrer_id=sort_tree["ref1"].id,
            family_name="Pending Family",
            contact_name="Pending Contact",
            phone_number="555-3000-0006",
            verification_status=FamilyVerificationStatus.pending,
        )
        db.flush()
        pending_person = Person(family_id=pending.id, given_name="Pending Kid", age=8, role=PersonRole.son)
        db.add(pending_person)
        db.flush()
        pending_wish = Wish(person_id=pending_person.id, type=WishType.practical, description="Pending kid wish")
        db.add(pending_wish)

        deleted_person = Person(family_id=sort_tree["fam_a"].id, given_name="Deleted Kid", age=9, role=PersonRole.son)
        db.add(deleted_person)
        db.flush()
        deleted_person.deleted_at = datetime.now(timezone.utc)
        deleted_person_wish = Wish(person_id=deleted_person.id, type=WishType.fun, description="Deleted kid wish")
        db.add(deleted_person_wish)
        db.commit()

        pending_family_wish = db.query(Wish).filter(Wish.family_id == pending.id, Wish.type == WishType.family).first()
        unenumerated = {pending_family_wish.id, pending_wish.id, deleted_person_wish.id}

        enumerated_asc = expected_sort_order(sort_tree)
        for sort_param, enumerated_expected in (("display_id", enumerated_asc), ("-display_id", self._desc_order(sort_tree))):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            ids = [w["id"] for w in items]
            assert set(ids) == set(enumerated_asc) | unenumerated
            # The enumerated rows keep their exact order; the three
            # un-enumerated ones (display id "0…") occupy the tail.
            assert ids[:15] == enumerated_expected
            assert set(ids[15:]) == unenumerated
            display_ids = {w["id"]: w["display_id"] for w in items}
            assert display_ids[pending_family_wish.id] == "0-F"
            assert display_ids[pending_wish.id] == "0A"
            assert display_ids[deleted_person_wish.id] == "0B"

    def test_display_id_pagination_consistency(self, logged_in_admin, sort_tree):
        """The display_id order continues correctly across pages."""
        full = logged_in_admin.get("/api/admin/wishes?sort=display_id")
        assert full.status_code == 200
        full_ids = [w["id"] for w in full.json()["wishes"]]

        paged_ids = []
        for page in (1, 2, 3, 4):
            resp = logged_in_admin.get(f"/api/admin/wishes?sort=display_id&page={page}&page_size=4")
            assert resp.status_code == 200
            data = resp.json()
            assert data["total"] == 15
            assert data["total_pages"] == 4
            paged_ids.extend(w["id"] for w in data["wishes"])

        assert paged_ids == full_ids == expected_sort_order(sort_tree)


# Display-ID filter tests


@pytest.fixture()
def display_id_tree(db: Session):
    """The three owner shapes a wish can hang off: a verified family with a
    person, an orphan verified family, and a pending (un-enumerated) family.
    """
    ref = Referrer(
        name="Filter Referrer",
        family_limit=10,
        phone_number="555-6000-0001",
        family_invite_code="KFI-FILT01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.flush()

    family = make_family(
        db,
        family_wish="Filter family wish",
        referrer_id=ref.id,
        family_name="Filter Family",
        contact_name="Filter Contact",
        phone_number="555-6000-0002",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.flush()

    person = Person(family_id=family.id, given_name="Filter Kid", age=10, role=PersonRole.son)
    db.add(person)
    db.flush()

    practical = Wish(person_id=person.id, type=WishType.practical, description="Filter practical", size="Medium")
    fun = Wish(person_id=person.id, type=WishType.fun, description="Filter fun")
    db.add_all([practical, fun])

    orphan = make_family(
        db,
        family_wish="Filter orphan family wish",
        family_name="Filter Orphan",
        contact_name="Filter Orphan Contact",
        phone_number="555-6000-0003",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.flush()

    pending = make_family(
        db,
        family_wish="Filter pending family wish",
        referrer_id=ref.id,
        family_name="Filter Pending",
        contact_name="Filter Pending Contact",
        phone_number="555-6000-0004",
        verification_status=FamilyVerificationStatus.pending,
    )
    db.flush()

    pending_person = Person(family_id=pending.id, given_name="Pending Kid", age=8, role=PersonRole.son)
    db.add(pending_person)
    db.flush()

    pending_wish = Wish(person_id=pending_person.id, type=WishType.practical, description="Pending kid wish")
    db.add(pending_wish)
    db.commit()

    return {
        "referrer": ref,
        "family": family,
        "family_wish": db.query(Wish).filter(Wish.family_id == family.id, Wish.type == WishType.family).first(),
        "practical": practical,
        "fun": fun,
        "orphan_wish": db.query(Wish).filter(Wish.family_id == orphan.id, Wish.type == WishType.family).first(),
        "pending_wish": db.query(Wish).filter(Wish.family_id == pending.id, Wish.type == WishType.family).first(),
        "pending_person_wish": pending_wish,
    }


class TestDisplayIdFilter:
    """display_id narrows the list to wishes whose display ID starts with it."""

    @staticmethod
    def _ids(client, **params) -> set[int]:
        resp = client.get("/api/admin/wishes", params=params)
        assert resp.status_code == 200
        return {w["id"] for w in resp.json()["wishes"]}

    def test_every_rendered_display_id_finds_its_own_wish(self, logged_in_admin, display_id_tree):
        """Round trip: the SQL filter agrees with what the list renders.

        This is the test that pins the two renderings of the enumeration rules
        (display_ids.py's Python side and its SQL side) together.
        """
        tree = display_id_tree
        resp = logged_in_admin.get("/api/admin/wishes")
        assert resp.status_code == 200
        rendered = {w["id"]: w["display_id"] for w in resp.json()["wishes"]}
        ref = tree["referrer"].id
        assert set(rendered.values()) == {
            f"{ref}-1-F",
            f"{ref}-1-1A",
            f"{ref}-1-1B",
            "0-1-F",  # orphan family: no referrer, still enumerated
            "0-F",  # pending family: owner not enumerated
            "0A",  # person under the pending family: not enumerated either
        }

        for wish_id, display_id in rendered.items():
            found = self._ids(logged_in_admin, display_id=display_id)
            assert wish_id in found
            # And no more than the rows sharing that display ID.
            assert {wid for wid, did in rendered.items() if did == display_id} == found

    def test_family_and_referrer_prefixes(self, logged_in_admin, display_id_tree):
        """A family prefix returns the family wish and its people's wishes; a
        referrer prefix returns that referrer's whole block.
        """
        tree = display_id_tree
        ref = tree["referrer"].id
        family_block = {tree["family_wish"].id, tree["practical"].id, tree["fun"].id}

        assert self._ids(logged_in_admin, display_id=f"{ref}-1") == family_block
        # One step deeper narrows to the single person.
        assert self._ids(logged_in_admin, display_id=f"{ref}-1-1") == {tree["practical"].id, tree["fun"].id}
        # The referrer segment alone covers every family under it.
        assert self._ids(logged_in_admin, display_id=f"{ref}-") == family_block
        # The orphan family sits in the "0" referrer partition.
        assert self._ids(logged_in_admin, display_id="0-1") == {tree["orphan_wish"].id}

        # Anchored, not substring: "-1-F" occurs only inside longer IDs.
        assert self._ids(logged_in_admin, display_id="-1-F") == set()

    def test_soft_deleted_family_keeps_the_numbering(self, logged_in_admin, display_id_tree, db):
        """A soft-deleted family takes up no position, so the family after it keeps
        the lower one — the enumeration subqueries carry their own ``deleted_at``
        checks (the wish query's Family joins deliberately don't).
        """
        ref = display_id_tree["referrer"].id
        deleted = make_family(
            db,
            family_wish="Filter deleted family wish",
            referrer_id=ref,
            family_name="Filter Deleted",
            contact_name="Filter Deleted Contact",
            phone_number="555-6000-0005",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.flush()
        deleted.deleted_at = datetime.now(timezone.utc)

        later = make_family(
            db,
            family_wish="Filter later family wish",
            referrer_id=ref,
            family_name="Filter Later",
            contact_name="Filter Later Contact",
            phone_number="555-6000-0006",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.flush()
        later_person = Person(family_id=later.id, given_name="Filter Later Kid", age=11, role=PersonRole.son)
        db.add(later_person)
        db.flush()
        later_wish = Wish(person_id=later_person.id, type=WishType.practical, description="Filter later wish")
        db.add(later_wish)
        db.commit()

        later_family_wish = db.query(Wish).filter(Wish.family_id == later.id, Wish.type == WishType.family).first()
        assert self._ids(logged_in_admin, display_id=f"{ref}-2") == {later_family_wish.id, later_wish.id}
        assert self._ids(logged_in_admin, display_id=f"{ref}-3") == set()

    def test_suffix_letter_matches_case_insensitively(self, logged_in_admin, display_id_tree):
        """The A/B/X suffix is part of the match, case-insensitively."""
        tree = display_id_tree
        ref = tree["referrer"].id
        assert self._ids(logged_in_admin, display_id=f"{ref}-1-1a") == {tree["practical"].id}
        assert self._ids(logged_in_admin, display_id=f"{ref}-1-1b") == {tree["fun"].id}
        assert self._ids(logged_in_admin, display_id="0a") == {tree["pending_person_wish"].id}

    def test_wildcards_match_literally(self, logged_in_admin, display_id_tree):
        """A typed ``%`` is a literal character, not a wildcard."""
        tree = display_id_tree
        unenumerated_owner = {tree["orphan_wish"].id, tree["pending_wish"].id, tree["pending_person_wish"].id}
        assert self._ids(logged_in_admin, display_id="0") == unenumerated_owner
        assert self._ids(logged_in_admin, display_id="0%") == set()

    def test_ands_with_a_column_filter(self, logged_in_admin, display_id_tree):
        """display_id ANDs with the other per-column params."""
        tree = display_id_tree
        assert self._ids(logged_in_admin, display_id=f"{tree['referrer'].id}-1", size="Medium") == {tree["practical"].id}
        assert self._ids(logged_in_admin, display_id="0", person_given_name="Filter") == set()

    def test_works_without_the_display_id_column(self, logged_in_admin, display_id_tree):
        """The filter is independent of the ``columns`` param."""
        resp = logged_in_admin.get("/api/admin/wishes", params={"display_id": "0", "columns": "description"})
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert all("display_id" not in w for w in items)

    def test_live_wish_under_soft_deleted_person_is_not_enumerated(self, logged_in_admin, display_id_tree, db):
        """Person deletion normally cascades to the wishes, so this shape only
        arises outside the cascade — but the SQL twin must still agree with the
        Python rendering: a deleted person is not enumerated, owner "0".
        """
        ref = display_id_tree["referrer"].id
        ghost = Person(family_id=display_id_tree["family"].id, given_name="Ghost Kid", age=12, role=PersonRole.son)
        db.add(ghost)
        db.flush()
        ghost_wish = Wish(person_id=ghost.id, type=WishType.practical, description="Ghost wish")
        db.add(ghost_wish)
        db.flush()
        ghost.deleted_at = datetime.now(timezone.utc)
        db.commit()

        rendered = {w["id"]: w["display_id"] for w in logged_in_admin.get("/api/admin/wishes").json()["wishes"]}
        assert rendered[ghost_wish.id] == "0A"
        # The filter finds it under "0" (shared with the other un-enumerated
        # owners) and — unlike a bare prefix match — not under the family's.
        assert self._ids(logged_in_admin, display_id="0a") == {display_id_tree["pending_person_wish"].id, ghost_wish.id}
        assert ghost_wish.id not in self._ids(logged_in_admin, display_id=f"{ref}-1")

    def test_match_respects_segment_boundaries(self, logged_in_admin, display_id_tree, db):
        """A term ending in a digit stops at the segment boundary: "-1" must
        not reach position 10, "-1-1" not person 10.
        """
        ref = display_id_tree["referrer"].id
        family = display_id_tree["family"]

        # Families 2..10 under the same referrer (family 1 is the fixture's).
        for i in range(2, 11):
            make_family(
                db,
                family_wish=f"Seg family {i} wish",
                referrer_id=ref,
                family_name=f"Seg Family {i}",
                contact_name=f"Seg Contact {i}",
                phone_number=f"555-62{i:03d}-0001",
                verification_status=FamilyVerificationStatus.verified,
            )
        # Persons 2..10 under the fixture's family, each with a practical wish.
        seg_person_wishes = {}
        for i in range(2, 11):
            person = Person(family_id=family.id, given_name=f"Seg Kid {i}", age=9, role=PersonRole.son)
            db.add(person)
            db.flush()
            wish = Wish(person_id=person.id, type=WishType.practical, description=f"Seg wish {i}")
            db.add(wish)
            db.flush()
            seg_person_wishes[i] = wish
        db.commit()

        # "-1" covers family 1's whole block, but stops at the boundary: family
        # 10's rows stay out.
        assert self._ids(logged_in_admin, display_id=f"{ref}-1") == {
            display_id_tree["family_wish"].id,
            display_id_tree["practical"].id,
            display_id_tree["fun"].id,
            *(w.id for w in seg_person_wishes.values()),
        }
        # Person position 1 likewise stops before person 10.
        assert self._ids(logged_in_admin, display_id=f"{ref}-1-1") == {display_id_tree["practical"].id, display_id_tree["fun"].id}
        # The full two-digit segments match on their own.
        tenth_family_wish = db.query(Wish).filter(Wish.description == "Seg family 10 wish").first()
        assert self._ids(logged_in_admin, display_id=f"{ref}-10") == {tenth_family_wish.id}
        assert self._ids(logged_in_admin, display_id=f"{ref}-1-10") == {seg_person_wishes[10].id}


# Get endpoint tests


class TestGetWish:
    def test_get_valid_wish(self, test_client, admin_user, wish_tree):
        """Get a valid wish returns detail with person context."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get(f"/api/admin/wishes/{wish_tree['wishes'][0].id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == wish_tree["wishes"][0].id
        assert data["person_given_name"] == "WishChild"
        assert data["person_family_name"] == "Wish Family"

    def test_get_nonexistent_wish(self, test_client, admin_user):
        """Non-existent wish returns 404."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.get("/api/admin/wishes/99999")
        assert resp.status_code == 404

    def test_get_soft_deleted_wish(self, test_client, admin_user, wish_tree, db):
        """Soft-deleted wish returns 404."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_tree["wishes"][0].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.get(f"/api/admin/wishes/{wish_tree['wishes'][0].id}")
        assert resp.status_code == 404

    def test_get_family_wish(self, test_client, admin_user, wish_tree, db):
        """Family wish returns detail with null person fields."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.get(f"/api/admin/wishes/{w.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["type"] == "family"
        assert data["description"] == "Warm clothes"
        assert data["person_id"] is None
        assert data["person_given_name"] is None
        assert data["person_family_name"] is None


# Patch endpoint tests


class TestPatchWish:
    def test_update_description(self, test_client, admin_user, wish_tree):
        """Update description only."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"description": "Updated backpack"},
        )
        assert resp.status_code == 200
        assert resp.json()["description"] == "Updated backpack"

    def test_update_size(self, test_client, admin_user, wish_tree):
        """Update size."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"size": "Large"},
        )
        assert resp.status_code == 200
        assert resp.json()["size"] == "Large"

    def test_update_color(self, test_client, admin_user, wish_tree):
        """Update color."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"color": "Blue"},
        )
        assert resp.status_code == 200
        assert resp.json()["color"] == "Blue"

    def test_update_color_empty_clears(self, test_client, admin_user, wish_tree):
        """Sending '' clears color to NULL."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_id = wish_tree["wishes"][0].id
        resp = test_client.patch(f"/api/admin/wishes/{wish_id}", json={"color": "Blue"})
        assert resp.status_code == 200

        resp = test_client.patch(f"/api/admin/wishes/{wish_id}", json={"color": ""})
        assert resp.status_code == 200
        assert resp.json()["color"] is None

    def test_update_size_empty_clears(self, test_client, admin_user, wish_tree):
        """Sending '' clears size to NULL."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(f"/api/admin/wishes/{wish_tree['wishes'][0].id}", json={"size": ""})
        assert resp.status_code == 200
        assert resp.json()["size"] is None

    def test_update_size_zero_clears(self, test_client, admin_user, wish_tree, db):
        """Sending '0' (the UI's N/A marker) clears size to NULL."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.size = "Large"
        db.commit()

        resp = test_client.patch(f"/api/admin/wishes/{wish.id}", json={"size": "0"})
        assert resp.status_code == 200
        assert resp.json()["size"] is None

    def test_update_size_junk_type_422(self, test_client, admin_user, wish_tree):
        """Non-string junk on size 422s (previously slipped through to the DB)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(f"/api/admin/wishes/{wish_tree['wishes'][0].id}", json={"size": [1]})
        assert resp.status_code == 422

    def test_update_purchased_where_junk_type_422(self, test_client, admin_user, wish_tree):
        """Non-string junk on purchased_where 422s."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchased_where": 42},
        )
        assert resp.status_code == 422

    def test_update_purchaser_note_overlong_422(self, test_client, admin_user, wish_tree):
        """Over-length purchaser_note 422s (new — column is String(400))."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchaser_note": "x" * 401},
        )
        assert resp.status_code == 422

    def test_change_type_valid(self, test_client, admin_user, wish_tree, db):
        """Change type to another valid type for person's age (after removing conflict)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # Child (age 10) can have practical or fun
        # Soft-delete the existing fun wish to avoid unique constraint conflict
        fun_wish = [w for w in wish_tree["wishes"] if w.type == WishType.fun][0]
        fun_wish.deleted_at = datetime.now(timezone.utc)
        db.commit()

        wish = wish_tree["wishes"][0]  # practical
        resp = test_client.patch(
            f"/api/admin/wishes/{wish.id}",
            json={"type": "fun"},
        )
        assert resp.status_code == 200
        assert resp.json()["type"] == "fun"

    def test_change_type_invalid(self, test_client, admin_user, wish_tree):
        """Change type to invalid type for person's age returns 400."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # Child (age 10) cannot have adult type
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"type": "adult"},
        )
        assert resp.status_code == 400

    def test_update_family_wish_description(self, test_client, admin_user, wish_tree, db):
        """Family wish description is editable like any other wish."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.patch(f"/api/admin/wishes/{w.id}", json={"description": "Updated family wish"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["description"] == "Updated family wish"
        assert data["person_id"] is None

    def test_change_type_on_family_wish_rejected(self, test_client, admin_user, wish_tree, db):
        """Type is fixed per owner — a family wish cannot change type."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.patch(f"/api/admin/wishes/{w.id}", json={"type": "fun"})
        assert resp.status_code == 400
        assert resp.json()["detail"] == "The type of a family wish can't be changed."
        assert w.type == WishType.family

    def test_set_assigned_to_id(self, test_client, admin_user, wish_tree):
        """Set assigned_to_id to a valid user."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"assigned_to_id": admin_user.id},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_to_id"] == admin_user.id

    def test_clear_assigned_to_id(self, test_client, admin_user, wish_tree, db):
        """Clear assigned_to_id via 0 sentinel."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = admin_user.id
        db.commit()

        resp = test_client.patch(
            f"/api/admin/wishes/{wish.id}",
            json={"assigned_to_id": 0},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_to_id"] is None

    def test_set_assigned_to_id_junk_type_422(self, test_client, admin_user, wish_tree):
        """Non-integer junk 422s (lists hit the DB, non-numeric strings 500'd in the route)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_id = wish_tree["wishes"][0].id
        for junk in ([1], "abc"):
            resp = test_client.patch(f"/api/admin/wishes/{wish_id}", json={"assigned_to_id": junk})
            assert resp.status_code == 422

    def test_set_assigned_to_id_boolean_422(self, test_client, admin_user, wish_tree):
        """true 422s (previously slipped through the object union and 500'd in the route query)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(f"/api/admin/wishes/{wish_tree['wishes'][0].id}", json={"assigned_to_id": True})
        assert resp.status_code == 422

    def test_set_assigned_to_id_wrong_role_400(self, test_client, admin_user, referrer_user, wish_tree):
        """Assigning to a non-admin/non-purchaser role is rejected — the purchaser queue is the only view of assigned wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"assigned_to_id": referrer_user.id},
        )
        assert resp.status_code == 400
        assert "admin or purchaser" in resp.json()["detail"]

    def test_set_assigned_to_id_soft_deleted_400(self, test_client, admin_user, referrer_user, wish_tree, db):
        """Assigning to a soft-deleted user is rejected (would be invisible work until/unless restored)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        referrer_user.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"assigned_to_id": referrer_user.id},
        )
        assert resp.status_code == 400
        assert "already been deleted" in resp.json()["detail"]

    def test_set_purchased_at(self, test_client, admin_user, wish_tree):
        """Set purchased_at."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        dt = "2026-01-15"
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchased_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is not None

    def test_clear_purchased_at(self, test_client, admin_user, wish_tree, db):
        """'' clears purchased_at (partial-update sentinel convention); null is a no-op."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        db.commit()

        # null is a no-op (partial-update convention)
        resp = test_client.patch(
            f"/api/admin/wishes/{wish.id}",
            json={"purchased_at": None},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is not None

        # '' clears to NULL
        resp = test_client.patch(
            f"/api/admin/wishes/{wish.id}",
            json={"purchased_at": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is None

    def test_invalid_purchased_at_422(self, test_client, admin_user, wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchased_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_invalid_received_at_422(self, test_client, admin_user, wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"received_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_set_purchased_where(self, test_client, admin_user, wish_tree):
        """Set purchased_where."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_where"] == "Target"

    def test_set_received_at(self, test_client, admin_user, wish_tree):
        """Set received_at."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        dt = "2026-02-01"
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"received_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["received_at"] is not None

    def test_set_purchaser_note(self, test_client, admin_user, wish_tree):
        """Set purchaser_note."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.patch(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}",
            json={"purchaser_note": "Got it on sale"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Got it on sale"

    def test_clear_purchaser_note(self, test_client, admin_user, wish_tree, db):
        """Clear purchaser_note via empty string sentinel."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchaser_note = "Existing note"
        db.commit()

        resp = test_client.patch(
            f"/api/admin/wishes/{wish.id}",
            json={"purchaser_note": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] is None


# Mark-purchased endpoint tests


class TestMarkPurchased:
    def test_normal_case(self, test_client, admin_user, wish_tree):
        """Normal mark-purchased sets purchased_at and purchased_where."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}/mark-purchased",
            json={"purchased_where": "Walmart"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is not None
        assert data["purchased_where"] == "Walmart"

    def test_purchased_at_explicit(self, test_client, admin_user, wish_tree):
        """An explicit purchased_at is used as-is."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        dt = "2026-02-14"
        resp = test_client.post(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}/mark-purchased",
            json={"purchased_where": "Walmart", "purchased_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] == dt

    def test_purchased_at_clear(self, test_client, admin_user, wish_tree, db):
        """'' clears purchased_at (null/omitted default to today)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        db.commit()
        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_at": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is None

    def test_purchased_at_invalid_422(self, test_client, admin_user, wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}/mark-purchased",
            json={"purchased_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_mark_purchased_empty_purchased_where_clears(self, test_client, admin_user, wish_tree, db):
        """'' on purchased_where clears it to NULL (previously stored '' as-is)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchased_where = "Old store"
        db.commit()

        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_where"] is None

    def test_mark_purchased_family_wish(self, test_client, admin_user, wish_tree, db):
        """Family wish can be marked purchased (person fields stay null)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.post(
            f"/api/admin/wishes/{w.id}/mark-purchased",
            json={"purchased_where": "Walmart"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is not None
        assert data["purchased_where"] == "Walmart"
        assert data["person_id"] is None

    def test_assignment_preserved(self, test_client, admin_user, wish_tree, db):
        """Without ``assign_to_self``, mark-purchased leaves someone else's wish with them."""
        from app.auth import get_password_hash

        # Create another user and assign the wish to them
        other_user = User(
            email="other_admin@test.com",
            hashed_password=get_password_hash("OtherPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_user)
        db.commit()
        db.refresh(other_user)

        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = other_user.id
        db.commit()

        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is not None
        assert resp.json()["assigned_to_id"] == other_user.id

    def test_assign_to_self_hands_the_wish_to_the_admin(self, test_client, admin_user, wish_tree, db):
        """``assign_to_self`` reassigns the wish to the caller in the same request."""
        from app.auth import get_password_hash

        other_user = User(
            email="other_admin_assign@test.com",
            hashed_password=get_password_hash("OtherPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_user)
        db.commit()
        db.refresh(other_user)

        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = other_user.id
        db.commit()

        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target", "assign_to_self": True},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is not None
        assert resp.json()["assigned_to_id"] == admin_user.id
        db.refresh(wish)
        assert wish.assigned_to_id == admin_user.id

    def test_unassigned_is_claimed_by_the_admin(self, test_client, admin_user, wish_tree):
        """An unassigned wish is claimed outright — there is no one to ask."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        assert wish.assigned_to_id is None

        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": None},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_to_id"] == admin_user.id

    def test_note_preservation_omit(self, test_client, admin_user, wish_tree, db):
        """Omitting purchaser_note keeps existing note."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchaser_note = "Existing note"
        db.commit()

        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Existing note"

    def test_note_overwrite(self, test_client, admin_user, wish_tree, db):
        """Providing purchaser_note overwrites existing note."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchaser_note = "Old note"
        db.commit()

        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target", "purchaser_note": "New note"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "New note"

    def test_received_at_set(self, test_client, admin_user, wish_tree):
        """Providing received_at sets it."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        dt = "2026-02-15"
        resp = test_client.post(
            f"/api/admin/wishes/{wish_tree['wishes'][0].id}/mark-purchased",
            json={"purchased_where": "Target", "received_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["received_at"] is not None

    def test_received_at_preservation_omit(self, test_client, admin_user, wish_tree, db):
        """Omitting received_at keeps existing value."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        existing = date(2026, 1, 10)
        wish.received_at = existing
        db.commit()

        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["received_at"] == existing.isoformat()


# Batch-assign endpoint tests


class TestBatchAssign:
    def test_success_multiple(self, test_client, admin_user, wish_tree, second_family_with_wishes):
        """Successfully assign multiple wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish_ids = [w.id for w in wish_tree["wishes"]] + [w.id for w in second_family_with_wishes["wishes"]]
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": wish_ids, "assigned_to_id": admin_user.id},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_count"] == 4

    def test_batch_assign_duplicate_ids_counted_once(self, test_client, admin_user, wish_tree, db):
        """Duplicate wish IDs are deduplicated — assigned_count counts unique wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id], "assigned_to_id": admin_user.id},
        )
        assert resp.status_code == 200
        assert resp.json() == {"assigned_count": 2}

        fresh = db.get(Wish, wishes[0].id)
        assert fresh.assigned_to_id == admin_user.id

    def test_fail_fast_invalid_wish_id(self, test_client, admin_user, wish_tree):
        """Fail-fast when one wish ID doesn't exist."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={
                "wish_ids": [wish_tree["wishes"][0].id, 99999],
                "assigned_to_id": admin_user.id,
            },
        )
        assert resp.status_code == 400

    def test_fail_fast_invalid_user(self, test_client, admin_user, wish_tree):
        """Fail-fast when assigned_to_id user doesn't exist."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [wish_tree["wishes"][0].id], "assigned_to_id": 99999},
        )
        assert resp.status_code == 400

    def test_fail_fast_wrong_role_user(self, test_client, admin_user, referrer_user, wish_tree, db):
        """Fail-fast when assigned_to_id user is not admin/purchaser; nothing is assigned."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [wish_tree["wishes"][0].id], "assigned_to_id": referrer_user.id},
        )
        assert resp.status_code == 400
        assert "admin or purchaser" in resp.json()["detail"]
        assert db.get(Wish, wish_tree["wishes"][0].id).assigned_to_id is None

    def test_fail_fast_soft_deleted_user(self, test_client, admin_user, referrer_user, wish_tree, db):
        """Fail-fast when assigned_to_id user is soft-deleted."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        referrer_user.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [wish_tree["wishes"][0].id], "assigned_to_id": referrer_user.id},
        )
        assert resp.status_code == 400
        assert "already been deleted" in resp.json()["detail"]

    def test_single_wish(self, test_client, admin_user, wish_tree):
        """Batch assign with a single wish."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [wish_tree["wishes"][0].id], "assigned_to_id": admin_user.id},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_count"] == 1

    def test_batch_unassign(self, test_client, admin_user, wish_tree, db):
        """Batch-unassign wishes via assigned_to_id=0 sentinel."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        # Pre-assign wishes
        for w in wish_tree["wishes"]:
            w.assigned_to_id = admin_user.id
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-assign",
            json={"wish_ids": [w.id for w in wish_tree["wishes"]], "assigned_to_id": 0},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_count"] == 2

        # Verify wishes are unassigned
        for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wish_tree["wishes"]])).all():
            assert w.assigned_to_id is None


# Unmark-purchased endpoint tests


class TestUnmarkPurchased:
    def test_unmark_clears_purchase_fields(self, test_client, admin_user, wish_tree, db):
        """Unmark clears purchased_at, purchased_where and received_at."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        wish.purchased_where = "Walmart"
        wish.received_at = date(2026, 2, 15)
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is None
        assert data["purchased_where"] is None
        assert data["received_at"] is None

    def test_unmark_preserves_note(self, test_client, admin_user, wish_tree, db):
        """The purchaser note survives the undo."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        wish.purchaser_note = "Bought the wrong item"
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Bought the wrong item"

    def test_unmark_any_wish(self, test_client, admin_user, wish_tree, db):
        """Admin can unmark a wish marked by someone else; assignment is untouched."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        from app.auth import get_password_hash

        purchaser = User(
            email="unmark-purchaser@test.com",
            hashed_password=get_password_hash("PurchPass123!"),
            role=UserRole.purchaser,
            display_name=None,
        )
        db.add(purchaser)
        db.commit()
        db.refresh(purchaser)

        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = purchaser.id
        wish.purchased_at = date.today()
        wish.purchased_where = "Target"
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is None
        assert data["purchased_where"] is None
        # Unmark does not reassign — the wish stays with its original owner
        assert data["assigned_to_id"] == purchaser.id

    def test_unmark_not_purchased_400(self, test_client, admin_user, wish_tree):
        """Unmarking a wish that is not marked purchased is a 400."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 400

    def test_unmark_deleted_wish_404(self, test_client, admin_user, wish_tree, db):
        """Unmarking a soft-deleted wish is a 404."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 404


# Batch mark-purchased endpoint tests


class TestBatchMarkPurchased:
    def test_batch_mark_success_multiple(self, test_client, admin_user, wish_tree, second_family_with_wishes, db):
        """Batch mark sets purchase fields on all selected wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"] + second_family_with_wishes["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={
                "wish_ids": [w.id for w in wishes],
                "purchased_where": "Walmart",
                "received_at": "2026-02-15",
            },
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 4, "assigned_count": 4}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_where == "Walmart"
            assert fresh[w.id].received_at is not None
            # Unassigned wishes are claimed by the caller
            assert fresh[w.id].assigned_to_id == admin_user.id

    def test_batch_mark_purchased_at_explicit(self, test_client, admin_user, wish_tree, db):
        """An explicit purchased_at is applied to every wish in the batch."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        dt = "2026-02-14"
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": dt},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_at.isoformat() == dt

    def test_batch_mark_purchased_at_clear(self, test_client, admin_user, wish_tree, db):
        """'' clears purchased_at on every wish in the batch."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        for w in wishes:
            w.purchased_at = date.today()
        db.commit()
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": ""},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is None

    def test_batch_mark_purchased_at_invalid_422(self, test_client, admin_user, wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_batch_mark_duplicate_ids_counted_once(self, test_client, admin_user, wish_tree, db):
        """Duplicate wish IDs are deduplicated — marked_count counts unique wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id], "purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2, "assigned_count": 2}

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.purchased_where == "Target"

    def test_batch_mark_family_wish(self, test_client, admin_user, wish_tree, db):
        """A family wish can be batch marked (person fields stay null)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id], "purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 1, "assigned_count": 1}

        fresh = db.query(Wish).filter(Wish.id == w.id).first()
        assert fresh.purchased_at is not None
        assert fresh.purchased_where == "Target"

    def test_batch_mark_preserves_assignment(self, test_client, admin_user, wish_tree, db):
        """Batch mark leaves a wish someone else holds with them; assigned_count stays 0."""
        from app.auth import get_password_hash

        other_user = User(
            email="other_batch_mark@test.com",
            hashed_password=get_password_hash("OtherPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_user)
        db.commit()
        db.refresh(other_user)

        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = other_user.id
        db.commit()

        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [wish.id], "purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 1, "assigned_count": 0}

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.purchased_at is not None
        assert fresh.assigned_to_id == other_user.id

    def test_batch_assign_to_self_takes_over_foreign_wishes(self, test_client, admin_user, wish_tree, db):
        """``assign_to_self`` hands the selected wishes someone else holds to the caller;
        already-mine wishes keep their assignee."""
        from app.auth import get_password_hash

        other_user = User(
            email="other_batch_takeover@test.com",
            hashed_password=get_password_hash("OtherPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_user)
        db.commit()
        db.refresh(other_user)

        w1, w2 = wish_tree["wishes"]
        w1.assigned_to_id = other_user.id
        w2.assigned_to_id = admin_user.id
        db.commit()

        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w1.id, w2.id], "purchased_where": "Target", "assign_to_self": True},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2, "assigned_count": 1}

        db.refresh(w1)
        db.refresh(w2)
        assert w1.purchased_at is not None
        assert w1.assigned_to_id == admin_user.id
        assert w2.assigned_to_id == admin_user.id

    def test_batch_assign_to_self_takes_over_unassigned_too(self, test_client, admin_user, wish_tree, db):
        """Unassigned wishes come to the caller too — the whole purchase is theirs."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w1, w2 = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w1.id, w2.id], "assign_to_self": True},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2, "assigned_count": 2}

        db.refresh(w1)
        db.refresh(w2)
        assert w1.assigned_to_id == admin_user.id
        assert w2.assigned_to_id == admin_user.id

    def test_batch_mark_null_purchased_where_clears(self, test_client, admin_user, wish_tree, db):
        """purchased_where=null clears any existing value."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        for w in wishes:
            w.purchased_where = "Old store"
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": None},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2, "assigned_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_where is None

    def test_batch_mark_received_at_clear(self, test_client, admin_user, wish_tree, db):
        """received_at='' clears any existing value (partial-update sentinel)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        existing = date(2026, 1, 10)
        for w in wishes:
            w.received_at = existing
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "received_at": ""},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at is None

    def test_batch_mark_received_at_omit_preserves(self, test_client, admin_user, wish_tree, db):
        """Omitting received_at keeps the existing value."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        existing = date(2026, 1, 10)
        for w in wishes:
            w.received_at = existing
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == existing

    def test_batch_mark_does_not_touch_purchaser_note(self, test_client, admin_user, wish_tree, db):
        """Batch mark leaves per-item purchaser notes untouched."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        wishes[0].purchaser_note = "Note one"
        wishes[1].purchaser_note = "Note two"
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        assert fresh[wishes[0].id].purchaser_note == "Note one"
        assert fresh[wishes[1].id].purchaser_note == "Note two"

    def test_batch_mark_empty_wish_ids_422(self, test_client, admin_user):
        """Empty wish_ids list is rejected."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [], "purchased_where": "Target"},
        )
        assert resp.status_code == 422

    def test_batch_mark_fail_fast_invalid_wish_id(self, test_client, admin_user, wish_tree, db):
        """Missing wish ID → 400 and nothing is mutated."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [wish.id, 99999], "purchased_where": "Target"},
        )
        assert resp.status_code == 400

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.purchased_at is None

    def test_batch_mark_fail_fast_soft_deleted(self, test_client, admin_user, wish_tree, db):
        """Soft-deleted wish ID → 400 and nothing is mutated."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        wishes[1].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 400

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.purchased_at is None


# Batch-mark-received endpoint tests


class TestBatchMarkReceived:
    def test_batch_mark_defaults_to_today(self, test_client, admin_user, wish_tree, db):
        """Omitting received_at stamps today's Pacific day on every wish."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post("/api/admin/wishes/batch-mark-received", json={"wish_ids": [w.id for w in wishes]})
        assert resp.status_code == 200
        assert resp.json() == {"received_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == pacific_today()

    def test_batch_mark_explicit_date(self, test_client, admin_user, wish_tree, db):
        """An explicit received_at is applied to every wish in the batch."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == date(2026, 2, 15)

    def test_batch_mark_clear(self, test_client, admin_user, wish_tree, db):
        """received_at='' clears any existing value on every wish."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        for w in wishes:
            w.received_at = date(2026, 1, 10)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": ""},
        )
        assert resp.status_code == 200
        assert resp.json() == {"received_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at is None

    def test_batch_mark_leaves_purchase_fields_alone(self, test_client, admin_user, wish_tree, db):
        """Marking received never touches the purchase fields or the assignment.

        A gift can be received without a recorded purchase (it may have come
        from a source other than a purchaser's shopping trip), so the write is
        received_at-only — in particular purchased_where survives.
        """
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        assigned_wish = wish_tree["wishes"][0]
        for w in wishes:
            w.purchased_at = date(2026, 2, 1)
            w.purchased_where = "Walmart"
            w.purchaser_note = "Bought in bulk"
        assigned_wish.assigned_to_id = admin_user.id
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == date(2026, 2, 15)
            assert fresh[w.id].purchased_at == date(2026, 2, 1)
            assert fresh[w.id].purchased_where == "Walmart"
            assert fresh[w.id].purchaser_note == "Bought in bulk"
            assert fresh[w.id].printed_at is None
        assert fresh[assigned_wish.id].assigned_to_id == admin_user.id

    def test_batch_mark_does_not_stamp_purchased_at(self, test_client, admin_user, wish_tree, db):
        """An unpurchased wish stays unpurchased after being marked received."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [wish.id], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.received_at == date(2026, 2, 15)
        assert fresh.purchased_at is None

    def test_batch_mark_duplicate_ids_counted_once(self, test_client, admin_user, wish_tree, db):
        """Duplicate wish IDs are deduplicated — received_count counts unique wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"received_count": 2}

    def test_batch_mark_invalid_date_422(self, test_client, admin_user, wish_tree):
        """A malformed date is rejected with 422, not a 500 from the DB."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [wish_tree["wishes"][0].id], "received_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_batch_mark_empty_wish_ids_422(self, test_client, admin_user):
        """Empty wish_ids list is rejected."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post("/api/admin/wishes/batch-mark-received", json={"wish_ids": []})
        assert resp.status_code == 422

    def test_batch_mark_fail_fast_missing(self, test_client, admin_user, wish_tree, db):
        """A missing wish ID → 400 and nothing is stamped."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [wish.id, 99999], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 400

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.received_at is None

    def test_batch_mark_fail_fast_soft_deleted(self, test_client, admin_user, wish_tree, db):
        """Soft-deleted wish ID → 400 and nothing is stamped."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        wishes[1].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 400

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.received_at is None


# Mark-printed endpoint tests


class TestMarkPrinted:
    def test_mark_printed_sets_timestamp(self, test_client, admin_user, wish_tree, db):
        """mark-printed sets printed_at (now, UTC) and nothing else."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        resp = test_client.post(f"/api/admin/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 200
        data = resp.json()
        assert data["printed_at"] is not None
        assert data["purchased_at"] is None
        assert data["assigned_to_id"] is None

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is not None

    def test_remark_printed_overwrites(self, test_client, admin_user, wish_tree, db):
        """Re-marking overwrites the timestamp (reads as last marked printed)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 200
        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at > datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)

    def test_mark_printed_family_wish(self, test_client, admin_user, wish_tree, db):
        """Family wishes can be marked printed (person fields stay null)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w = family_wish(db, wish_tree)
        resp = test_client.post(f"/api/admin/wishes/{w.id}/mark-printed")
        assert resp.status_code == 200
        data = resp.json()
        assert data["printed_at"] is not None
        assert data["person_id"] is None

    def test_mark_printed_nonexistent_404(self, test_client, admin_user):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post("/api/admin/wishes/99999/mark-printed")
        assert resp.status_code == 404

    def test_mark_printed_soft_deleted_404(self, test_client, admin_user, wish_tree, db):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = test_client.post(f"/api/admin/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 404

    def test_unmark_printed_clears(self, test_client, admin_user, wish_tree, db):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        wish.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = test_client.post(f"/api/admin/wishes/{wish.id}/unmark-printed")
        assert resp.status_code == 200
        assert resp.json()["printed_at"] is None
        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is None

    def test_unmark_printed_not_marked_400(self, test_client, admin_user, wish_tree):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post(f"/api/admin/wishes/{wish_tree['wishes'][0].id}/unmark-printed")
        assert resp.status_code == 400

    def test_non_admin_mark_printed_403(self, test_client, referrer_user, wish_tree):
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.post(f"/api/admin/wishes/{wish_tree['wishes'][0].id}/mark-printed")
        assert resp.status_code == 403
        resp = test_client.post(f"/api/admin/wishes/{wish_tree['wishes'][0].id}/unmark-printed")
        assert resp.status_code == 403


# Batch mark/unmark printed tests


class TestBatchPrintMark:
    def test_batch_mark_success_multiple(self, test_client, admin_user, wish_tree, second_family_with_wishes, db):
        """Batch mark sets printed_at (now) on all selected wishes."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"] + second_family_with_wishes["wishes"]
        resp = test_client.post("/api/admin/wishes/batch-mark-printed", json={"wish_ids": [w.id for w in wishes]})
        assert resp.status_code == 200
        assert resp.json() == {"printed_count": 4}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].printed_at is not None

    def test_batch_mark_duplicate_ids_counted_once(self, test_client, admin_user, wish_tree, db):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-printed",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"printed_count": 2}

    def test_batch_mark_fail_fast_missing(self, test_client, admin_user, wish_tree, db):
        """A missing wish ID → 400 and nothing is stamped."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wish = wish_tree["wishes"][0]
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-printed",
            json={"wish_ids": [wish.id, 99999]},
        )
        assert resp.status_code == 400
        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is None

    def test_batch_mark_fail_fast_soft_deleted(self, test_client, admin_user, wish_tree, db):
        """A soft-deleted wish ID → 400 and nothing is stamped."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        wishes[1].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-mark-printed",
            json={"wish_ids": [w.id for w in wishes]},
        )
        assert resp.status_code == 400
        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.printed_at is None

    def test_batch_mark_empty_wish_ids_422(self, test_client, admin_user):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post("/api/admin/wishes/batch-mark-printed", json={"wish_ids": []})
        assert resp.status_code == 422

    def test_batch_unmark_clears_only_marked(self, test_client, admin_user, wish_tree, db):
        """Unmark clears printed_at where set; never-marked wishes are untouched
        and the count reports wishes actually cleared."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w1, w2 = wish_tree["wishes"]
        w1.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-unmark-printed",
            json={"wish_ids": [w1.id, w2.id]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"unprinted_count": 1}

        fresh1 = db.query(Wish).filter(Wish.id == w1.id).first()
        fresh2 = db.query(Wish).filter(Wish.id == w2.id).first()
        assert fresh1.printed_at is None
        assert fresh2.printed_at is None

    def test_batch_unmark_all_unmarked_is_noop(self, test_client, admin_user, wish_tree):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        wishes = wish_tree["wishes"]
        resp = test_client.post(
            "/api/admin/wishes/batch-unmark-printed",
            json={"wish_ids": [w.id for w in wishes]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"unprinted_count": 0}

    def test_batch_unmark_fail_fast_missing(self, test_client, admin_user, wish_tree, db):
        """A missing wish ID → 400 and nothing is cleared."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        w1, w2 = wish_tree["wishes"]
        w1.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = test_client.post(
            "/api/admin/wishes/batch-unmark-printed",
            json={"wish_ids": [w1.id, 99999]},
        )
        assert resp.status_code == 400
        fresh1 = db.query(Wish).filter(Wish.id == w1.id).first()
        fresh2 = db.query(Wish).filter(Wish.id == w2.id).first()
        assert fresh1.printed_at is not None
        assert fresh2.printed_at is None

    def test_batch_unmark_empty_wish_ids_422(self, test_client, admin_user):
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        resp = test_client.post("/api/admin/wishes/batch-unmark-printed", json={"wish_ids": []})
        assert resp.status_code == 422

    def test_non_admin_batch_print_mark_403(self, test_client, referrer_user, wish_tree):
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.post(
            "/api/admin/wishes/batch-mark-printed",
            json={"wish_ids": [wish_tree["wishes"][0].id]},
        )
        assert resp.status_code == 403
        resp = test_client.post(
            "/api/admin/wishes/batch-unmark-printed",
            json={"wish_ids": [wish_tree["wishes"][0].id]},
        )
        assert resp.status_code == 403


# Wish cards endpoint tests


class TestAdminWishCards:
    def _login_tree_admin(self, test_client, tree) -> None:
        resp = test_client.post(
            "/api/auth/login",
            json={"email": tree["admin"].email, "password": "AdminPass123!"},
        )
        assert resp.status_code == 200

    def test_single_family_group(self, test_client, wish_tree, db):
        """Assigned wishes group into one family block with person card data."""
        for w in wish_tree["wishes"]:
            w.assigned_to_id = wish_tree["admin"].id
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1

        ref_id = wish_tree["referrer"].id
        fam = data[0]
        assert fam["display_id"] == f"{ref_id}-1"
        # The family wish is not assigned — no family card
        assert fam["family_wish"] is None

        assert len(fam["people"]) == 1
        person = fam["people"][0]
        assert person["display_id"] == f"{ref_id}-1-1"
        assert person["given_name"] == "WishChild"
        assert person["role"] == PersonRole.son.value
        assert person["age"] == 10

        # Wishes in type display order (practical → fun), with their own display IDs
        assert [w["display_id"] for w in person["wishes"]] == [f"{ref_id}-1-1A", f"{ref_id}-1-1B"]
        assert [w["description"] for w in person["wishes"]] == ["A backpack", "A doll"]
        # Purchase-tracking fields ride along (null until set) — the print option renders them
        assert all(w["purchased_where"] is None and w["purchaser_note"] is None for w in person["wishes"])

    def test_printed_at_on_cards_and_sheet_is_read_only(self, test_client, wish_tree, db):
        """printed_at rides along on card wishes, and fetching the sheet never
        stamps it (explicit mark-printed is the only writer)."""
        for w in wish_tree["wishes"]:
            w.assigned_to_id = wish_tree["admin"].id
        wish_tree["wishes"][0].printed_at = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        by_id = {w["id"]: w for w in person["wishes"]}
        assert by_id[wish_tree["wishes"][0].id]["printed_at"] is not None
        assert by_id[wish_tree["wishes"][1].id]["printed_at"] is None

        fresh = db.query(Wish).filter(Wish.id == wish_tree["wishes"][1].id).first()
        assert fresh.printed_at is None

    def test_family_wish_card_when_assigned(self, test_client, wish_tree, db):
        """An assigned family wish leads the family block as a family card."""
        w = family_wish(db, wish_tree)
        w.assigned_to_id = wish_tree["admin"].id
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        fam = resp.json()[0]
        ref_id = wish_tree["referrer"].id
        assert fam["family_wish"] is not None
        assert fam["family_wish"]["display_id"] == f"{ref_id}-1-F"
        assert fam["family_wish"]["type"] == "family"
        assert fam["family_wish"]["description"] == "Warm clothes"

    def test_purchase_fields_on_cards(self, test_client, wish_tree, db):
        """purchased_where/purchaser_note appear on person and family card wishes."""
        fam_wish = family_wish(db, wish_tree)
        fam_wish.assigned_to_id = wish_tree["admin"].id
        wish = wish_tree["wishes"][0]
        wish.assigned_to_id = wish_tree["admin"].id
        wish.purchased_where = "Walmart"
        wish.purchaser_note = "Got the small one"
        fam_wish.purchased_where = "Target"
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        fam = resp.json()[0]
        assert fam["family_wish"]["purchased_where"] == "Target"
        assert fam["family_wish"]["purchaser_note"] is None
        person = fam["people"][0]
        by_desc = {w["description"]: w for w in person["wishes"]}
        assert by_desc["A backpack"]["purchased_where"] == "Walmart"
        assert by_desc["A backpack"]["purchaser_note"] == "Got the small one"

    def test_only_own_wishes(self, test_client, wish_tree, db):
        """Wishes assigned to another user don't appear on the admin's sheet."""
        from app.auth import get_password_hash

        other_admin = User(
            email="other_admin@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_admin)
        db.commit()
        db.refresh(other_admin)

        wish_tree["wishes"][0].assigned_to_id = wish_tree["admin"].id
        wish_tree["wishes"][1].assigned_to_id = other_admin.id
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        assert [w["id"] for w in person["wishes"]] == [wish_tree["wishes"][0].id]

    def test_excludes_soft_deleted_wishes(self, test_client, wish_tree, db):
        """Soft-deleted wishes are not printed."""
        for w in wish_tree["wishes"]:
            w.assigned_to_id = wish_tree["admin"].id
        wish_tree["wishes"][0].deleted_at = datetime.now(timezone.utc)
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        assert [w["id"] for w in person["wishes"]] == [wish_tree["wishes"][1].id]

    def test_empty_when_nothing_assigned(self, test_client, wish_tree):
        """No wishes assigned to the admin — empty sheet."""
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_selected_subset(self, test_client, wish_tree, db):
        """wish_ids restricts the sheet to the requested wish."""
        w = wish_tree["wishes"][0]
        w.assigned_to_id = wish_tree["admin"].id
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get(f"/api/admin/wishes/wish-cards?wish_ids={w.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        person = data[0]["people"][0]
        assert [w_["id"] for w_ in person["wishes"]] == [w.id]

    def test_selected_ignores_assignment(self, test_client, wish_tree, db):
        """Unassigned and other-assigned wishes print too — Manage Wishes may print any wish."""
        from app.auth import get_password_hash

        other_admin = User(
            email="other_admin2@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_admin)
        db.flush()

        wishes = wish_tree["wishes"]
        # wishes[0] unassigned, wishes[1] assigned to someone else
        wishes[0].assigned_to_id = None
        wishes[1].assigned_to_id = other_admin.id
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        ids = ",".join(str(w.id) for w in wishes)
        resp = test_client.get(f"/api/admin/wishes/wish-cards?wish_ids={ids}")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        assert sorted(w_["id"] for w_ in person["wishes"]) == sorted(w.id for w in wishes)

    def test_selected_missing_404(self, test_client, wish_tree):
        """A nonexistent ID 404s (mirrors the packing-slip family_ids)."""
        self._login_tree_admin(test_client, wish_tree)
        w = wish_tree["wishes"][0]
        resp = test_client.get(f"/api/admin/wishes/wish-cards?wish_ids={w.id},99999")
        assert resp.status_code == 404

    def test_selected_soft_deleted_404(self, test_client, wish_tree, db):
        """A soft-deleted ID 404s — it is not silently skipped."""
        w = wish_tree["wishes"][0]
        w.deleted_at = datetime.now(timezone.utc)
        db.commit()
        self._login_tree_admin(test_client, wish_tree)

        resp = test_client.get(f"/api/admin/wishes/wish-cards?wish_ids={w.id}")
        assert resp.status_code == 404

    def test_selected_non_numeric_422(self, test_client, wish_tree):
        """Non-numeric param 422s (mirrors the packing-slip family_ids)."""
        self._login_tree_admin(test_client, wish_tree)
        resp = test_client.get("/api/admin/wishes/wish-cards?wish_ids=abc")
        assert resp.status_code == 422

    def test_selected_empty_param_empty_sheet(self, test_client, wish_tree):
        """An empty/whitespace param is an explicit empty selection — 200 []."""
        self._login_tree_admin(test_client, wish_tree)
        assert test_client.get("/api/admin/wishes/wish-cards?wish_ids=").json() == []
        assert test_client.get("/api/admin/wishes/wish-cards?wish_ids=%20%20").json() == []


# Authorization tests


class TestAuthorization:
    def test_non_admin_list(self, test_client, referrer_user):
        """Non-admin gets 403 on list."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.get("/api/admin/wishes")
        assert resp.status_code == 403

    def test_non_admin_get(self, test_client, referrer_user):
        """Non-admin gets 403 on get."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.get("/api/admin/wishes/1")
        assert resp.status_code == 403

    def test_non_admin_patch(self, test_client, referrer_user):
        """Non-admin gets 403 on patch."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.patch("/api/admin/wishes/1", json={"description": "test"})
        assert resp.status_code == 403

    def test_non_admin_mark_purchased(self, test_client, referrer_user):
        """Non-admin gets 403 on mark-purchased."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.post("/api/admin/wishes/1/mark-purchased", json={"purchased_where": "test"})
        assert resp.status_code == 403

    def test_non_admin_batch_assign(self, test_client, referrer_user):
        """Non-admin gets 403 on batch-assign."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.post("/api/admin/wishes/batch-assign", json={"wish_ids": [1], "assigned_to_id": 1})
        assert resp.status_code == 403

    def test_non_admin_batch_mark_purchased(self, test_client, referrer_user):
        """Non-admin gets 403 on batch-mark-purchased."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.post("/api/admin/wishes/batch-mark-purchased", json={"wish_ids": [1], "purchased_where": "Target"})
        assert resp.status_code == 403

    def test_non_admin_wish_cards(self, test_client, referrer_user):
        """Non-admin gets 403 on wish-cards."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        resp = test_client.get("/api/admin/wishes/wish-cards")
        assert resp.status_code == 403
