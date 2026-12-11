"""Tests for the public family endpoints (GET /api/families and GET /api/families/{id}/wish-list)."""

import math
from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.models import Person, PersonRole, Wish, WishType
from tests.conftest import make_family

# ---------------------------------------------------------------------------
# 200 — valid family, correct fields returned
# ---------------------------------------------------------------------------


def test_wish_list_returns_200_with_valid_family(db, test_client: TestClient, family_with_people):
    """A valid family ID returns 200 with the expected fields."""
    family = family_with_people["family"]
    family.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get(f"/api/families/{family.id}/wish-list")
    assert resp.status_code == 200

    data = resp.json()
    assert "display_id" in data
    assert data["display_id"] != "0"  # valid position assigned
    assert "family_name" not in data  # intentionally excluded for privacy
    # family_wish is the wish row (family_record fixture) — object shape
    assert data["family_wish"]["type"] == "family"
    assert data["family_wish"]["description"] == "World peace"
    assert data["family_wish"]["display_id"] == "0-1-F"  # family's flat ID + family suffix
    assert data["bio"] == family.bio
    assert len(data["people"]) == len(family_with_people["people"])

    # Check person fields
    people = family_with_people["people"]
    for i, person in enumerate(people):
        # Flat-format display ID: no referrer → ref 0, first family → 1
        assert data["people"][i]["display_id"] == f"0-1-{i + 1}"
        assert data["people"][i]["given_name"] == person.given_name
        assert data["people"][i]["age"] == person.age
        assert data["people"][i]["role"] == person.role.value
        assert data["people"][i]["note"] == person.note
        # Wishes are now returned as an array
        assert len(data["people"][i]["wishes"]) == 2
        wish_types = {w["type"] for w in data["people"][i]["wishes"]}
        assert {"practical", "fun"} == wish_types
        # Each wish carries its own display ID: the person's flat ID + type suffix
        wish_display_ids = {w["display_id"] for w in data["people"][i]["wishes"]}
        assert wish_display_ids == {f"0-1-{i + 1}A", f"0-1-{i + 1}B"}


def test_wish_list_family_wish_null_when_absent(db, test_client: TestClient, family_record):
    """A family with no active family wish returns family_wish=null."""
    family_record.wish_lock_level = "admin"
    fam_wish = db.query(Wish).filter(Wish.family_id == family_record.id, Wish.type == WishType.family).first()
    fam_wish.deleted_at = datetime.now(timezone.utc)
    db.commit()

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    assert resp.json()["family_wish"] is None


def test_wish_list_includes_optional_fields(db, test_client: TestClient, family_record):
    """Person role and note are included."""
    from app.models import Wish, WishType

    family_record.wish_lock_level = "admin"
    person = Person(
        family_id=family_record.id,
        given_name="Bella",
        role=PersonRole.daughter,
        age=5,
        note="Allergic to peanuts",
    )
    db.add(person)
    db.flush()
    w1 = Wish(person_id=person.id, type=WishType.practical, description="A coat")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A teddy")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(person)

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["people"]) == 1
    assert data["people"][0]["role"] == "daughter"
    assert data["people"][0]["note"] == "Allergic to peanuts"
    assert len(data["people"][0]["wishes"]) == 2


def test_wish_list_includes_color(db, test_client: TestClient, family_record):
    """Wishes in the public wish list include the color field."""
    family_record.wish_lock_level = "admin"
    person = Person(
        family_id=family_record.id,
        given_name="Colorful",
        role=PersonRole.daughter,
        age=6,
    )
    db.add(person)
    db.flush()
    w1 = Wish(person_id=person.id, type=WishType.practical, description="A coat", size="S", color="Blue")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A teddy")
    db.add_all([w1, w2])
    db.commit()

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["people"]) == 1
    colors = {w["type"]: w["color"] for w in data["people"][0]["wishes"]}
    assert colors["practical"] == "Blue"
    assert colors["fun"] is None


def test_wish_list_people_ordered_by_id(db, test_client: TestClient, family_record):
    """People are returned ordered by id (oldest first)."""
    from app.models import Wish, WishType

    family_record.wish_lock_level = "admin"
    p1 = Person(
        family_id=family_record.id,
        given_name="Zebra",
        age=10,
        role=PersonRole.son,
    )
    db.add(p1)
    db.flush()
    w1a = Wish(person_id=p1.id, type=WishType.practical, description="Shoes")
    w1b = Wish(person_id=p1.id, type=WishType.fun, description="Ball")
    db.add_all([w1a, w1b])
    db.commit()
    db.refresh(p1)

    p2 = Person(
        family_id=family_record.id,
        given_name="Alice",
        age=8,
        role=PersonRole.son,
    )
    db.add(p2)
    db.flush()
    w2a = Wish(person_id=p2.id, type=WishType.practical, description="Backpack")
    w2b = Wish(person_id=p2.id, type=WishType.fun, description="Doll")
    db.add_all([w2a, w2b])
    db.commit()
    db.refresh(p2)

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    data = resp.json()
    assert [p["given_name"] for p in data["people"]] == ["Zebra", "Alice"]


# ---------------------------------------------------------------------------
# 404 — non-existent family
# ---------------------------------------------------------------------------


def test_wish_list_returns_404_for_nonexistent_family(test_client: TestClient):
    """A family ID that doesn't exist returns 404."""
    resp = test_client.get("/api/families/99999/wish-list")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# 403 — family not fully approved yet
# ---------------------------------------------------------------------------


def test_wish_list_returns_403_for_non_admin_locked_family(test_client: TestClient, family_record):
    """An active family with wish_lock_level != admin returns 403 with an approval note."""
    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 403
    assert "fully approved" in resp.json()["detail"]


# ---------------------------------------------------------------------------
# 404 — soft-deleted family
# ---------------------------------------------------------------------------


def test_wish_list_returns_404_for_soft_deleted_family(test_client: TestClient, family_record):
    """A soft-deleted family returns 404."""
    family_record.deleted_at = datetime.now(timezone.utc)
    family_record.id  # noqa: B018 — force flush
    from app.database import SessionLocal

    SessionLocal().commit()

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# People — soft-deleted persons excluded
# ---------------------------------------------------------------------------


def test_wish_list_excludes_soft_deleted_people(db, test_client: TestClient, family_record):
    """Soft-deleted people do not appear in the wish list."""
    from app.models import Wish, WishType

    family_record.wish_lock_level = "admin"
    active = Person(
        family_id=family_record.id,
        given_name="Active",
        age=6,
        role=PersonRole.son,
    )
    db.add(active)
    db.flush()
    wa1 = Wish(person_id=active.id, type=WishType.practical, description="Shoes")
    wa2 = Wish(person_id=active.id, type=WishType.fun, description="Toy")
    db.add_all([wa1, wa2])

    deleted = Person(
        family_id=family_record.id,
        given_name="Deleted",
        age=7,
        deleted_at=datetime.now(timezone.utc),
        role=PersonRole.son,
    )
    db.add(deleted)
    db.flush()
    wd1 = Wish(person_id=deleted.id, type=WishType.practical, description="Hat")
    wd2 = Wish(person_id=deleted.id, type=WishType.fun, description="Book")
    db.add_all([wd1, wd2])
    db.commit()

    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["people"]) == 1
    assert data["people"][0]["given_name"] == "Active"


# ---------------------------------------------------------------------------
# Edge case — empty people list
# ---------------------------------------------------------------------------


def test_wish_list_empty_people_list(db, test_client: TestClient, family_record):
    """A family with no people returns an empty people list (200)."""
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get(f"/api/families/{family_record.id}/wish-list")
    assert resp.status_code == 200
    data = resp.json()
    assert data["people"] == []


# ===========================================================================
# Public families list — GET /api/families
# ===========================================================================


def _make_person(db, family_id, given_name, age):
    """Helper: create a person with wishes for a family."""
    p = Person(family_id=family_id, given_name=given_name, age=age, role=PersonRole.son)
    db.add(p)
    db.flush()
    db.add_all(
        [
            Wish(person_id=p.id, type=WishType.practical, description="Shoes"),
            Wish(person_id=p.id, type=WishType.fun, description="Toy"),
        ]
    )
    db.commit()
    db.refresh(p)
    return p


# ---------------------------------------------------------------------------
# 200 — unauthenticated access
# ---------------------------------------------------------------------------


def test_list_families_no_auth_required(db, test_client: TestClient, family_record):
    """Unauthenticated requests return 200."""
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert "families" in data
    assert "total" in data
    assert "page" in data
    assert "page_size" in data
    assert "total_pages" in data


# ---------------------------------------------------------------------------
# Filters out non-eligible families
# ---------------------------------------------------------------------------


def test_list_families_excludes_soft_deleted(db, test_client: TestClient, family_record):
    """Soft-deleted families are excluded from the list."""
    family_record.wish_lock_level = "admin"
    family_record.deleted_at = datetime.now(timezone.utc)
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 0
    assert data["families"] == []


def test_list_families_excludes_pending(db, test_client: TestClient, family_record):
    """Pending families are excluded from the list."""
    family_record.verification_status = "pending"
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 0


def test_list_families_excludes_rejected(db, test_client: TestClient, family_record):
    """Rejected families are excluded from the list."""
    family_record.verification_status = "rejected"
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 0


def test_list_families_excludes_non_admin_lock(db, test_client: TestClient, family_record):
    """Families with wish_lock_level != admin are excluded."""
    family_record.verification_status = "verified"
    family_record.wish_lock_level = "family"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 0


def test_list_families_includes_eligible(db, test_client: TestClient, family_record):
    """Verified, non-deleted, admin-locked families appear in the list."""
    family_record.verification_status = "verified"
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert len(data["families"]) == 1
    assert data["families"][0]["id"] == family_record.id


# ---------------------------------------------------------------------------
# Pagination
# ---------------------------------------------------------------------------


def test_list_families_pagination(db, test_client: TestClient, referrer_with_families):
    """Pagination works correctly with multiple families."""
    from app.models import FamilyVerificationStatus

    families = referrer_with_families["families"]
    # Set all existing families as eligible
    for fam in families:
        fam.wish_lock_level = "admin"
        fam.verification_status = FamilyVerificationStatus.verified

    # Create more families to test pagination
    for i in range(5):
        fam = make_family(
            db,
            referrer_id=referrer_with_families["referrer"].id,
            family_name=f"Paginated Family {i}",
            family_wish="Something",
            contact_name=f"Contact {i}",
            phone_number=f"555-000-{9000 + i}",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level="admin",
        )
        db.add(fam)
    db.commit()

    total_families = len(families) + 5

    # Request page 1 with page_size=3
    resp = test_client.get("/api/families?page=1&page_size=3")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == total_families
    assert data["page"] == 1
    assert data["page_size"] == 3
    assert data["total_pages"] == math.ceil(total_families / 3)
    assert len(data["families"]) == 3

    # Request page 2
    resp = test_client.get("/api/families?page=2&page_size=3")
    assert resp.status_code == 200
    data = resp.json()
    assert data["page"] == 2
    assert len(data["families"]) <= 3

    # page_size max is 100
    resp = test_client.get("/api/families?page_size=101")
    # Should return 422 validation error since max is 100
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# Person count filter
# ---------------------------------------------------------------------------


def test_list_families_filter_min_person_count(db, test_client: TestClient, family_record):
    """min_person_count filter works."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    # Create another family with 2 people
    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Big Family",
        family_wish="Lots of stuff",
        contact_name="Big Contact",
        phone_number="555-999-0002",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Bob", 5)
    _make_person(db, fam2.id, "Carol", 10)

    # min_person_count=2 should only return fam2
    resp = test_client.get("/api/families?min_person_count=2")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == fam2.id
    assert data["families"][0]["person_count"] == 2


def test_list_families_filter_max_person_count(db, test_client: TestClient, family_record):
    """max_person_count filter works."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    # Create another family with 2 people
    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Big Family",
        family_wish="Lots of stuff",
        contact_name="Big Contact",
        phone_number="555-999-0002",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Bob", 5)
    _make_person(db, fam2.id, "Carol", 10)

    # max_person_count=1 should only return family_record
    resp = test_client.get("/api/families?max_person_count=1")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == family_record.id


def test_list_families_filter_person_count_range(db, test_client: TestClient, family_record):
    """min_person_count and max_person_count work together."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    from app.models import FamilyVerificationStatus

    # Family with 2 people
    fam2 = make_family(
        db,
        family_name="Med Family",
        family_wish="Stuff",
        contact_name="Med Contact",
        phone_number="555-999-0003",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Bob", 5)
    _make_person(db, fam2.id, "Carol", 10)

    # Family with 3 people
    fam3 = make_family(
        db,
        family_name="Big Family",
        family_wish="More stuff",
        contact_name="Big Contact",
        phone_number="555-999-0004",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam3)
    db.commit()
    db.refresh(fam3)
    _make_person(db, fam3.id, "Dave", 3)
    _make_person(db, fam3.id, "Eve", 7)
    _make_person(db, fam3.id, "Frank", 12)

    # min=2, max=2 should return only fam2
    resp = test_client.get("/api/families?min_person_count=2&max_person_count=2")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == fam2.id


# ---------------------------------------------------------------------------
# Age range filter
# ---------------------------------------------------------------------------


def test_list_families_filter_min_age(db, test_client: TestClient, family_record):
    """min_age filter works based on youngest person in family."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Young Family",
        family_wish="Stuff",
        contact_name="Young Contact",
        phone_number="555-999-0005",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Baby", 2)

    # min_age=5 should exclude fam2 (youngest is 2)
    resp = test_client.get("/api/families?min_age=5")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == family_record.id


def test_list_families_filter_max_age(db, test_client: TestClient, family_record):
    """max_age filter works based on oldest person in family."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Old Family",
        family_wish="Stuff",
        contact_name="Old Contact",
        phone_number="555-999-0006",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Teen", 16)

    # max_age=12 should exclude fam2 (oldest is 16)
    resp = test_client.get("/api/families?max_age=12")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == family_record.id


# ---------------------------------------------------------------------------
# Sorting
# ---------------------------------------------------------------------------


def test_list_families_sort_person_count(db, test_client: TestClient, family_record):
    """Sort by person_count ascending and descending."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)

    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Big Family",
        family_wish="Stuff",
        contact_name="Big Contact",
        phone_number="555-999-0007",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Bob", 5)
    _make_person(db, fam2.id, "Carol", 10)

    # Ascending: family_record (1) before fam2 (2)
    resp = test_client.get("/api/families?sort=person_count")
    assert resp.status_code == 200
    data = resp.json()
    assert [f["id"] for f in data["families"]] == [family_record.id, fam2.id]

    # Descending: fam2 (2) before family_record (1)
    resp = test_client.get("/api/families?sort=-person_count")
    assert resp.status_code == 200
    data = resp.json()
    assert [f["id"] for f in data["families"]] == [fam2.id, family_record.id]


def test_list_families_sort_min_age(db, test_client: TestClient, family_record):
    """Sort by min_age ascending and descending."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 10)
    _make_person(db, family_record.id, "Bob", 14)

    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Young Family",
        family_wish="Stuff",
        contact_name="Young Contact",
        phone_number="555-999-0008",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Baby", 3)
    _make_person(db, fam2.id, "Toddler", 5)

    # Ascending: fam2 (min_age=3) before family_record (min_age=10)
    resp = test_client.get("/api/families?sort=min_age")
    assert resp.status_code == 200
    data = resp.json()
    assert data["families"][0]["id"] == fam2.id
    assert data["families"][0]["min_age"] == 3

    # Descending: family_record (min_age=10) before fam2 (min_age=3)
    resp = test_client.get("/api/families?sort=-min_age")
    assert resp.status_code == 200
    data = resp.json()
    assert data["families"][0]["id"] == family_record.id


def test_list_families_sort_max_age(db, test_client: TestClient, family_record):
    """Sort by max_age ascending and descending."""
    family_record.wish_lock_level = "admin"
    _make_person(db, family_record.id, "Alice", 8)
    _make_person(db, family_record.id, "Bob", 10)

    from app.models import FamilyVerificationStatus

    fam2 = make_family(
        db,
        family_name="Old Family",
        family_wish="Stuff",
        contact_name="Old Contact",
        phone_number="555-999-0009",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level="admin",
    )
    db.add(fam2)
    db.commit()
    db.refresh(fam2)
    _make_person(db, fam2.id, "Teen", 16)

    # Ascending: family_record (max_age=10) before fam2 (max_age=16)
    resp = test_client.get("/api/families?sort=max_age")
    assert resp.status_code == 200
    data = resp.json()
    assert data["families"][0]["id"] == family_record.id

    # Descending: fam2 (max_age=16) before family_record (max_age=10)
    resp = test_client.get("/api/families?sort=-max_age")
    assert resp.status_code == 200
    data = resp.json()
    assert data["families"][0]["id"] == fam2.id


# ---------------------------------------------------------------------------
# Display ID — flat format
# ---------------------------------------------------------------------------


def test_list_families_display_id_flat_format(db, test_client: TestClient, family_record):
    """Display IDs use flat (unscoped) format via compute_display_ids."""
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["families"]) == 1
    display_id = data["families"][0]["display_id"]
    # Flat format: "{referrer_id_or_0}-{position}"
    assert "-" in display_id
    parts = display_id.split("-")
    assert len(parts) == 2
    assert parts[1] == "1"  # first position


# ---------------------------------------------------------------------------
# No PII leaked
# ---------------------------------------------------------------------------


def test_list_families_no_pii_leaked(db, test_client: TestClient, family_record):
    """Response contains only allowed fields, no PII."""
    family_record.wish_lock_level = "admin"
    family_record.bio = "We are a wonderful family"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["families"]) == 1
    family = data["families"][0]

    # Allowed fields
    assert "id" in family
    assert "display_id" in family
    assert "bio" in family
    assert "person_count" in family
    assert "min_age" in family
    assert "max_age" in family

    # PII should NOT be present
    assert "family_name" not in family
    assert "contact_name" not in family
    assert "phone_number" not in family
    assert "address" not in family
    assert "family_wish" not in family


# ---------------------------------------------------------------------------
# Edge case — empty result set
# ---------------------------------------------------------------------------


def test_list_families_empty_result(db, test_client: TestClient):
    """Empty database returns empty list with total=0."""
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert data["families"] == []
    assert data["total"] == 0
    assert data["page"] == 1
    assert data["page_size"] == 12
    assert data["total_pages"] == 0


# ---------------------------------------------------------------------------
# Person count / age for families with no people
# ---------------------------------------------------------------------------


def test_list_families_family_with_no_people(db, test_client: TestClient, family_record):
    """Families with no people show person_count=0 and null ages."""
    family_record.wish_lock_level = "admin"
    db.commit()
    resp = test_client.get("/api/families")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["families"]) == 1
    assert data["families"][0]["person_count"] == 0
    assert data["families"][0]["min_age"] is None
    assert data["families"][0]["max_age"] is None


# ---------------------------------------------------------------------------
# Claimed visibility (sponsored families are always listed, sorted last)
# ---------------------------------------------------------------------------


def _make_donor_user(db, email: str, password: str = "DonorPass1234!") -> int:
    """Create a donor user directly in the DB. Returns the user id."""
    from app.auth import get_password_hash
    from app.models import User, UserRole

    donor = User(email=email, hashed_password=get_password_hash(password), role=UserRole.donor, display_name=None)
    db.add(donor)
    db.flush()
    return donor.id


def _make_claim(
    db,
    donor_user_id: int,
    family_id: int,
    *,
    fulfilled: bool = False,
    deleted: bool = False,
    commitment_type=None,
    payment_status=None,
) -> None:
    """Create a FamilyClaim row directly in the DB (defaults: gifts/paid)."""
    from app.models import ClaimPaymentStatus, CommitmentType, FamilyClaim

    claim = FamilyClaim(
        donor_user_id=donor_user_id,
        family_id=family_id,
        commitment_type=commitment_type or CommitmentType.gifts,
        payment_status=payment_status or ClaimPaymentStatus.paid,
        fulfilled_at=datetime.now(timezone.utc) if fulfilled else None,
        deleted_at=datetime.now(timezone.utc) if deleted else None,
    )
    db.add(claim)
    db.commit()


def _eligible_family(db, family_name: str, *, cash_only: bool = False):
    """Create a verified, admin-locked family (public-list eligible)."""
    from app.models import FamilyVerificationStatus, WishLockLevel

    fam = make_family(
        db,
        family_name=family_name,
        family_wish="Warm clothes",
        contact_name="Contact",
        phone_number="555-000-0001",
        verification_status=FamilyVerificationStatus.verified,
        wish_lock_level=WishLockLevel.admin,
        cash_only=cash_only,
    )
    db.add(fam)
    db.commit()
    return fam


def test_list_families_excludes_viewers_own_claimed_families(db, test_client: TestClient):
    """A family with an active claim is in the default list with
    claim_status for every visitor except the claiming donor — the
    donor's own sponsored families are excluded (the browse page's
    "Sponsored by me" section serves their view instead)."""
    from tests.conftest import login_as

    fam = _eligible_family(db, "Claimed Family")
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, fam.id)

    data = test_client.get("/api/families").json()
    assert data["total"] == 1
    assert data["families"][0]["id"] == fam.id
    assert data["families"][0]["claim_status"] == "active"

    # The claiming donor's list excludes their own sponsored family
    login_as(test_client, "sponsor@test.com", "DonorPass1234!")
    data = test_client.get("/api/families").json()
    assert data["total"] == 0


def test_list_families_includes_fulfilled_claims(db, test_client: TestClient):
    """A fulfilled (non-deleted) claim keeps the family in the default
    list with claim_status "fulfilled" for every visitor except the
    claiming donor (whose own sponsored families are excluded)."""
    from tests.conftest import login_as

    fam = _eligible_family(db, "Fulfilled Family")
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, fam.id, fulfilled=True)

    data = test_client.get("/api/families").json()
    assert data["families"][0]["claim_status"] == "fulfilled"

    login_as(test_client, "sponsor@test.com", "DonorPass1234!")
    data = test_client.get("/api/families").json()
    assert data["total"] == 0


def test_list_families_soft_deleted_claim_returns_family_to_available(db, test_client: TestClient):
    """A soft-deleted claim frees the family: back in the available tier,
    no status, cash_only defaulting to false."""
    fam = _eligible_family(db, "Freed Family")
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, fam.id, deleted=True)

    data = test_client.get("/api/families").json()
    assert data["total"] == 1
    assert data["families"][0]["claim_status"] is None
    assert data["families"][0]["cash_only"] is False


def test_list_families_tier_order(db, test_client: TestClient):
    """The list is tiered: available gift-eligible families first, then
    available cash-only, then sponsored — and the selected sort applies
    within tier, so sponsored families stay last even when their size
    would rank them earlier."""
    open_a = _eligible_family(db, "Open A")  # 1 member
    open_b = _eligible_family(db, "Open B")  # 3 members
    cash_c = _eligible_family(db, "Cash Only C", cash_only=True)  # 3 members
    claimed_d = _eligible_family(db, "Claimed D")  # 2 members
    _make_person(db, open_a.id, "A", 25)
    _make_person(db, open_b.id, "B1", 25)
    _make_person(db, open_b.id, "B2", 30)
    _make_person(db, open_b.id, "B3", 35)
    _make_person(db, cash_c.id, "C1", 25)
    _make_person(db, cash_c.id, "C2", 28)
    _make_person(db, cash_c.id, "C3", 40)
    _make_person(db, claimed_d.id, "D1", 25)
    _make_person(db, claimed_d.id, "D2", 26)
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, claimed_d.id)

    # Default: tiers in order, id within tier
    data = test_client.get("/api/families").json()
    assert [f["id"] for f in data["families"]] == [open_a.id, open_b.id, cash_c.id, claimed_d.id]

    # Family Size ↑: within-tier ascending (A 1 < B 3, then C, then D 2) —
    # a pure size sort would list D (2) before B (3)
    data = test_client.get("/api/families?sort=person_count").json()
    assert [f["id"] for f in data["families"]] == [open_a.id, open_b.id, cash_c.id, claimed_d.id]

    # Family Size ↓: within-tier descending (B 3 > A 1) — a pure size sort
    # would list B, C, D, A
    data = test_client.get("/api/families?sort=-person_count").json()
    assert [f["id"] for f in data["families"]] == [open_b.id, open_a.id, cash_c.id, claimed_d.id]

    # The indicators' data: cash_only on the item, claim_status on sponsored
    by_id = {f["id"]: f for f in data["families"]}
    assert by_id[open_a.id]["cash_only"] is False
    assert by_id[open_b.id]["cash_only"] is False
    assert by_id[cash_c.id]["cash_only"] is True
    assert by_id[open_a.id]["claim_status"] is None
    assert by_id[cash_c.id]["claim_status"] is None
    assert by_id[claimed_d.id]["claim_status"] == "active"


def test_list_families_pending_cash_active_for_visitors_owner_excluded(db, test_client: TestClient):
    """An unpaid, not-yet-expired cash claim reads "active" to every
    visitor ("pending" is owner-only — the owner's view is the
    "Sponsored by me" section / wish list, and their own sponsored
    families are excluded from the list)."""
    from app.models import ClaimPaymentStatus, CommitmentType
    from tests.conftest import login_as

    fam = _eligible_family(db, "Pending Cash Family")
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, fam.id, commitment_type=CommitmentType.cash, payment_status=ClaimPaymentStatus.pending)

    # Anonymous: the family is listed, but no "pending" leakage
    data = test_client.get("/api/families").json()
    assert data["total"] == 1
    assert data["families"][0]["claim_status"] == "active"

    # Owner: their own sponsored family is not in the list at all
    login_as(test_client, "sponsor@test.com", "DonorPass1234!")
    data = test_client.get("/api/families").json()
    assert data["total"] == 0


def test_list_families_claimed_visible_to_every_visitor(db, test_client: TestClient):
    """Claimed families are in every visitor's default list — anonymous
    and other donors alike — except each claiming donor's OWN sponsored
    family, which the browse page's "Sponsored by me" section (GET
    /api/donor/claims) serves instead."""
    from tests.conftest import login_as

    own_fam = _eligible_family(db, "My Claimed Family")
    other_fam = _eligible_family(db, "Someone Else Family")
    donor_id = _make_donor_user(db, "me@test.com")
    other_donor_id = _make_donor_user(db, "other@test.com")
    _make_claim(db, donor_id, own_fam.id)
    _make_claim(db, other_donor_id, other_fam.id)

    ids = {own_fam.id, other_fam.id}

    def listed_ids() -> set[int]:
        return {f["id"] for f in test_client.get("/api/families").json()["families"]}

    assert listed_ids() == ids  # anonymous sees both sponsored families
    login_as(test_client, "me@test.com", "DonorPass1234!")
    assert listed_ids() == {other_fam.id}  # own sponsored family excluded
    login_as(test_client, "other@test.com", "DonorPass1234!")
    assert listed_ids() == {own_fam.id}  # …and vice versa


def test_list_families_claimed_flags_mixed(db, test_client: TestClient):
    """The default list mixes available and sponsored families: available
    items have claim_status null, sponsored items carry their status — a
    paid cash claim (recovery path, already matched) reads "active"."""
    from app.models import CommitmentType

    open_fam = _eligible_family(db, "Open Family")
    claimed_fam = _eligible_family(db, "Claimed Family")
    cash_fam = _eligible_family(db, "Cash Claimed Family")
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, claimed_fam.id)
    _make_claim(db, donor_id, cash_fam.id, commitment_type=CommitmentType.cash)

    data = test_client.get("/api/families").json()
    by_id = {f["id"]: f for f in data["families"]}
    assert data["total"] == 3
    assert by_id[open_fam.id]["claim_status"] is None
    assert by_id[claimed_fam.id]["claim_status"] == "active"
    assert by_id[cash_fam.id]["claim_status"] == "active"


def test_list_families_fulfilled_count_zero_without_claims(db, test_client: TestClient, family_record):
    """No fulfilled claims — fulfilled_count is 0."""
    assert test_client.get("/api/families").json()["fulfilled_count"] == 0


def test_list_families_fulfilled_count(db, test_client: TestClient, family_record):
    """fulfilled_count counts non-deleted fulfilled claims on non-deleted
    families only — active claims, soft-deleted claims, and soft-deleted
    families don't count. It ignores the list filters."""
    active_fam = _eligible_family(db, "Active Claim Family")
    fulfilled_fam = _eligible_family(db, "Fulfilled Family")
    deleted_claim_fam = _eligible_family(db, "Deleted Claim Family")
    deleted_fam = _eligible_family(db, "Deleted Family")
    deleted_fam.deleted_at = datetime.now(timezone.utc)
    db.commit()

    donor_id = _make_donor_user(db, "count@test.com")
    _make_claim(db, donor_id, active_fam.id)  # active — doesn't count
    _make_claim(db, donor_id, fulfilled_fam.id, fulfilled=True)  # counts
    _make_claim(db, donor_id, deleted_claim_fam.id, fulfilled=True, deleted=True)  # soft-deleted claim
    _make_claim(db, donor_id, deleted_fam.id, fulfilled=True)  # family is soft-deleted — doesn't count

    assert test_client.get("/api/families").json()["fulfilled_count"] == 1


def test_list_families_availability_counts(db, test_client: TestClient):
    """available_count is every in-scope family with no live claim; open_gift_count
    is the subset not locked to cash sponsorships. Claimed families (available
    or not), unreviewed families, and soft-deleted families are in neither."""
    from app.models import WishLockLevel

    for i in range(2):
        _eligible_family(db, f"Open Family {i}")
    _eligible_family(db, "Cash Only Family", cash_only=True)
    claimed_fam = _eligible_family(db, "Claimed Family")

    unreviewed = _eligible_family(db, "Unreviewed Family")
    unreviewed.wish_lock_level = WishLockLevel.referrer
    deleted = _eligible_family(db, "Deleted Family")
    deleted.deleted_at = datetime.now(timezone.utc)
    db.commit()

    donor_id = _make_donor_user(db, "avail@test.com")
    _make_claim(db, donor_id, claimed_fam.id)

    data = test_client.get("/api/families").json()
    assert data["in_scope_count"] == 4  # open + cash-only + claimed (not unreviewed/deleted)
    assert data["available_count"] == 3  # the two open families + the cash-only one
    assert data["open_gift_count"] == 2


def test_list_families_availability_counts_at_season_boundaries(db, test_client: TestClient):
    """The two available_count == 0 states are distinct: in_scope_count == 0
    means nothing has been reviewed yet (the season hasn't started — the browse
    page must not read it as "all sponsored"); available_count == 0 with a
    nonzero in_scope_count is the genuine end of the season."""
    from app.models import WishLockLevel

    # Nothing reviewed yet: no in-scope families at all.
    unreviewed = _eligible_family(db, "Unreviewed Family")
    unreviewed.wish_lock_level = WishLockLevel.referrer
    db.commit()

    data = test_client.get("/api/families").json()
    assert data["in_scope_count"] == 0
    assert data["available_count"] == 0
    assert data["open_gift_count"] == 0

    # Every in-scope family sponsored: available drops to 0, in_scope stays.
    fam_a = _eligible_family(db, "Sponsored A")
    fam_b = _eligible_family(db, "Sponsored B")
    donor_id = _make_donor_user(db, "sponsor-all@test.com")
    _make_claim(db, donor_id, fam_a.id)
    _make_claim(db, donor_id, fam_b.id)

    data = test_client.get("/api/families").json()
    assert data["in_scope_count"] == 2
    assert data["available_count"] == 0
    assert data["open_gift_count"] == 0


def test_list_families_availability_counts_are_global(db, test_client: TestClient):
    """Both counts describe the season rather than the page on screen: list
    filters don't touch them, and neither does the viewer's own-claim
    exclusion (the claim removes the family from the list, not from the
    counts)."""
    from tests.conftest import login_as

    open_fam = _eligible_family(db, "Open Family")
    _eligible_family(db, "Cash Only Family", cash_only=True)

    # No eligible family here has people, so a min-person-count of 1 empties
    # the list while the season is unchanged.
    data = test_client.get("/api/families?min_person_count=1").json()
    assert data["total"] == 0
    assert data["available_count"] == 2
    assert data["open_gift_count"] == 1

    # The claiming donor sponsors the only gift-eligible family: the browse
    # page's end-of-season banner is the cash-only tier for them too.
    donor_id = _make_donor_user(db, "sponsor@test.com")
    _make_claim(db, donor_id, open_fam.id)

    login_as(test_client, "sponsor@test.com", "DonorPass1234!")
    data = test_client.get("/api/families").json()
    assert data["total"] == 1  # the cash-only family only
    assert data["available_count"] == 1
    assert data["open_gift_count"] == 0
