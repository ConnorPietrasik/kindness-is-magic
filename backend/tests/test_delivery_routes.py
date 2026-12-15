"""Tests for delivery person self-service routes."""

import pytest
from tests.conftest import login_as, make_family


@pytest.fixture()
def delivery_user(db):
    """Create a delivery-role User."""
    from app.models import User, UserRole
    from app.auth import get_password_hash

    user = User(
        email="delivery@test.com",
        hashed_password=get_password_hash("DelPass1234!"),
        role=UserRole.delivery,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def delivery_assigned_families(db, delivery_user, referrer_record):
    """Create families assigned to a delivery person."""
    from app.models import FamilyVerificationStatus, Person, PersonRole, Wish, WishType

    fam1 = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Delivery Family A",
        family_wish="Warm blankets",
        contact_name="Contact A",
        phone_number="555-300-0001",
        address="100 Elm St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    fam2 = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Delivery Family B",
        family_wish="New shoes",
        contact_name="Contact B",
        phone_number="555-300-0002",
        address="200 Pine St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    # Family not assigned to this delivery person
    fam3 = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Other Family",
        family_wish="A toy",
        contact_name="Contact C",
        phone_number="555-300-0003",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=None,
    )
    db.add_all([fam1, fam2, fam3])
    db.commit()
    db.refresh(fam1)
    db.refresh(fam2)
    db.refresh(fam3)

    # Add people to fam1
    p1 = Person(family_id=fam1.id, given_name="Alice", age=8, role=PersonRole.son)
    db.add(p1)
    db.flush()
    db.add_all(
        [
            Wish(person_id=p1.id, type=WishType.practical, description="Backpack"),
            Wish(person_id=p1.id, type=WishType.fun, description="Doll"),
        ]
    )
    db.commit()

    # Add people to fam2
    p2 = Person(family_id=fam2.id, given_name="Bob", age=12, role=PersonRole.son)
    db.add(p2)
    db.flush()
    db.add_all(
        [
            Wish(person_id=p2.id, type=WishType.practical, description="Tennis shoes"),
            Wish(person_id=p2.id, type=WishType.fun, description="Board game"),
        ]
    )
    db.commit()

    return {"fam1": fam1, "fam2": fam2, "fam3": fam3}


# ---------------------------------------------------------------------------
# GET /api/delivery/families
# ---------------------------------------------------------------------------


def test_delivery_list_families_returns_assigned_only(test_client, delivery_user, delivery_assigned_families):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) == 2
    names = {f["family_name"] for f in data}
    assert "Delivery Family A" in names
    assert "Delivery Family B" in names
    assert "Other Family" not in names


def test_delivery_list_families_returns_empty_when_none_assigned(test_client, delivery_user):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    assert resp.json() == []


def test_delivery_list_families_excludes_soft_deleted(test_client, delivery_user, delivery_assigned_families, db):
    from datetime import datetime, timezone

    fam1 = delivery_assigned_families["fam1"]
    fam1.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    data = resp.json()
    names = {f["family_name"] for f in data}
    assert "Delivery Family A" not in names


def test_delivery_list_families_returns_403_for_non_delivery(test_client, admin_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 403


def test_delivery_list_families_includes_person_count(test_client, delivery_user, delivery_assigned_families):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    data = resp.json()
    for fam in data:
        assert "person_count" in fam
        assert isinstance(fam["person_count"], int)
        assert "display_id" in fam
        assert "address" in fam
        assert "phone_number" in fam
        assert "contact_name" in fam


# ---------------------------------------------------------------------------
# GET /api/delivery/packing-slips
# ---------------------------------------------------------------------------


def test_delivery_packing_slips_returns_assigned_families(test_client, delivery_user, delivery_assigned_families):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) == 2
    ids = {s["id"] for s in data}
    assert delivery_assigned_families["fam1"].id in ids
    assert delivery_assigned_families["fam2"].id in ids


def test_delivery_packing_slips_returns_empty_when_none_assigned(test_client, delivery_user):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    assert resp.json() == []


def test_delivery_packing_slips_excludes_soft_deleted(test_client, delivery_user, delivery_assigned_families, db):
    from datetime import datetime, timezone

    fam1 = delivery_assigned_families["fam1"]
    fam1.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()
    ids = {s["id"] for s in data}
    assert delivery_assigned_families["fam1"].id not in ids


def test_delivery_packing_slips_returns_403_for_non_delivery(test_client, admin_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 403


def test_delivery_packing_slips_includes_people_and_wishes(test_client, delivery_user, delivery_assigned_families):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()
    for slip in data:
        assert "display_id" in slip
        assert "family_wish" in slip
        assert "people" in slip
        for person in slip["people"]:
            assert "given_name" in person
            assert "age" in person
            assert "wishes" in person


def test_delivery_packing_slips_no_family_pii(test_client, delivery_user, delivery_assigned_families):
    """Packing slips should not expose family_name or contact_name."""
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()
    for slip in data:
        assert "family_name" not in slip
        assert "contact_name" not in slip
        assert "address" not in slip


def test_delivery_packing_slips_display_ids_exact_values(test_client, delivery_user, delivery_assigned_families, referrer_record, db):
    """Family display_ids are flat {ref}-{pos}; person display_ids reset per family."""
    from app.models import Person, PersonRole

    fam1 = delivery_assigned_families["fam1"]
    fam2 = delivery_assigned_families["fam2"]
    # Give fam1 a second person so the per-family reset is observable
    dana = Person(family_id=fam1.id, given_name="Dana", age=9, role=PersonRole.son)
    db.add(dana)
    db.commit()

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()

    by_id = {slip["id"]: slip for slip in data}
    assert by_id[fam1.id]["display_id"] == f"{referrer_record.id}-1"
    assert by_id[fam2.id]["display_id"] == f"{referrer_record.id}-2"

    fam1_people = {p["given_name"]: p["display_id"] for p in by_id[fam1.id]["people"]}
    fam2_people = {p["given_name"]: p["display_id"] for p in by_id[fam2.id]["people"]}
    assert fam1_people == {"Alice": "1", "Dana": "2"}
    # Bob restarts at 1 in his own family, not a global "3"
    assert fam2_people == {"Bob": "1"}


def test_delivery_packing_slips_deleted_person_does_not_consume_number(test_client, delivery_user, delivery_assigned_families, db):
    """Soft-deleted people don't consume enumeration numbers."""
    from datetime import datetime, timezone

    from app.models import Person, PersonRole

    fam1 = delivery_assigned_families["fam1"]
    eve = Person(family_id=fam1.id, given_name="Eve", age=5, role=PersonRole.son)
    frank = Person(family_id=fam1.id, given_name="Frank", age=7, role=PersonRole.son)
    grace = Person(family_id=fam1.id, given_name="Grace", age=6, role=PersonRole.son)
    db.add_all([eve, frank, grace])
    db.commit()
    # Soft-delete the second person by id (Eve)
    eve.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()

    by_id = {slip["id"]: slip for slip in data}
    fam1_people = {p["given_name"]: p["display_id"] for p in by_id[fam1.id]["people"]}
    # Alice stays 1; Frank and Grace renumber to 2 and 3 (Eve doesn't consume a number)
    assert fam1_people == {"Alice": "1", "Frank": "2", "Grace": "3"}


def test_delivery_packing_slips_grouped_by_referrer(test_client, delivery_user, delivery_assigned_families, db):
    """Slips are grouped by referrer (unassigned first), not by family id.

    The higher-referrer family is created first, so an id-ordered sheet would
    list it before the primary referrer's families.
    """
    from app.models import FamilyVerificationStatus, Referrer, ReferrerApprovalStatus

    other = Referrer(
        name="Second Delivery Referrer",
        family_limit=10,
        phone_number="555-301-0001",
        family_invite_code="KFI-DELIV2",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(other)
    db.commit()
    db.refresh(other)

    unassigned = make_family(
        db,
        referrer_id=None,
        family_name="Delivery No Referrer",
        family_wish="A hat",
        contact_name="Contact D",
        phone_number="555-301-0002",
        address="300 Oak St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    other_fam = make_family(
        db,
        referrer_id=other.id,
        family_name="Delivery Other Referrer",
        family_wish="A scarf",
        contact_name="Contact E",
        phone_number="555-301-0003",
        address="400 Cedar St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    db.commit()
    db.refresh(unassigned)
    db.refresh(other_fam)

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/packing-slips")
    assert resp.status_code == 200
    data = resp.json()

    fam1 = delivery_assigned_families["fam1"]
    fam2 = delivery_assigned_families["fam2"]
    assert [slip["id"] for slip in data] == [unassigned.id, fam1.id, fam2.id, other_fam.id]


def test_delivery_list_families_grouped_by_referrer(test_client, delivery_user, delivery_assigned_families, db):
    """The assigned-families list (which the delivery slips print) groups by referrer.

    The unassigned family is created last, so it would sit last under id order.
    """
    from app.models import FamilyVerificationStatus, Referrer, ReferrerApprovalStatus

    other = Referrer(
        name="Third Delivery Referrer",
        family_limit=10,
        phone_number="555-302-0001",
        family_invite_code="KFI-DELIV3",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(other)
    db.commit()
    db.refresh(other)

    unassigned = make_family(
        db,
        referrer_id=None,
        family_name="List No Referrer",
        family_wish="A hat",
        contact_name="Contact F",
        phone_number="555-302-0002",
        address="500 Elm St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    other_fam = make_family(
        db,
        referrer_id=other.id,
        family_name="List Other Referrer",
        family_wish="A scarf",
        contact_name="Contact G",
        phone_number="555-302-0003",
        address="600 Pine St",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user.id,
    )
    db.commit()
    db.refresh(unassigned)
    db.refresh(other_fam)

    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    data = resp.json()

    fam1 = delivery_assigned_families["fam1"]
    fam2 = delivery_assigned_families["fam2"]
    assert [fam["id"] for fam in data] == [unassigned.id, fam1.id, fam2.id, other_fam.id]
