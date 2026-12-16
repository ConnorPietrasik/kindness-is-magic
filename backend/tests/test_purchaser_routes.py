"""Tests for purchaser self-service wish endpoints."""

from datetime import date, datetime, timezone

import pytest
from sqlalchemy.orm import Session

from app.models import (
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
def purchaser_wish_tree(db: Session):
    """Create a referrer → family → person → wishes tree + purchaser user."""
    from app.auth import get_password_hash

    ref = Referrer(
        name="Purchaser Referrer",
        family_limit=10,
        phone_number="555-000-0001",
        family_invite_code="KFI-PUR001",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)

    fam = make_family(
        db,
        referrer_id=ref.id,
        family_name="Purchaser Family",
        family_wish="Warm clothes",
        contact_name="Purchaser Contact",
        phone_number="555-000-0002",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    person = Person(
        family_id=fam.id,
        given_name="PurchaserChild",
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

    purchaser = User(
        email="purchaser@test.com",
        hashed_password=get_password_hash("PurchPass123!"),
        role=UserRole.purchaser,
        display_name=None,
    )
    db.add(purchaser)
    db.commit()
    db.refresh(purchaser)

    # Assign both wishes to the purchaser
    w1.assigned_to_id = purchaser.id
    w2.assigned_to_id = purchaser.id
    db.commit()

    return {
        "referrer": ref,
        "family": fam,
        "person": person,
        "wishes": [w1, w2],
        "purchaser": purchaser,
    }


@pytest.fixture()
def second_purchaser(db: Session):
    """A second purchaser for cross-user 403 tests."""
    from app.auth import get_password_hash

    purchaser2 = User(
        email="purchaser2@test.com",
        hashed_password=get_password_hash("Purch2Pass123!"),
        role=UserRole.purchaser,
        display_name=None,
    )
    db.add(purchaser2)
    db.commit()
    db.refresh(purchaser2)
    return purchaser2


@pytest.fixture()
def purchaser_sort_tree(db: Session):
    """Two families under one referrer, every wish assigned to one purchaser.

    ``fam1`` has the lower family id, but person wishes are inserted
    interleaved across families so plain wish-id order differs from the
    grouped default.
    """
    from app.auth import get_password_hash

    ref = Referrer(
        name="Purchaser Sort Referrer",
        family_limit=10,
        phone_number="555-4000-0001",
        family_invite_code="KFI-PSORT1",
        approval_status=ReferrerApprovalStatus.approved,
    )
    purchaser = User(
        email="purchaser_sort@test.com",
        hashed_password=get_password_hash("PurchSort123!"),
        role=UserRole.purchaser,
        display_name=None,
    )
    db.add_all([ref, purchaser])
    db.flush()

    def new_family(name, phone):
        fam = make_family(
            db,
            family_wish=f"{name} family wish",
            referrer_id=ref.id,
            family_name=name,
            contact_name=f"{name} Contact",
            phone_number=phone,
            verification_status=FamilyVerificationStatus.verified,
        )
        db.flush()
        return fam

    fam1 = new_family("PSort First Family", "555-4000-0002")
    fam2 = new_family("PSort Second Family", "555-4000-0003")

    def new_person(family, name):
        p = Person(family_id=family.id, given_name=name, age=10, role=PersonRole.son)
        db.add(p)
        db.flush()
        return p

    p1a, p1b = new_person(fam1, "PSort First A"), new_person(fam1, "PSort First B")
    p2a, p2b = new_person(fam2, "PSort Second A"), new_person(fam2, "PSort Second B")

    def new_wish(person, wtype, label):
        w = Wish(person_id=person.id, type=wtype, description=f"PSort {label}")
        db.add(w)
        db.flush()
        return w

    # Interleaved inserts so wish ids alternate across families
    person_wishes = {
        "p1a_practical": new_wish(p1a, WishType.practical, "First A practical"),
        "p2a_practical": new_wish(p2a, WishType.practical, "Second A practical"),
        "p1a_fun": new_wish(p1a, WishType.fun, "First A fun"),
        "p2a_fun": new_wish(p2a, WishType.fun, "Second A fun"),
        "p1b_practical": new_wish(p1b, WishType.practical, "First B practical"),
        "p2b_practical": new_wish(p2b, WishType.practical, "Second B practical"),
        "p1b_fun": new_wish(p1b, WishType.fun, "First B fun"),
        "p2b_fun": new_wish(p2b, WishType.fun, "Second B fun"),
    }

    family_wishes = {}
    for label, family in (("fam1", fam1), ("fam2", fam2)):
        w = db.query(Wish).filter(Wish.family_id == family.id, Wish.type == WishType.family).first()
        assert w is not None
        family_wishes[label] = w

    # Assign every wish to the purchaser
    for w in [*person_wishes.values(), *family_wishes.values()]:
        w.assigned_to_id = purchaser.id
    db.commit()

    return {
        "referrer": ref,
        "purchaser": purchaser,
        "fam1": fam1,
        "fam2": fam2,
        "family_wishes": family_wishes,
        "wishes": person_wishes,
    }


def assign_family_wish(db: Session, tree) -> Wish:
    """Assign the tree family's family wish row to the tree purchaser."""
    w = db.query(Wish).filter(Wish.family_id == tree["family"].id, Wish.type == WishType.family).first()
    assert w is not None
    w.assigned_to_id = tree["purchaser"].id
    db.commit()
    return w


@pytest.fixture()
def logged_in_purchaser(test_client, purchaser_wish_tree):
    """Login as the purchaser and return the test_client."""
    resp = test_client.post(
        "/api/auth/login",
        json={"email": purchaser_wish_tree["purchaser"].email, "password": "PurchPass123!"},
    )
    assert resp.status_code == 200
    return test_client


# ---------------------------------------------------------------------------
# List endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserListWishes:
    def test_list_assigned_wishes(self, logged_in_purchaser, purchaser_wish_tree):
        """Purchaser sees only their assigned wishes."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        assert len(data["wishes"]) == 2
        for w in data["wishes"]:
            assert w["assigned_to_id"] == purchaser_wish_tree["purchaser"].id
            # No PII fields (family or referrer identity)
            assert "family_name" not in w
            assert "contact_name" not in w
            assert "phone_number" not in w
            assert "address" not in w
            assert "referrer_name" not in w
            assert "referrer_phone_number" not in w
            assert "referrer_notes" not in w
            # Non-PII context fields (person + owner family + referrer window)
            assert w["person_role"] == "son"
            assert w["person_age"] == 10
            assert w["person_note"] is None
            assert w["family_bio"] is None
            assert w["family_cash_only"] is False
            assert w["referrer_pickup_window"] is None
            assert w["created_at"] is not None
            assert w["printed_at"] is None
            # Has family_id for wishlist linking
            assert "family_id" in w
            assert w["family_id"] == purchaser_wish_tree["family"].id
            # Display ID — unscoped flat format {referrer_id}-{position}; the
            # fixture family is the only active one, so position is 1
            ref_id = purchaser_wish_tree["referrer"].id
            assert w["family_display_id"] == f"{ref_id}-1"
            # Family is created at the default approval status — reported for link gating
            assert w["wish_approval_status"] == "entering_wishes"

    def test_list_includes_color(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Purchaser wish summaries include the color field."""
        practical = purchaser_wish_tree["wishes"][0]
        practical.color = "Blue"
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        colors = {w["id"]: w["color"] for w in resp.json()["wishes"]}
        assert colors[practical.id] == "Blue"
        assert colors[purchaser_wish_tree["wishes"][1].id] is None

    def test_list_display_id_zero_for_unenumerated_family(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A wish under a pending (unenumerated) family shows display_id '0'."""
        fam2 = make_family(
            db,
            referrer_id=purchaser_wish_tree["referrer"].id,
            family_name="Pending Family",
            family_wish="Something",
            contact_name="Pending Contact",
            phone_number="555-000-0003",
            verification_status=FamilyVerificationStatus.pending,
        )
        db.add(fam2)
        db.flush()

        person2 = Person(family_id=fam2.id, given_name="PendingChild", age=10, role=PersonRole.son)
        db.add(person2)
        db.flush()

        w = Wish(person_id=person2.id, type=WishType.practical, description="A ball")
        db.add(w)
        db.flush()
        w.assigned_to_id = purchaser_wish_tree["purchaser"].id
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3

        by_family = {item["family_id"]: item for item in data["wishes"]}
        ref_id = purchaser_wish_tree["referrer"].id
        assert by_family[purchaser_wish_tree["family"].id]["family_display_id"] == f"{ref_id}-1"
        assert by_family[fam2.id]["family_display_id"] == "0"

    def test_list_wish_approval_status_reflects_full_approval(self, logged_in_purchaser, purchaser_wish_tree, db):
        """wish_approval_status in list items tracks the family's current approval status."""
        purchaser_wish_tree["family"].wish_lock_level = WishLockLevel.admin
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data["wishes"]) == 2
        for w in data["wishes"]:
            assert w["wish_approval_status"] == "fully_approved"

    def test_list_includes_family_wish(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An assigned family wish appears with null person fields and family context."""
        assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3

        fam_item = [w for w in data["wishes"] if w["type"] == "family"][0]
        assert fam_item["person_id"] is None
        assert fam_item["person_given_name"] is None
        assert fam_item["person_role"] is None
        assert fam_item["person_age"] is None
        assert fam_item["person_note"] is None
        assert fam_item["family_id"] == purchaser_wish_tree["family"].id
        ref_id = purchaser_wish_tree["referrer"].id
        assert fam_item["family_display_id"] == f"{ref_id}-1"
        assert fam_item["wish_approval_status"] == "entering_wishes"

    def test_list_excludes_unassigned_wishes(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Unassigned wishes are not shown to the purchaser."""
        # Unassign one wish
        purchaser_wish_tree["wishes"][1].assigned_to_id = None
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1

    def test_list_excludes_other_purchaser_wishes(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Wishes assigned to another purchaser are not shown."""
        # Reassign one wish to the second purchaser
        purchaser_wish_tree["wishes"][1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][0].id

    def test_filter_purchased_true(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased=true returns only purchased wishes."""
        now = date.today()
        purchaser_wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["purchased_at"] is not None

    def test_filter_purchased_false(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased=false returns only unpurchased wishes."""
        now = date.today()
        purchaser_wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased=false")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["purchased_at"] is None

    def test_filter_purchased_all(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased=all returns all wishes regardless of purchase status."""
        now = date.today()
        purchaser_wish_tree["wishes"][0].purchased_at = now
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased=all")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2

    def test_filter_printed_true(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed=true returns only wishes whose card was marked printed."""
        purchaser_wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?printed=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["printed_at"] is not None

    def test_filter_printed_false(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed=false returns only wishes whose card was never marked printed."""
        purchaser_wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?printed=false")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["printed_at"] is None

    def test_filter_printed_all(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed=all returns all wishes regardless of print status."""
        purchaser_wish_tree["wishes"][0].printed_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?printed=all")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2

    def test_empty_list(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Returns empty list when purchaser has no assigned wishes."""
        for w in purchaser_wish_tree["wishes"]:
            w.assigned_to_id = None
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 0
        assert data["wishes"] == []

    def test_filter_search_description(self, logged_in_purchaser, purchaser_wish_tree):
        """search matches wish description (case-insensitive)."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=backpack")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][0].id

    def test_filter_search_person_given_name_case_insensitive(self, logged_in_purchaser, purchaser_wish_tree):
        """search matches the person's given name, case-insensitively."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=PURCHAS")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        assert {w["id"] for w in data["wishes"]} == {w.id for w in purchaser_wish_tree["wishes"]}

    def test_filter_search_does_not_match_family_name(self, logged_in_purchaser, purchaser_wish_tree):
        """Family names are never matched (purchaser responses exclude family PII)."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=Purchaser%20Family")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_search_ignores_family_wish_rows(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Person-name search does not pull in family wish rows (null person)."""
        fam_wish = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=PurchaserChild")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        assert fam_wish.id not in {w["id"] for w in data["wishes"]}

    def test_filter_search_coexists_with_purchased(self, logged_in_purchaser, purchaser_wish_tree, db):
        """search combines with the purchased filter."""
        purchaser_wish_tree["wishes"][0].purchased_at = date.today()
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=backpack&purchased=true")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][0].id

        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=backpack&purchased=false")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

    def test_filter_wish_type(self, logged_in_purchaser, purchaser_wish_tree):
        """wish_type filters to the matching type."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?wish_type=fun")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][1].id

    def test_filter_wish_type_family(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An assigned family wish is returned by wish_type=family."""
        fam_wish = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wishes?wish_type=family")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == fam_wish.id

    def test_filter_wish_type_invalid_422(self, logged_in_purchaser):
        """An invalid wish_type value is rejected with 422, not a 500 from the DB."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?wish_type=banana")
        assert resp.status_code == 422

    def test_filter_search_wildcards_match_literally(self, logged_in_purchaser, purchaser_wish_tree, db):
        """LIKE wildcards typed by the user match literally, not as pattern syntax."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].description = "Save 50% today"
        wishes[1].description = "Save 50 dollars"
        db.commit()

        # "50%" must not degenerate into a "contains 50" pattern
        resp = logged_in_purchaser.get("/api/purchaser/wishes?search=50%25")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[0].id

    def test_default_order_groups_by_family(self, test_client, purchaser_sort_tree):
        """Assigned wishes from two families come back grouped by family."""
        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200

        resp = test_client.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 10

        fw = purchaser_sort_tree["family_wishes"]
        w = purchaser_sort_tree["wishes"]
        expected = [
            fw["fam1"].id,
            w["p1a_practical"].id,
            w["p1a_fun"].id,
            w["p1b_practical"].id,
            w["p1b_fun"].id,
            fw["fam2"].id,
            w["p2a_practical"].id,
            w["p2a_fun"].id,
            w["p2b_practical"].id,
            w["p2b_fun"].id,
        ]
        assert [item["id"] for item in data["wishes"]] == expected


# ---------------------------------------------------------------------------
# Sorting tests
# ---------------------------------------------------------------------------


class TestPurchaserSort:
    """sort= mirrors the admin endpoint: single column, id tie-break, NULLs last."""

    def test_sort_description_asc(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=description")
        assert resp.status_code == 200
        assert [w["description"] for w in resp.json()["wishes"]] == ["A backpack", "A doll"]

    def test_sort_description_desc(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=-description")
        assert resp.status_code == 200
        assert [w["description"] for w in resp.json()["wishes"]] == ["A doll", "A backpack"]

    def test_sort_color_nulls_last_both_directions(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Wishes with a NULL color sort last in both directions."""
        purchaser_wish_tree["wishes"][0].color = "Blue"
        db.commit()
        for sort_param in ("color", "-color"):
            resp = logged_in_purchaser.get(f"/api/purchaser/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert items[0]["color"] == "Blue"
            assert items[1]["color"] is None

    def test_sort_purchased_at_desc_nulls_last(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased_at desc: the purchased wish leads, unpurchased (NULL) last."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].purchased_at = date(2026, 3, 10)
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=-purchased_at")
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert items[0]["id"] == wishes[0].id
        assert all(w["purchased_at"] is None for w in items[1:])

    def test_sort_printed_at_nulls_last(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed_at: the printed wish leads, unmarked (NULL) last in both directions."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].printed_at = datetime(2026, 3, 10, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()
        for sort_param in ("printed_at", "-printed_at"):
            resp = logged_in_purchaser.get(f"/api/purchaser/wishes?sort={sort_param}")
            assert resp.status_code == 200
            items = resp.json()["wishes"]
            assert items[0]["id"] == wishes[0].id
            assert all(w["printed_at"] is None for w in items[1:])

    def test_sort_person_age_nulls_last(self, logged_in_purchaser, purchaser_wish_tree, db):
        """person_age: the younger person's wish sorts first; the family wish
        (NULL age) sorts last in both directions."""
        wishes = purchaser_wish_tree["wishes"]
        purchaser_id = purchaser_wish_tree["purchaser"].id
        assign_family_wish(db, purchaser_wish_tree)
        person2 = Person(family_id=purchaser_wish_tree["family"].id, given_name="LittleSibling", age=7, role=PersonRole.daughter)
        db.add(person2)
        db.flush()
        w3 = Wish(person_id=person2.id, type=WishType.fun, description="A kite", assigned_to_id=purchaser_id)
        db.add(w3)
        db.commit()
        fam_wish = db.query(Wish).filter(Wish.family_id == purchaser_wish_tree["family"].id, Wish.type == WishType.family).first()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=person_age")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w3.id, wishes[0].id, wishes[1].id, fam_wish.id]
        # Descending: the NULL-age family wish still sorts last
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=-person_age")
        assert [w["id"] for w in resp.json()["wishes"]] == [wishes[0].id, wishes[1].id, w3.id, fam_wish.id]

    def test_sort_created_at(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].created_at = datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
        wishes[1].created_at = datetime(2026, 2, 1, 0, 0, 0, tzinfo=timezone.utc)
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=created_at")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [wishes[0].id, wishes[1].id]
        resp = logged_in_purchaser.get("/api/purchaser/wishes?sort=-created_at")
        assert [w["id"] for w in resp.json()["wishes"]] == [wishes[1].id, wishes[0].id]

    def test_sort_family_bio_nulls_last(self, test_client, purchaser_sort_tree, db):
        """family_bio resolves across both owner paths (person + family
        wishes); families without a bio sort last in both directions."""
        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200
        tree = purchaser_sort_tree
        tree["fam2"].bio = "Board-game lovers"
        tree["fam1"].bio = "Chess masters"
        # A third family (same referrer) with no bio — its wishes are the NULL rows
        fam3 = make_family(
            db,
            family_wish="PSort Third Family family wish",
            referrer_id=tree["referrer"].id,
            family_name="PSort Third Family",
            contact_name="PSort Third Contact",
            phone_number="555-4000-0004",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.flush()
        p3 = Person(family_id=fam3.id, given_name="PSort Third A", age=10, role=PersonRole.son)
        db.add(p3)
        db.flush()
        w3 = Wish(person_id=p3.id, type=WishType.practical, description="PSort Third A practical", assigned_to_id=tree["purchaser"].id)
        db.add(w3)
        fam3_wish = db.query(Wish).filter(Wish.family_id == fam3.id, Wish.type == WishType.family).first()
        fam3_wish.assigned_to_id = tree["purchaser"].id
        db.commit()

        early = [
            "PSort Second Family family wish",
            "PSort Second A practical",
            "PSort Second A fun",
            "PSort Second B practical",
            "PSort Second B fun",
        ]
        late = [
            "PSort First Family family wish",
            "PSort First A practical",
            "PSort First A fun",
            "PSort First B practical",
            "PSort First B fun",
        ]
        nulls = ["PSort Third Family family wish", "PSort Third A practical"]
        resp = test_client.get("/api/purchaser/wishes?sort=family_bio")
        assert resp.status_code == 200
        assert [w["description"] for w in resp.json()["wishes"]] == early + late + nulls
        # Descending: bio order reverses, the NULL-bio family still sorts last
        resp = test_client.get("/api/purchaser/wishes?sort=-family_bio")
        assert [w["description"] for w in resp.json()["wishes"]] == late + early + nulls

    def test_sort_referrer_pickup_window(self, test_client, purchaser_sort_tree, db):
        """referrer_pickup_window sorts by the owner family's (active) referrer's
        window, across both owner paths."""
        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200
        tree = purchaser_sort_tree
        ref2 = Referrer(
            name="Second Pickup Referrer",
            family_limit=10,
            phone_number="555-4000-0009",
            family_invite_code="KFI-PSORT2",
            approval_status=ReferrerApprovalStatus.approved,
        )
        db.add(ref2)
        db.flush()
        tree["fam2"].referrer_id = ref2.id
        tree["referrer"].pickup_window = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        ref2.pickup_window = datetime(2026, 7, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        earlier = [
            "PSort First Family family wish",
            "PSort First A practical",
            "PSort First A fun",
            "PSort First B practical",
            "PSort First B fun",
        ]
        later = [
            "PSort Second Family family wish",
            "PSort Second A practical",
            "PSort Second A fun",
            "PSort Second B practical",
            "PSort Second B fun",
        ]
        resp = test_client.get("/api/purchaser/wishes?sort=referrer_pickup_window")
        assert resp.status_code == 200
        assert [w["description"] for w in resp.json()["wishes"]] == earlier + later
        resp = test_client.get("/api/purchaser/wishes?sort=-referrer_pickup_window")
        assert [w["description"] for w in resp.json()["wishes"]] == later + earlier

    def test_unknown_or_empty_sort_falls_back_to_grouped_default(self, test_client, purchaser_sort_tree):
        """Unknown or empty sort values keep the grouped-by-family default order."""
        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200
        default_ids = [w["id"] for w in test_client.get("/api/purchaser/wishes").json()["wishes"]]
        for sort_param in ("bogus", ""):
            resp = test_client.get(f"/api/purchaser/wishes?sort={sort_param}")
            assert resp.status_code == 200
            assert [w["id"] for w in resp.json()["wishes"]] == default_ids


# ---------------------------------------------------------------------------
# Per-column text search tests
# ---------------------------------------------------------------------------


class TestPurchaserPerColumnSearch:
    """Per-column text params: substring, case-insensitive, wildcards escaped."""

    def test_description(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=backpack")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][0].id

    def test_size(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?size=Medium")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == purchaser_wish_tree["wishes"][0].id
        # Free text matches as a substring
        resp = logged_in_purchaser.get("/api/purchaser/wishes?size=edium")
        assert resp.json()["total"] == 1

    def test_color(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].color = "Blue"
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?color=Blue")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[0].id
        resp = logged_in_purchaser.get("/api/purchaser/wishes?color=Red")
        assert resp.json()["total"] == 0

    def test_person_given_name(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_given_name=PurchaserChild")
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_given_name=NoSuchKid")
        assert resp.json()["total"] == 0

    def test_person_role_and_age_whole_value(self, logged_in_purchaser, purchaser_wish_tree):
        """Role/age are closed vocabularies: whole case-insensitive values match, prefixes don't."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_role=son")
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_role=SON")
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_role=so")
        assert resp.json()["total"] == 0
        # Age: "1" hits nothing (no substring), "10" hits both
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_age=1")
        assert resp.json()["total"] == 0
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_age=10")
        assert resp.json()["total"] == 2

    def test_person_note(self, logged_in_purchaser, purchaser_wish_tree, db):
        purchaser_wish_tree["person"].note = "Allergic to peanuts"
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_note=peanuts")
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?person_note=chocolate")
        assert resp.json()["total"] == 0

    def test_family_bio(self, logged_in_purchaser, purchaser_wish_tree, db):
        """family_bio matches the owner family's bio (person wishes resolve it via the person)."""
        purchaser_wish_tree["family"].bio = "A family that loves board games"
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?family_bio=board+games")
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?family_bio=chess")
        assert resp.json()["total"] == 0

    def test_purchased_where(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].purchased_where = "Target"
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased_where=Target")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[1].id

    def test_purchaser_note(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].purchaser_note = "Got it on sale"
        db.commit()
        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchaser_note=on+sale")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[0].id

    def test_wildcards_match_literally(self, logged_in_purchaser, purchaser_wish_tree, db):
        """LIKE wildcards typed by the user match literally, not as pattern syntax."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].description = "Save 50% today"
        wishes[1].description = "Save 50 dollars"
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=50%25")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 1
        assert data["wishes"][0]["id"] == wishes[0].id

    def test_params_anded_together(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Several per-column params at once are ANDed."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].color = "Blue"
        wishes[1].purchased_where = "Target"
        db.commit()

        # No single wish has both
        resp = logged_in_purchaser.get("/api/purchaser/wishes?color=Blue&purchased_where=Target")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0

        # Both descriptions start with "A " — the color param narrows to one
        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=A&color=Blue")
        assert resp.json()["total"] == 1
        assert resp.json()["wishes"][0]["id"] == wishes[0].id

    def test_anded_with_purchased_and_wish_type(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Column params AND with the existing purchased and wish_type filters."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].purchased_at = date(2026, 3, 10)
        db.commit()

        # The backpack wish is practical and purchased
        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=backpack&purchased=true&wish_type=practical")
        assert resp.status_code == 200
        assert resp.json()["total"] == 1
        assert resp.json()["wishes"][0]["id"] == wishes[0].id

        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=backpack&purchased=false")
        assert resp.json()["total"] == 0
        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=backpack&wish_type=fun")
        assert resp.json()["total"] == 0

    def test_scoping_still_holds_with_filters(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Column filters and date ranges never match another purchaser's wishes."""
        other = purchaser_wish_tree["wishes"][1]
        other.description = "Secret gizmo"
        other.purchased_at = date(2026, 3, 10)
        other.assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?description=gizmo")
        assert resp.status_code == 200
        assert resp.json()["total"] == 0
        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased_at_from=2026-03-10&purchased_at_to=2026-03-10")
        assert resp.json()["total"] == 0


# ---------------------------------------------------------------------------
# Date-range search tests
# ---------------------------------------------------------------------------


class TestPurchaserDateRangeSearch:
    def test_purchased_at_to_boundary(self, logged_in_purchaser, purchaser_wish_tree, db):
        """to is inclusive: the to-day is selected, the next day excluded.

        purchased_at is a pure date — the comparison is by calendar day.
        """
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 10)
        w2.purchased_at = date(2026, 3, 11)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased_at_to=2026-03-10")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]

    def test_purchased_at_from_boundary(self, logged_in_purchaser, purchaser_wish_tree, db):
        """from is inclusive: the from-day is selected, the prior day excluded."""
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.purchased_at = date(2026, 3, 10)
        w2.purchased_at = date(2026, 3, 11)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased_at_from=2026-03-11")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w2.id]

    def test_received_at_range(self, logged_in_purchaser, purchaser_wish_tree, db):
        """received_at from/to day boundaries (same-day selects that day only)."""
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.received_at = date(2026, 4, 5)
        w2.received_at = date(2026, 4, 6)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?received_at_from=2026-04-05&received_at_to=2026-04-05")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]

    def test_printed_at_range(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed_at from/to day boundaries (same-day selects that day only)."""
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.printed_at = datetime(2026, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        w2.printed_at = datetime(2026, 6, 2, 23, 59, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?printed_at_from=2026-06-01&printed_at_to=2026-06-01")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w1.id]
        resp = logged_in_purchaser.get("/api/purchaser/wishes?printed_at_from=2026-06-02")
        assert [w["id"] for w in resp.json()["wishes"]] == [w2.id]

    def test_created_at_range(self, logged_in_purchaser, purchaser_wish_tree, db):
        """created_at from/to day boundaries (same-day selects that day only)."""
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.created_at = datetime(2026, 5, 1, 12, 0, 0, tzinfo=timezone.utc)
        w2.created_at = datetime(2026, 5, 2, 12, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?created_at_from=2026-05-02&created_at_to=2026-05-02")
        assert resp.status_code == 200
        assert [w["id"] for w in resp.json()["wishes"]] == [w2.id]

    def test_referrer_pickup_window_range(self, logged_in_purchaser, purchaser_wish_tree, db):
        """The owner family's referrer pickup window filters by day boundaries."""
        purchaser_wish_tree["referrer"].pickup_window = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes?referrer_pickup_window_from=2026-06-01&referrer_pickup_window_to=2026-06-01")
        assert resp.status_code == 200
        assert resp.json()["total"] == 2
        resp = logged_in_purchaser.get("/api/purchaser/wishes?referrer_pickup_window_from=2026-06-02")
        assert resp.json()["total"] == 0

    def test_referrer_pickup_window_null_for_soft_deleted_referrer(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A soft-deleted referrer joins as NULL — its pickup window is None and unmatchable."""
        ref = purchaser_wish_tree["referrer"]
        ref.pickup_window = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        ref.deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        for w in resp.json()["wishes"]:
            assert w["referrer_pickup_window"] is None
        resp = logged_in_purchaser.get("/api/purchaser/wishes?referrer_pickup_window_from=2026-06-01")
        assert resp.json()["total"] == 0

    def test_malformed_date_422(self, logged_in_purchaser):
        resp = logged_in_purchaser.get("/api/purchaser/wishes?purchased_at_from=not-a-date")
        assert resp.status_code == 422
        resp = logged_in_purchaser.get("/api/purchaser/wishes?received_at_to=2026-13-45")
        assert resp.status_code == 422


# ---------------------------------------------------------------------------
# Get endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserGetWish:
    def test_get_assigned_wish(self, logged_in_purchaser, purchaser_wish_tree):
        """Purchaser can get detail of an assigned wish."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.get(f"/api/purchaser/wishes/{wish.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == wish.id
        assert data["person_given_name"] == "PurchaserChild"

    def test_get_family_wish(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Family wish detail has null person fields."""
        w = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get(f"/api/purchaser/wishes/{w.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert data["type"] == "family"
        assert data["person_id"] is None
        assert data["person_given_name"] is None
        assert data["person_family_name"] is None

    def test_get_unassigned_wish_returns_403(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Purchaser cannot get detail of a wish not assigned to them."""
        purchaser_wish_tree["wishes"][1].assigned_to_id = None
        db.commit()

        resp = logged_in_purchaser.get(f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][1].id}")
        assert resp.status_code == 403

    def test_get_other_purchaser_wish_returns_403(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Purchaser cannot get detail of a wish assigned to another purchaser."""
        purchaser_wish_tree["wishes"][1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.get(f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][1].id}")
        assert resp.status_code == 403

    def test_get_nonexistent_wish_returns_404(self, logged_in_purchaser):
        """Non-existent wish returns 404."""
        resp = logged_in_purchaser.get("/api/purchaser/wishes/99999")
        assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Mark-purchased endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserMarkPurchased:
    def test_mark_purchased_sets_fields(self, logged_in_purchaser, purchaser_wish_tree):
        """Mark purchased sets purchased_at, purchased_where, purchaser_note, received_at."""
        wish = purchaser_wish_tree["wishes"][0]
        received_dt = "2026-02-15"
        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={
                "purchased_where": "Target",
                "purchaser_note": "Got on sale",
                "received_at": received_dt,
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is not None
        assert data["purchased_where"] == "Target"
        assert data["purchaser_note"] == "Got on sale"
        assert data["received_at"] is not None

    def test_mark_purchased_purchased_at_explicit(self, logged_in_purchaser, purchaser_wish_tree):
        """An explicit purchased_at is used as-is."""
        wish = purchaser_wish_tree["wishes"][0]
        dt = "2026-02-14"
        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target", "purchased_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] == dt

    def test_mark_purchased_purchased_at_clear(self, logged_in_purchaser, purchaser_wish_tree, db):
        """'' clears purchased_at (null/omitted default to today)."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        db.commit()
        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_at": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchased_at"] is None

    def test_mark_purchased_purchased_at_invalid_422(self, logged_in_purchaser, purchaser_wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_mark_purchased_family_wish(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Purchaser can mark an assigned family wish purchased (no reassign)."""
        w = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{w.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is not None
        assert data["purchased_where"] == "Target"
        assert data["assigned_to_id"] == purchaser_wish_tree["purchaser"].id
        assert data["person_id"] is None

    def test_mark_purchased_does_not_change_assigned_to_id(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Mark purchased does NOT change assigned_to_id (unlike admin endpoint)."""
        wish = purchaser_wish_tree["wishes"][0]
        original_assigned_to = wish.assigned_to_id

        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Walmart"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["assigned_to_id"] == original_assigned_to

    def test_mark_purchased_unassigned_wish(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Mark purchased on a wish assigned to another purchaser returns 403."""
        purchaser_wish_tree["wishes"][1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][1].id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 403

    def test_mark_purchased_note_clear(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Empty string clears purchaser_note."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchaser_note = "Existing note"
        db.commit()

        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target", "purchaser_note": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] is None

    def test_mark_purchased_note_omit_preserves(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Omitting purchaser_note keeps existing note."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchaser_note = "Existing note"
        db.commit()

        resp = logged_in_purchaser.post(
            f"/api/purchaser/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Existing note"


# ---------------------------------------------------------------------------
# Unmark-purchased endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserUnmarkPurchased:
    def test_unmark_clears_purchase_fields(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Unmark clears purchased_at, purchased_where and received_at."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchased_at = date.today()
        wish.purchased_where = "Target"
        wish.received_at = date(2026, 2, 15)
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is None
        assert data["purchased_where"] is None
        assert data["received_at"] is None

    def test_unmark_preserves_note_and_assignment(self, logged_in_purchaser, purchaser_wish_tree, db):
        """The note survives the undo and assigned_to_id is unchanged."""
        wish = purchaser_wish_tree["wishes"][0]
        original_assigned_to = wish.assigned_to_id
        wish.purchased_at = date.today()
        wish.purchaser_note = "Bought the wrong item"
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchaser_note"] == "Bought the wrong item"
        assert data["assigned_to_id"] == original_assigned_to

    def test_unmark_family_wish(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An assigned family wish can be unmarked (no person fields)."""
        w = assign_family_wish(db, purchaser_wish_tree)
        w.purchased_at = date.today()
        w.purchased_where = "Target"
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{w.id}/unmark-purchased")
        assert resp.status_code == 200
        data = resp.json()
        assert data["purchased_at"] is None
        assert data["purchased_where"] is None
        assert data["person_id"] is None

    def test_unmark_not_purchased_400(self, logged_in_purchaser, purchaser_wish_tree):
        """Unmarking a wish that is not marked purchased is a 400."""
        wish = purchaser_wish_tree["wishes"][0]

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 400

    def test_unmark_unassigned_wish(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Unmarking a wish assigned to another purchaser returns 403."""
        wish = purchaser_wish_tree["wishes"][1]
        wish.assigned_to_id = second_purchaser.id
        wish.purchased_at = date.today()
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/unmark-purchased")
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# Batch mark-purchased endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserBatchMarkPurchased:
    def test_batch_mark_success(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Batch mark sets purchase fields on all selected wishes."""
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={
                "wish_ids": [w.id for w in wishes],
                "purchased_where": "Target",
                "received_at": "2026-02-15",
            },
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_where == "Target"
            assert fresh[w.id].received_at is not None

    def test_batch_mark_purchased_at_explicit(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An explicit purchased_at is applied to every wish in the batch."""
        wishes = purchaser_wish_tree["wishes"]
        dt = "2026-02-14"
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": dt},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_at.isoformat() == dt

    def test_batch_mark_purchased_at_clear(self, logged_in_purchaser, purchaser_wish_tree, db):
        """'' clears purchased_at on every wish in the batch."""
        wishes = purchaser_wish_tree["wishes"]
        for w in wishes:
            w.purchased_at = date.today()
        db.commit()
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": ""},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is None

    def test_batch_mark_purchased_at_invalid_422(self, logged_in_purchaser, purchaser_wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_batch_mark_duplicate_ids_counted_once(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Duplicate wish IDs are deduplicated — marked_count counts unique wishes."""
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id], "purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2}

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.purchased_where == "Target"

    def test_batch_mark_does_not_change_assigned_to_id(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Purchaser batch mark does not change assigned_to_id."""
        wishes = purchaser_wish_tree["wishes"]
        original = {w.id: w.assigned_to_id for w in wishes}

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Walmart"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].assigned_to_id == original[w.id] == purchaser_wish_tree["purchaser"].id

    def test_batch_mark_family_wish(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An assigned family wish can be batch marked (no person required)."""
        fam_wish = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [fam_wish.id], "purchased_where": "Target"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 1}

        fresh = db.query(Wish).filter(Wish.id == fam_wish.id).first()
        assert fresh.purchased_at is not None
        assert fresh.purchased_where == "Target"
        assert fresh.assigned_to_id == purchaser_wish_tree["purchaser"].id

    def test_batch_mark_null_purchased_where_clears(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased_where=null clears any existing value."""
        wishes = purchaser_wish_tree["wishes"]
        for w in wishes:
            w.purchased_where = "Old store"
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": None},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_at is not None
            assert fresh[w.id].purchased_where is None

    def test_batch_mark_empty_purchased_where_clears(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased_where='' clears any existing value (previously stored '' as-is)."""
        wishes = purchaser_wish_tree["wishes"]
        for w in wishes:
            w.purchased_where = "Old store"
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": ""},
        )
        assert resp.status_code == 200
        assert resp.json() == {"marked_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].purchased_where is None

    def test_batch_mark_received_at_clear(self, logged_in_purchaser, purchaser_wish_tree, db):
        """received_at='' clears any existing value (partial-update sentinel)."""
        wishes = purchaser_wish_tree["wishes"]
        existing = date(2026, 1, 10)
        for w in wishes:
            w.received_at = existing
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "received_at": ""},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at is None

    def test_batch_mark_received_at_omit_preserves(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Omitting received_at keeps the existing value."""
        wishes = purchaser_wish_tree["wishes"]
        existing = date(2026, 1, 10)
        for w in wishes:
            w.received_at = existing
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == existing

    def test_batch_mark_does_not_touch_purchaser_note(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Batch mark leaves per-item purchaser notes untouched."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].purchaser_note = "Note one"
        wishes[1].purchaser_note = "Note two"
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        assert fresh[wishes[0].id].purchaser_note == "Note one"
        assert fresh[wishes[1].id].purchaser_note == "Note two"

    def test_batch_mark_empty_wish_ids_422(self, logged_in_purchaser):
        """Empty wish_ids list is rejected."""
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [], "purchased_where": "Target"},
        )
        assert resp.status_code == 422

    def test_batch_mark_nonexistent_wish_404_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Missing wish ID → 404 and nothing is mutated."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [wish.id, 99999], "purchased_where": "Target"},
        )
        assert resp.status_code == 404

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.purchased_at is None
        assert fresh.purchased_where is None

    def test_batch_mark_soft_deleted_wish_404_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Soft-deleted wish ID → 404 and nothing is mutated."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 404

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.purchased_at is None

    def test_batch_mark_other_purchasers_wish_403_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """A wish assigned to another purchaser → 403 and nothing is mutated."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-purchased",
            json={"wish_ids": [w.id for w in wishes], "purchased_where": "Target"},
        )
        assert resp.status_code == 403

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.purchased_at is None


# ---------------------------------------------------------------------------
# Batch-mark-received endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserBatchMarkReceived:
    def test_batch_mark_defaults_to_today(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Omitting received_at stamps today's Pacific day on every wish."""
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post("/api/purchaser/wishes/batch-mark-received", json={"wish_ids": [w.id for w in wishes]})
        assert resp.status_code == 200
        assert resp.json() == {"received_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == pacific_today()

    def test_batch_mark_explicit_date(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An explicit received_at is applied to every wish in the batch."""
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == date(2026, 2, 15)

    def test_batch_mark_clear(self, logged_in_purchaser, purchaser_wish_tree, db):
        """received_at='' clears any existing value on every wish."""
        wishes = purchaser_wish_tree["wishes"]
        for w in wishes:
            w.received_at = date(2026, 1, 10)
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": ""},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at is None

    def test_batch_mark_leaves_purchase_fields_alone(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Marking received never touches the purchase fields or the assignment.

        A gift can be received without a recorded purchase, so the write is
        received_at-only — in particular purchased_where survives.
        """
        wishes = purchaser_wish_tree["wishes"]
        assignee = purchaser_wish_tree["purchaser"].id
        for w in wishes:
            w.purchased_at = date(2026, 2, 1)
            w.purchased_where = "Target"
            w.purchaser_note = "Bought in bulk"
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].received_at == date(2026, 2, 15)
            assert fresh[w.id].purchased_at == date(2026, 2, 1)
            assert fresh[w.id].purchased_where == "Target"
            assert fresh[w.id].purchaser_note == "Bought in bulk"
            assert fresh[w.id].printed_at is None
            assert fresh[w.id].assigned_to_id == assignee

    def test_batch_mark_duplicate_ids_counted_once(self, logged_in_purchaser, purchaser_wish_tree):
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 200
        assert resp.json() == {"received_count": 2}

    def test_batch_mark_empty_wish_ids_422(self, logged_in_purchaser):
        resp = logged_in_purchaser.post("/api/purchaser/wishes/batch-mark-received", json={"wish_ids": []})
        assert resp.status_code == 422

    def test_batch_mark_missing_wish_404_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A missing wish ID → 404 and nothing is stamped."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [wish.id, 99999], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 404

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.received_at is None

    def test_batch_mark_other_purchasers_wish_403_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """A wish assigned to another purchaser → 403 and nothing is mutated."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-received",
            json={"wish_ids": [w.id for w in wishes], "received_at": "2026-02-15"},
        )
        assert resp.status_code == 403

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.received_at is None


# ---------------------------------------------------------------------------
# Mark-printed endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserMarkPrinted:
    def test_mark_printed_sets_timestamp(self, logged_in_purchaser, purchaser_wish_tree, db):
        """mark-printed sets printed_at (now, UTC) and nothing else."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 200
        data = resp.json()
        assert data["printed_at"] is not None
        assert data["purchased_at"] is None
        assert data["assigned_to_id"] == purchaser_wish_tree["purchaser"].id

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is not None

    def test_remark_printed_overwrites(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Re-marking overwrites the timestamp (reads as last marked printed)."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 200
        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at > datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)

    def test_mark_printed_unassigned_wish_403(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A wish not assigned to the caller → 403 (family wish, unassigned)."""
        w = db.query(Wish).filter(Wish.family_id == purchaser_wish_tree["family"].id, Wish.type == WishType.family).first()
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{w.id}/mark-printed")
        assert resp.status_code == 403

    def test_mark_printed_other_purchasers_wish_403(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].assigned_to_id = second_purchaser.id
        db.commit()
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wishes[1].id}/mark-printed")
        assert resp.status_code == 403

    def test_mark_printed_nonexistent_404(self, logged_in_purchaser):
        resp = logged_in_purchaser.post("/api/purchaser/wishes/99999/mark-printed")
        assert resp.status_code == 404

    def test_mark_printed_soft_deleted_404(self, logged_in_purchaser, purchaser_wish_tree, db):
        wish = purchaser_wish_tree["wishes"][0]
        wish.deleted_at = datetime.now(timezone.utc)
        db.commit()
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/mark-printed")
        assert resp.status_code == 404

    def test_unmark_printed_clears(self, logged_in_purchaser, purchaser_wish_tree, db):
        wish = purchaser_wish_tree["wishes"][0]
        wish.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{wish.id}/unmark-printed")
        assert resp.status_code == 200
        assert resp.json()["printed_at"] is None
        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is None

    def test_unmark_printed_not_marked_400(self, logged_in_purchaser, purchaser_wish_tree):
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][0].id}/unmark-printed")
        assert resp.status_code == 400

    def test_unmark_printed_unassigned_wish_403(self, logged_in_purchaser, purchaser_wish_tree, db):
        w = db.query(Wish).filter(Wish.family_id == purchaser_wish_tree["family"].id, Wish.type == WishType.family).first()
        w.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()
        resp = logged_in_purchaser.post(f"/api/purchaser/wishes/{w.id}/unmark-printed")
        assert resp.status_code == 403


class TestPurchaserBatchPrintMark:
    def test_batch_mark_success(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-printed",
            json={"wish_ids": [w.id for w in wishes]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"printed_count": 2}

        fresh = {w.id: w for w in db.query(Wish).filter(Wish.id.in_([w.id for w in wishes])).all()}
        for w in wishes:
            assert fresh[w.id].printed_at is not None

    def test_batch_mark_duplicate_ids_counted_once(self, logged_in_purchaser, purchaser_wish_tree):
        wishes = purchaser_wish_tree["wishes"]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-printed",
            json={"wish_ids": [wishes[0].id, wishes[0].id, wishes[1].id]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"printed_count": 2}

    def test_batch_mark_missing_wish_404_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-printed",
            json={"wish_ids": [wish.id, 99999]},
        )
        assert resp.status_code == 404

        fresh = db.query(Wish).filter(Wish.id == wish.id).first()
        assert fresh.printed_at is None

    def test_batch_mark_soft_deleted_wish_404_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        wishes[1].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-printed",
            json={"wish_ids": [w.id for w in wishes]},
        )
        assert resp.status_code == 404

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.printed_at is None

    def test_batch_mark_unassigned_wish_403_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A wish not assigned to the caller (the family wish) → 403, nothing stamped."""
        wishes = purchaser_wish_tree["wishes"]
        fam_wish = db.query(Wish).filter(Wish.family_id == purchaser_wish_tree["family"].id, Wish.type == WishType.family).first()
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-mark-printed",
            json={"wish_ids": [wishes[0].id, fam_wish.id]},
        )
        assert resp.status_code == 403

        fresh = db.query(Wish).filter(Wish.id == wishes[0].id).first()
        assert fresh.printed_at is None

    def test_batch_mark_empty_wish_ids_422(self, logged_in_purchaser):
        resp = logged_in_purchaser.post("/api/purchaser/wishes/batch-mark-printed", json={"wish_ids": []})
        assert resp.status_code == 422

    def test_batch_unmark_clears_only_marked(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Unmark clears printed_at where set; the count reports wishes cleared."""
        w1, w2 = purchaser_wish_tree["wishes"]
        w1.printed_at = datetime(2026, 1, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-unmark-printed",
            json={"wish_ids": [w1.id, w2.id]},
        )
        assert resp.status_code == 200
        assert resp.json() == {"unprinted_count": 1}

        fresh1 = db.query(Wish).filter(Wish.id == w1.id).first()
        fresh2 = db.query(Wish).filter(Wish.id == w2.id).first()
        assert fresh1.printed_at is None
        assert fresh2.printed_at is None

    def test_batch_unmark_unassigned_wish_403_fail_fast(self, logged_in_purchaser, purchaser_wish_tree, db):
        wishes = purchaser_wish_tree["wishes"]
        fam_wish = db.query(Wish).filter(Wish.family_id == purchaser_wish_tree["family"].id, Wish.type == WishType.family).first()
        resp = logged_in_purchaser.post(
            "/api/purchaser/wishes/batch-unmark-printed",
            json={"wish_ids": [wishes[0].id, fam_wish.id]},
        )
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# Patch endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserUpdateWish:
    def test_update_purchaser_note(self, logged_in_purchaser, purchaser_wish_tree):
        """Purchaser can update purchaser_note."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"purchaser_note": "Updated note"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Updated note"

    def test_update_family_wish_note(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Purchaser can update purchaser_note on an assigned family wish."""
        w = assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{w.id}",
            json={"purchaser_note": "Gift wrapped"},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] == "Gift wrapped"

    def test_update_received_at(self, logged_in_purchaser, purchaser_wish_tree):
        """Purchaser can update received_at."""
        wish = purchaser_wish_tree["wishes"][0]
        dt = "2026-03-01"
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"received_at": dt},
        )
        assert resp.status_code == 200
        assert resp.json()["received_at"] is not None

    def test_update_received_at_invalid_422(self, logged_in_purchaser, purchaser_wish_tree):
        """A malformed datetime is rejected with 422, not a 500 from the DB."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"received_at": "not-a-date"},
        )
        assert resp.status_code == 422

    def test_cannot_update_wish_definition(self, logged_in_purchaser, purchaser_wish_tree):
        """Purchaser cannot update wish definition fields (type, description, size)."""
        wish = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"description": "Hacked description", "type": "adult"},
        )
        # These fields are not in PurchaserWishUpdate, so they should be ignored or cause validation error
        assert resp.status_code in (200, 422)
        if resp.status_code == 200:
            # Fields should be unchanged
            assert resp.json()["description"] == wish.description
            assert resp.json()["type"] == wish.type.value

    def test_cannot_update_other_purchaser_wish(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Purchaser cannot update a wish assigned to another purchaser."""
        purchaser_wish_tree["wishes"][1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][1].id}",
            json={"purchaser_note": "Hacked note"},
        )
        assert resp.status_code == 403

    def test_clear_purchaser_note(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Empty string clears purchaser_note via partial update."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchaser_note = "Existing note"
        db.commit()

        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"purchaser_note": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["purchaser_note"] is None

    def test_clear_received_at(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Empty string clears received_at via partial update."""
        wish = purchaser_wish_tree["wishes"][0]
        wish.received_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{wish.id}",
            json={"received_at": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["received_at"] is None

    def test_update_purchaser_note_junk_type_422(self, logged_in_purchaser, purchaser_wish_tree):
        """Non-string junk on purchaser_note 422s (previously slipped through to the DB)."""
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][0].id}",
            json={"purchaser_note": 42},
        )
        assert resp.status_code == 422

    def test_update_received_at_junk_type_422(self, logged_in_purchaser, purchaser_wish_tree):
        """Non-string junk on received_at 422s."""
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][0].id}",
            json={"received_at": [1]},
        )
        assert resp.status_code == 422

    def test_update_purchaser_note_overlong_422(self, logged_in_purchaser, purchaser_wish_tree):
        """Over-length purchaser_note 422s (new — column is String(400))."""
        resp = logged_in_purchaser.patch(
            f"/api/purchaser/wishes/{purchaser_wish_tree['wishes'][0].id}",
            json={"purchaser_note": "x" * 401},
        )
        assert resp.status_code == 422


# ---------------------------------------------------------------------------
# Wish cards endpoint tests
# ---------------------------------------------------------------------------


class TestPurchaserWishCards:
    def test_single_family_group(self, logged_in_purchaser, purchaser_wish_tree):
        """Assigned wishes group into one family block with person card data."""
        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1

        ref_id = purchaser_wish_tree["referrer"].id
        fam = data[0]
        assert fam["display_id"] == f"{ref_id}-1"
        # The family wish is not assigned — no family card
        assert fam["family_wish"] is None

        assert len(fam["people"]) == 1
        person = fam["people"][0]
        assert person["display_id"] == f"{ref_id}-1-1"
        assert person["given_name"] == "PurchaserChild"
        assert person["role"] == PersonRole.son.value
        assert person["age"] == 10

        # Wishes in type display order (practical → fun), with their own display IDs
        assert [w["display_id"] for w in person["wishes"]] == [f"{ref_id}-1-1A", f"{ref_id}-1-1B"]
        assert [w["description"] for w in person["wishes"]] == ["A backpack", "A doll"]
        assert person["wishes"][0]["size"] == "Medium"
        assert person["wishes"][1]["color"] is None
        # Purchase-tracking fields ride along (null until set) — the print option renders them
        assert all(w["purchased_where"] is None and w["purchaser_note"] is None for w in person["wishes"])
        assert all(w["printed_at"] is None for w in person["wishes"])

    def test_printed_at_on_cards_and_sheet_is_read_only(self, logged_in_purchaser, purchaser_wish_tree, db):
        """printed_at rides along on card wishes, and fetching the sheet never
        stamps it (explicit mark-printed is the only writer)."""
        wishes = purchaser_wish_tree["wishes"]
        wishes[0].printed_at = datetime(2026, 6, 1, 9, 0, 0, tzinfo=timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        by_id = {w["id"]: w for w in person["wishes"]}
        assert by_id[wishes[0].id]["printed_at"] is not None
        assert by_id[wishes[1].id]["printed_at"] is None

        fresh = db.query(Wish).filter(Wish.id == wishes[1].id).first()
        assert fresh.printed_at is None

    def test_family_wish_card_when_assigned(self, logged_in_purchaser, purchaser_wish_tree, db):
        """An assigned family wish leads the family block as a family card."""
        assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        fam = resp.json()[0]
        ref_id = purchaser_wish_tree["referrer"].id
        assert fam["family_wish"] is not None
        assert fam["family_wish"]["display_id"] == f"{ref_id}-1-F"
        assert fam["family_wish"]["type"] == "family"
        assert fam["family_wish"]["description"] == "Warm clothes"

    def test_purchase_fields_on_cards(self, logged_in_purchaser, purchaser_wish_tree, db):
        """purchased_where/purchaser_note appear on person and family card wishes."""
        fam_wish = assign_family_wish(db, purchaser_wish_tree)
        wish = purchaser_wish_tree["wishes"][0]
        wish.purchased_where = "Walmart"
        wish.purchaser_note = "Got the small one"
        fam_wish.purchased_where = "Target"
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        fam = resp.json()[0]
        assert fam["family_wish"]["purchased_where"] == "Target"
        assert fam["family_wish"]["purchaser_note"] is None
        person = fam["people"][0]
        by_desc = {w["description"]: w for w in person["wishes"]}
        assert by_desc["A backpack"]["purchased_where"] == "Walmart"
        assert by_desc["A backpack"]["purchaser_note"] == "Got the small one"
        assert by_desc["A doll"]["purchased_where"] is None
        assert by_desc["A doll"]["purchaser_note"] is None

    def test_family_wish_only_assignment(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Only the family wish assigned: block with a family card and no people."""
        for w in purchaser_wish_tree["wishes"]:
            w.assigned_to_id = None
        assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        fam = resp.json()[0]
        assert fam["family_wish"] is not None
        assert fam["people"] == []

    def test_grouped_order_across_families(self, test_client, purchaser_sort_tree):
        """Two families: blocks in family order, family wish first, people in id order."""
        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200

        resp = test_client.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        data = resp.json()
        ref_id = purchaser_sort_tree["referrer"].id

        assert [f["display_id"] for f in data] == [f"{ref_id}-1", f"{ref_id}-2"]

        # First family block: family wish, then each person's wishes in type order
        first = data[0]
        assert first["family_wish"]["display_id"] == f"{ref_id}-1-F"
        assert [p["display_id"] for p in first["people"]] == [f"{ref_id}-1-1", f"{ref_id}-1-2"]
        assert [w["display_id"] for w in first["people"][0]["wishes"]] == [f"{ref_id}-1-1A", f"{ref_id}-1-1B"]
        assert [w["description"] for w in first["people"][0]["wishes"]] == [
            "PSort First A practical",
            "PSort First A fun",
        ]
        assert [w["display_id"] for w in first["people"][1]["wishes"]] == [f"{ref_id}-1-2A", f"{ref_id}-1-2B"]

        # Second family block mirrors the first
        second = data[1]
        assert second["family_wish"]["display_id"] == f"{ref_id}-2-F"
        assert [p["display_id"] for p in second["people"]] == [f"{ref_id}-2-1", f"{ref_id}-2-2"]

    def test_blocks_grouped_by_referrer(self, test_client, purchaser_sort_tree, db):
        """Family blocks group by referrer, not by family id.

        ``fam1`` holds the lower family id; moving it to a later referrer must
        push its whole block behind ``fam2``'s.
        """
        tree = purchaser_sort_tree
        other = Referrer(
            name="Second Card Referrer",
            family_limit=10,
            phone_number="555-4000-0010",
            family_invite_code="KFI-PSORT3",
            approval_status=ReferrerApprovalStatus.approved,
        )
        db.add(other)
        db.flush()
        tree["fam1"].referrer_id = other.id
        db.commit()

        login = test_client.post(
            "/api/auth/login",
            json={"email": tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert login.status_code == 200

        resp = test_client.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        data = resp.json()

        # fam2 (primary referrer) leads despite its higher family id, and takes
        # position 1 in its referrer's enumeration once fam1 leaves it
        assert [f["display_id"] for f in data] == [f"{tree['referrer'].id}-1", f"{other.id}-1"]
        assert [p["display_id"] for p in data[1]["people"]] == [f"{other.id}-1-1", f"{other.id}-1-2"]

    def test_no_family_pii(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Card payloads carry no family PII (same boundary as the wish list)."""
        assign_family_wish(db, purchaser_wish_tree)

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200

        def walk(node):
            if isinstance(node, dict):
                for key, value in node.items():
                    assert key not in ("family_name", "contact_name", "phone_number", "address", "bio"), key
                    walk(value)
            elif isinstance(node, list):
                for item in node:
                    walk(item)

        walk(resp.json())

    def test_only_own_wishes(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """Wishes assigned to another purchaser don't appear on the sheet."""
        purchaser_wish_tree["wishes"][1].assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        assert [w["id"] for w in person["wishes"]] == [purchaser_wish_tree["wishes"][0].id]

    def test_excludes_soft_deleted_wishes(self, logged_in_purchaser, purchaser_wish_tree, db):
        """Soft-deleted wishes are not printed."""
        purchaser_wish_tree["wishes"][0].deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        person = resp.json()[0]["people"][0]
        assert [w["id"] for w in person["wishes"]] == [purchaser_wish_tree["wishes"][1].id]

    def test_empty_when_nothing_assigned(self, logged_in_purchaser, purchaser_wish_tree, db):
        """No assigned wishes — empty sheet."""
        for w in purchaser_wish_tree["wishes"]:
            w.assigned_to_id = None
        db.commit()

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards")
        assert resp.status_code == 200
        assert resp.json() == []

    def test_selected_subset(self, logged_in_purchaser, purchaser_wish_tree):
        """wish_ids restricts the sheet to the requested wish."""
        w = purchaser_wish_tree["wishes"][0]

        resp = logged_in_purchaser.get(f"/api/purchaser/wish-cards?wish_ids={w.id}")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        fam = data[0]
        assert fam["family_wish"] is None
        person = fam["people"][0]
        assert [w_["id"] for w_ in person["wishes"]] == [w.id]
        assert person["wishes"][0]["description"] == "A backpack"

    def test_selected_grouped_not_in_request_order(self, test_client, purchaser_sort_tree):
        """Requested IDs from two families print in grouped family order."""
        ref_id = purchaser_sort_tree["referrer"].id
        wants = [purchaser_sort_tree["wishes"]["p2a_practical"], purchaser_sort_tree["wishes"]["p1a_fun"]]

        resp = test_client.post(
            "/api/auth/login",
            json={"email": purchaser_sort_tree["purchaser"].email, "password": "PurchSort123!"},
        )
        assert resp.status_code == 200
        resp = test_client.get("/api/purchaser/wish-cards?wish_ids=" + ",".join(str(w.id) for w in wants))
        assert resp.status_code == 200
        data = resp.json()
        # Family 1's block comes first even though its wish was requested last
        assert [f["display_id"] for f in data] == [f"{ref_id}-1", f"{ref_id}-2"]
        assert [w_["id"] for w_ in data[0]["people"][0]["wishes"]] == [wants[1].id]
        assert [w_["id"] for w_ in data[1]["people"][0]["wishes"]] == [wants[0].id]

    def test_selected_unassigned_403(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """A wish assigned to someone else 403s (mirrors batch-mark-purchased)."""
        other = purchaser_wish_tree["wishes"][1]
        other.assigned_to_id = second_purchaser.id
        db.commit()

        resp = logged_in_purchaser.get(f"/api/purchaser/wish-cards?wish_ids={other.id}")
        assert resp.status_code == 403

    def test_selected_fail_fast_mixes_403(self, logged_in_purchaser, purchaser_wish_tree, second_purchaser, db):
        """One unassigned ID among valid ones still 403s — nothing partial."""
        other = purchaser_wish_tree["wishes"][1]
        other.assigned_to_id = second_purchaser.id
        db.commit()

        mine = purchaser_wish_tree["wishes"][0]
        resp = logged_in_purchaser.get(f"/api/purchaser/wish-cards?wish_ids={mine.id},{other.id}")
        assert resp.status_code == 403

    def test_selected_missing_404(self, logged_in_purchaser, purchaser_wish_tree):
        """A nonexistent ID 404s (mirrors the packing-slip family_ids)."""
        resp = logged_in_purchaser.get(f"/api/purchaser/wish-cards?wish_ids={purchaser_wish_tree['wishes'][0].id},99999")
        assert resp.status_code == 404

    def test_selected_soft_deleted_404(self, logged_in_purchaser, purchaser_wish_tree, db):
        """A soft-deleted ID 404s — it is not silently skipped."""
        w = purchaser_wish_tree["wishes"][0]
        w.deleted_at = datetime.now(timezone.utc)
        db.commit()

        resp = logged_in_purchaser.get(f"/api/purchaser/wish-cards?wish_ids={w.id}")
        assert resp.status_code == 404

    def test_selected_non_numeric_422(self, logged_in_purchaser):
        """Non-numeric param 422s (mirrors the packing-slip family_ids)."""
        resp = logged_in_purchaser.get("/api/purchaser/wish-cards?wish_ids=abc")
        assert resp.status_code == 422

    def test_selected_empty_param_empty_sheet(self, logged_in_purchaser):
        """An empty/whitespace param is an explicit empty selection — 200 []."""
        resp = logged_in_purchaser.get("/api/purchaser/wish-cards?wish_ids=")
        assert resp.status_code == 200
        assert resp.json() == []

        resp = logged_in_purchaser.get("/api/purchaser/wish-cards?wish_ids=%20%20")
        assert resp.status_code == 200
        assert resp.json() == []


# ---------------------------------------------------------------------------
# Authorization tests
# ---------------------------------------------------------------------------


class TestPurchaserAuthorization:
    def test_family_cannot_access_purchaser_routes(self, test_client, family_user):
        """Family user gets 403 on purchaser routes."""
        test_client.post(
            "/api/auth/login",
            json={"email": family_user.email, "password": "FamPass1234!"},
        )
        assert test_client.get("/api/purchaser/wishes").status_code == 403
        assert test_client.get("/api/purchaser/wishes/1").status_code == 403
        assert test_client.get("/api/purchaser/wish-cards").status_code == 403
        assert test_client.post("/api/purchaser/wishes/1/mark-printed").status_code == 403
        assert test_client.post("/api/purchaser/wishes/1/unmark-printed").status_code == 403
        assert test_client.post("/api/purchaser/wishes/batch-mark-printed", json={"wish_ids": [1]}).status_code == 403
        assert test_client.post("/api/purchaser/wishes/batch-unmark-printed", json={"wish_ids": [1]}).status_code == 403

    def test_referrer_cannot_access_purchaser_routes(self, test_client, referrer_user):
        """Referrer user gets 403 on purchaser routes."""
        test_client.post(
            "/api/auth/login",
            json={"email": referrer_user.email, "password": "RefPass1234!"},
        )
        assert test_client.get("/api/purchaser/wishes").status_code == 403
        assert test_client.get("/api/purchaser/wishes/1").status_code == 403
        assert test_client.get("/api/purchaser/wish-cards").status_code == 403

    def test_admin_cannot_access_purchaser_routes(self, test_client, admin_user):
        """Admin user gets 403 on purchaser routes (they have their own admin routes)."""
        test_client.post(
            "/api/auth/login",
            json={"email": admin_user.email, "password": "AdminPass123!"},
        )
        assert test_client.get("/api/purchaser/wishes").status_code == 403
        assert test_client.get("/api/purchaser/wish-cards").status_code == 403


# ---------------------------------------------------------------------------
# Admin mark_purchased skip-redundant-write test
# ---------------------------------------------------------------------------


class TestAdminMarkPurchasedSkipRedundantWrite:
    def test_admin_mark_purchased_skips_redundant_assignment(self, test_client, admin_user, purchaser_wish_tree, db):
        """Admin mark-purchased skips assigned_to_id write if already assigned to that admin."""
        from app.auth import get_password_hash

        # Create an admin and assign a wish to them
        admin2 = User(
            email="admin2_mark@test.com",
            hashed_password=get_password_hash("Admin2Pass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(admin2)
        db.commit()
        db.refresh(admin2)

        # Create a separate family/person so we don't hit the unique wish-type constraint
        fam2 = make_family(
            db,
            referrer_id=purchaser_wish_tree["referrer"].id,
            family_name="Admin Mark Family",
            family_wish="Test wish",
            contact_name="Admin Mark Contact",
            phone_number="555-000-0099",
            verification_status=FamilyVerificationStatus.verified,
        )
        db.add(fam2)
        db.commit()
        db.refresh(fam2)

        person2 = Person(
            family_id=fam2.id,
            given_name="AdminMarkChild",
            age=10,
            role=PersonRole.son,
        )
        db.add(person2)
        db.flush()

        wish = Wish(
            person_id=person2.id,
            type=WishType.practical,
            description="A test wish for admin mark",
        )
        wish.assigned_to_id = admin2.id
        db.add(wish)
        db.commit()
        db.refresh(wish)

        # Login as admin2
        test_client.post(
            "/api/auth/login",
            json={"email": admin2.email, "password": "Admin2Pass123!"},
        )

        # Mark purchased — assigned_to_id should stay the same (admin2)
        resp = test_client.post(
            f"/api/admin/wishes/{wish.id}/mark-purchased",
            json={"purchased_where": "Target"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["assigned_to_id"] == admin2.id
        assert data["purchased_at"] is not None
