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


# GET /api/delivery/families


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


def test_delivery_list_families_returns_assigned_only_for_purchaser(test_client, db, referrer_record):
    from app.auth import get_password_hash
    from app.models import FamilyVerificationStatus, User, UserRole

    purchaser = User(
        email="purchaser-delivery@test.com",
        hashed_password=get_password_hash("PurPass1234!"),
        role=UserRole.purchaser,
        display_name=None,
    )
    db.add(purchaser)
    db.commit()
    db.refresh(purchaser)

    assigned = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Purchaser Delivery Family",
        family_wish="A blanket",
        contact_name="Contact P",
        phone_number="555-300-0010",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=purchaser.id,
    )
    other = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Purchaser Other Family",
        family_wish="A toy",
        contact_name="Contact Q",
        phone_number="555-300-0011",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=None,
    )
    db.add_all([assigned, other])
    db.commit()

    login_as(test_client, "purchaser-delivery@test.com", "PurPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    assert [f["family_name"] for f in resp.json()] == ["Purchaser Delivery Family"]


def test_delivery_list_families_returns_assigned_only_for_admin(test_client, admin_user, db, referrer_record):
    from app.models import FamilyVerificationStatus

    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Admin Delivery Family",
        family_wish="A blanket",
        contact_name="Contact A",
        phone_number="555-300-0012",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=admin_user.id,
    )
    db.add(fam)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    assert [f["family_name"] for f in resp.json()] == ["Admin Delivery Family"]


def test_delivery_list_families_returns_403_for_referrer(test_client, referrer_user, db, referrer_record):
    """Referrers may be assigned as delivery persons but get no delivery self-service."""
    from app.models import FamilyVerificationStatus

    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Referrer Delivery Family",
        family_wish="A blanket",
        contact_name="Contact R",
        phone_number="555-300-0013",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=referrer_user.id,
    )
    db.add(fam)
    db.commit()

    login_as(test_client, "referrer@test.com", "RefPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 403


def test_delivery_list_families_returns_403_for_family(test_client, family_user):
    login_as(test_client, "family@test.com", "FamPass1234!")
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
        assert "gift_count" in fam
        assert isinstance(fam["gift_count"], int)
        assert "display_id" in fam
        assert "address" in fam
        assert "phone_number" in fam
        assert "contact_name" in fam


def test_delivery_list_families_includes_gift_count(test_client, delivery_user, delivery_assigned_families):
    login_as(test_client, "delivery@test.com", "DelPass1234!")
    resp = test_client.get("/api/delivery/families")
    assert resp.status_code == 200
    data = resp.json()
    # Each fixture family: one person with 2 wishes + the family wish.
    assert {fam["id"]: fam["gift_count"] for fam in data} == {
        delivery_assigned_families["fam1"].id: 3,
        delivery_assigned_families["fam2"].id: 3,
    }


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
