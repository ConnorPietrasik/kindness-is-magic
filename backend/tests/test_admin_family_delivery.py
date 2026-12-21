"""Tests for admin family delivery assignment."""

import logging

import pytest
from app.models import UserRole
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
def assignee_user_factory(db):
    """Create an active user of any role for assignment tests."""
    from app.auth import get_password_hash
    from app.models import User

    def _make(role: UserRole):
        user = User(
            email=f"{role.value}@assignee.test.com",
            hashed_password=get_password_hash("AssPass1234!"),
            role=role,
            display_name=None,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user

    return _make


@pytest.fixture()
def ineligible_user(db):
    """Create a donor user — a role that cannot be a delivery person."""
    from app.models import User
    from app.auth import get_password_hash

    user = User(
        email="donor@test.com",
        hashed_password=get_password_hash("DonPass1234!"),
        role=UserRole.donor,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def family_for_delivery(db, referrer_record):
    """Create a family with no delivery person assigned."""
    from app.models import FamilyVerificationStatus

    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Delivery Test Family",
        family_wish="A blanket",
        contact_name="Test Contact",
        phone_number="555-400-0001",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)
    return fam


# Admin assign / unassign delivery person


def test_admin_assign_delivery_user(test_client, admin_user, family_for_delivery, delivery_user, db):
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    # Re-read to confirm it was persisted
    resp = test_client.get(f"/api/admin/families/{family_for_delivery.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["delivery_user_id"] == delivery_user.id
    assert data["delivery_user_name"] is not None


def test_admin_assign_delivery_via_patch(test_client, admin_user, family_for_delivery, delivery_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.patch(
        f"/api/admin/families/{family_for_delivery.id}",
        json={"delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["delivery_user_id"] == delivery_user.id
    assert data["delivery_user_name"] is not None


def test_admin_unassign_delivery_user(test_client, admin_user, family_for_delivery, delivery_user, db):
    # First assign
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.patch(
        f"/api/admin/families/{family_for_delivery.id}",
        json={"delivery_user_id": 0},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["delivery_user_id"] is None
    assert data["delivery_user_name"] is None


def test_admin_assign_delivery_user_junk_type_422(test_client, admin_user, family_for_delivery):
    """Non-integer junk (strings, booleans) is rejected with 422."""
    login_as(test_client, "admin@test.com", "AdminPass123!")
    for junk in ("1", True):
        resp = test_client.patch(
            f"/api/admin/families/{family_for_delivery.id}",
            json={"delivery_user_id": junk},
        )
        assert resp.status_code == 422


@pytest.mark.parametrize("role", [UserRole.admin, UserRole.referrer, UserRole.purchaser, UserRole.delivery])
def test_admin_assign_via_patch_allows_each_eligible_role(test_client, admin_user, family_for_delivery, assignee_user_factory, role):
    assignee = assignee_user_factory(role)
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.patch(
        f"/api/admin/families/{family_for_delivery.id}",
        json={"delivery_user_id": assignee.id},
    )
    assert resp.status_code == 200
    assert resp.json()["delivery_user_id"] == assignee.id


@pytest.mark.parametrize("role", [UserRole.family, UserRole.donor])
def test_admin_assign_ineligible_role_returns_422(test_client, admin_user, family_for_delivery, assignee_user_factory, role):
    assignee = assignee_user_factory(role)
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.patch(
        f"/api/admin/families/{family_for_delivery.id}",
        json={"delivery_user_id": assignee.id},
    )
    assert resp.status_code == 422


def test_admin_assign_deleted_delivery_user_returns_422(test_client, admin_user, family_for_delivery, delivery_user, db):
    from datetime import datetime, timezone

    delivery_user.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.patch(
        f"/api/admin/families/{family_for_delivery.id}",
        json={"delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 422


# Bulk assign / unassign delivery person


@pytest.fixture()
def families_for_batch(db, referrer_record):
    """Three unassigned, verified families for the bulk endpoint."""
    from app.models import FamilyVerificationStatus

    families = []
    for i in range(3):
        families.append(
            make_family(
                db,
                referrer_id=referrer_record.id,
                family_name=f"Batch Family {i}",
                family_wish="A blanket",
                contact_name="Test Contact",
                phone_number=f"555-400-100{i}",
                verification_status=FamilyVerificationStatus.verified,
            )
        )
    db.commit()
    for fam in families:
        db.refresh(fam)
    return families


def test_batch_assign_delivery(test_client, admin_user, families_for_batch, delivery_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [f.id for f in families_for_batch], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 200
    assert resp.json() == {"assigned_count": 3}

    for fam in families_for_batch:
        detail = test_client.get(f"/api/admin/families/{fam.id}")
        assert detail.json()["delivery_user_id"] == delivery_user.id


def test_batch_unassign_delivery(test_client, admin_user, families_for_batch, delivery_user, db):
    for fam in families_for_batch:
        fam.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [f.id for f in families_for_batch], "delivery_user_id": 0},
    )
    assert resp.status_code == 200
    assert resp.json() == {"assigned_count": 3}

    for fam in families_for_batch:
        detail = test_client.get(f"/api/admin/families/{fam.id}")
        assert detail.json()["delivery_user_id"] is None


def test_batch_assign_dedupes_repeated_ids(test_client, admin_user, families_for_batch, delivery_user):
    fam = families_for_batch[0]
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [fam.id, fam.id, fam.id], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 200
    assert resp.json() == {"assigned_count": 1}


def test_batch_assign_rejects_unknown_id_and_writes_nothing(test_client, admin_user, families_for_batch, delivery_user):
    """Fail-fast: one bad id aborts the whole batch, leaving no partial assignment."""
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [families_for_batch[0].id, 999_999], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 400

    detail = test_client.get(f"/api/admin/families/{families_for_batch[0].id}")
    assert detail.json()["delivery_user_id"] is None


def test_batch_assign_rejects_deleted_family(test_client, admin_user, families_for_batch, delivery_user, db):
    from datetime import datetime, timezone

    deleted = families_for_batch[0]
    deleted.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [deleted.id], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 400


def test_batch_assign_empty_family_ids_422(test_client, admin_user, delivery_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 422


@pytest.mark.parametrize("role", [UserRole.admin, UserRole.referrer, UserRole.purchaser, UserRole.delivery])
def test_batch_assign_allows_each_eligible_role(test_client, admin_user, families_for_batch, assignee_user_factory, role):
    assignee = assignee_user_factory(role)
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [families_for_batch[0].id], "delivery_user_id": assignee.id},
    )
    assert resp.status_code == 200
    assert resp.json() == {"assigned_count": 1}


def test_batch_assign_ineligible_user_returns_422(test_client, admin_user, families_for_batch, ineligible_user):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [families_for_batch[0].id], "delivery_user_id": ineligible_user.id},
    )
    assert resp.status_code == 422


def test_batch_assign_deleted_delivery_user_returns_422(test_client, admin_user, families_for_batch, delivery_user, db):
    from datetime import datetime, timezone

    delivery_user.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [families_for_batch[0].id], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 422


def test_batch_assign_counts_already_assigned_families(test_client, admin_user, families_for_batch, delivery_user, db):
    """A no-op re-assignment still counts — the audit log skips it, the count doesn't."""
    families_for_batch[0].delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.post(
        "/api/admin/families/batch-assign-delivery",
        json={"family_ids": [f.id for f in families_for_batch], "delivery_user_id": delivery_user.id},
    )
    assert resp.status_code == 200
    assert resp.json() == {"assigned_count": 3}


# Audit log — event="family_delivery_assigned" from both write paths


def _delivery_events(caplog):
    """Return (family_id, from_delivery_user, to_delivery_user) tuples from caplog records."""
    return [
        (record.family_id, record.from_delivery_user, record.to_delivery_user)
        for record in caplog.records
        if getattr(record, "event", None) == "family_delivery_assigned"
    ]


def test_patch_assign_logs_transition(test_client, admin_user, family_for_delivery, delivery_user, caplog):
    login_as(test_client, "admin@test.com", "AdminPass123!")

    with caplog.at_level(logging.INFO, logger="app.admin_families"):
        resp = test_client.patch(f"/api/admin/families/{family_for_delivery.id}", json={"delivery_user_id": delivery_user.id})
    assert resp.status_code == 200
    assert _delivery_events(caplog) == [(family_for_delivery.id, None, delivery_user.id)]


def test_patch_clear_logs_transition_to_none(test_client, admin_user, family_for_delivery, delivery_user, db, caplog):
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")

    with caplog.at_level(logging.INFO, logger="app.admin_families"):
        resp = test_client.patch(f"/api/admin/families/{family_for_delivery.id}", json={"delivery_user_id": 0})
    assert resp.status_code == 200
    assert _delivery_events(caplog) == [(family_for_delivery.id, delivery_user.id, None)]


def test_patch_noop_logs_no_line(test_client, admin_user, family_for_delivery, delivery_user, db, caplog):
    """Re-sending the current assignee, or a patch that omits the field, logs nothing."""
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")

    with caplog.at_level(logging.INFO, logger="app.admin_families"):
        resp = test_client.patch(f"/api/admin/families/{family_for_delivery.id}", json={"delivery_user_id": delivery_user.id})
        resp2 = test_client.patch(f"/api/admin/families/{family_for_delivery.id}", json={"bio": "Hello"})
    assert resp.status_code == 200
    assert resp2.status_code == 200
    assert _delivery_events(caplog) == []


def test_batch_logs_one_line_per_changed_family(test_client, admin_user, families_for_batch, delivery_user, db, caplog):
    families_for_batch[0].delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")

    with caplog.at_level(logging.INFO, logger="app.admin_families"):
        resp = test_client.post(
            "/api/admin/families/batch-assign-delivery",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_user_id": delivery_user.id},
        )
    assert resp.status_code == 200
    # The already-assigned family is a no-op — only the two changes log
    assert _delivery_events(caplog) == [
        (families_for_batch[1].id, None, delivery_user.id),
        (families_for_batch[2].id, None, delivery_user.id),
    ]


def test_batch_unassign_logs_previous_assignee(test_client, admin_user, families_for_batch, delivery_user, db, caplog):
    for fam in families_for_batch:
        fam.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")

    with caplog.at_level(logging.INFO, logger="app.admin_families"):
        resp = test_client.post(
            "/api/admin/families/batch-assign-delivery",
            json={"family_ids": [f.id for f in families_for_batch], "delivery_user_id": 0},
        )
    assert resp.status_code == 200
    assert _delivery_events(caplog) == [(f.id, delivery_user.id, None) for f in families_for_batch]


# Family detail / summary includes delivery fields


def test_family_detail_includes_delivery_fields(test_client, admin_user, family_for_delivery, delivery_user, db):
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get(f"/api/admin/families/{family_for_delivery.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert "delivery_user_id" in data
    assert data["delivery_user_id"] == delivery_user.id
    assert "delivery_user_name" in data
    assert data["delivery_user_name"] is not None


def test_family_list_includes_delivery_fields(test_client, admin_user, family_for_delivery, delivery_user, db):
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families")
    assert resp.status_code == 200
    data = resp.json()
    families = data["families"]
    matched = [f for f in families if f["id"] == family_for_delivery.id]
    assert len(matched) == 1
    fam = matched[0]
    assert fam["delivery_user_id"] == delivery_user.id
    assert fam["delivery_user_name"] is not None


def test_family_detail_null_delivery_when_unassigned(test_client, admin_user, family_for_delivery):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get(f"/api/admin/families/{family_for_delivery.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["delivery_user_id"] is None
    assert data["delivery_user_name"] is None


# Soft-delete delivery user unassigns families


def test_soft_delete_delivery_user_unassigns_families(test_client, admin_user, family_for_delivery, delivery_user, db):
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.delete(f"/api/admin/users/{delivery_user.id}")
    assert resp.status_code == 204

    # Verify family is unassigned
    resp = test_client.get(f"/api/admin/families/{family_for_delivery.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["delivery_user_id"] is None


def test_soft_delete_delivery_user_logs_family_delivery_audit(test_client, admin_user, family_for_delivery, delivery_user, db, caplog):
    """The bulk clear on user delete must not break the audit trail — one line per cleared family."""
    family_for_delivery.delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    with caplog.at_level(logging.INFO, logger="app.admin_users"):
        resp = test_client.delete(f"/api/admin/users/{delivery_user.id}")
    assert resp.status_code == 204

    events = [
        (record.family_id, record.from_delivery_user, record.to_delivery_user, record.reason)
        for record in caplog.records
        if getattr(record, "event", None) == "family_delivery_assigned"
    ]
    assert events == [(family_for_delivery.id, delivery_user.id, None, "user_deleted")]


def test_soft_delete_referrer_logs_cleared_family_delivery_audit(test_client, admin_user, referrer_record, db, caplog):
    """The referrer cascade clears the same FK through its user accounts — one line per cleared family."""
    from app.auth import get_password_hash
    from app.models import User, UserRole

    driver = User(
        email="cascade-delivery@test.com",
        hashed_password=get_password_hash("DelPass1234!"),
        role=UserRole.delivery,
        referrer_id=referrer_record.id,
        display_name=None,
    )
    db.add(driver)
    db.commit()
    db.refresh(driver)

    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Cascade Family",
        family_wish="A coat",
        contact_name="Test Contact",
        phone_number="555-400-2001",
        delivery_user_id=driver.id,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    login_as(test_client, "admin@test.com", "AdminPass123!")
    with caplog.at_level(logging.INFO, logger="app.admin_referrers"):
        resp = test_client.delete(f"/api/admin/referrers/{referrer_record.id}")
    assert resp.status_code == 204

    events = [
        (record.family_id, record.from_delivery_user, record.to_delivery_user, record.reason)
        for record in caplog.records
        if getattr(record, "event", None) == "family_delivery_assigned"
    ]
    assert events == [(fam.id, driver.id, None, "referrer_deleted")]


def test_list_sends_delivery_user_id_regardless_of_columns(test_client, admin_user, families_for_batch, delivery_user, db):
    """The bulk overwrite confirm counts assignees off list rows, so the column filter can't hide it."""
    families_for_batch[0].delivery_user_id = delivery_user.id
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families?columns=id,family_name")
    assert resp.status_code == 200
    row = next(f for f in resp.json()["families"] if f["id"] == families_for_batch[0].id)
    assert row["delivery_user_id"] == delivery_user.id
    # The display name stays conditional on the column being requested
    assert "delivery_user_name" not in row


# Soft-deleting a user unassigns their wishes


def test_soft_delete_user_unassigns_wishes(test_client, admin_user, family_for_delivery, ineligible_user, db):
    from app.models import Person, PersonRole, Wish, WishType

    # Create a person with wishes
    person = Person(family_id=family_for_delivery.id, given_name="Test Person", age=8, role=PersonRole.son)
    db.add(person)
    db.flush()

    w1 = Wish(person_id=person.id, type=WishType.practical, description="Backpack", assigned_to_id=ineligible_user.id)
    w2 = Wish(person_id=person.id, type=WishType.fun, description="Doll", assigned_to_id=ineligible_user.id)
    db.add_all([w1, w2])
    db.commit()
    db.refresh(w1)
    db.refresh(w2)

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.delete(f"/api/admin/users/{ineligible_user.id}")
    assert resp.status_code == 204

    # Verify wishes are unassigned
    w1_fresh = db.query(Wish).filter(Wish.id == w1.id).first()
    w2_fresh = db.query(Wish).filter(Wish.id == w2.id).first()
    assert w1_fresh.assigned_to_id is None
    assert w2_fresh.assigned_to_id is None


# Admin list filter / sort by delivery person


def _delivery_person(db, email, display_name):
    from app.auth import get_password_hash
    from app.models import User, UserRole

    user = User(
        email=email,
        hashed_password=get_password_hash("DelPass1234!"),
        role=UserRole.delivery,
        display_name=display_name,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _person_filter_family(db, name, delivery_user_id):
    from app.models import FamilyVerificationStatus

    fam = make_family(
        db,
        family_wish="A blanket",
        family_name=name,
        contact_name="Filter Contact",
        phone_number="555-400-3001",
        verification_status=FamilyVerificationStatus.verified,
        delivery_user_id=delivery_user_id,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)
    return fam


def test_list_filter_assigned_and_unassigned(test_client, admin_user, db):
    amy = _delivery_person(db, "amy.driver@test.com", "Amy Driver")
    zoe = _delivery_person(db, "zoe.driver@test.com", "Zoe Driver")
    _person_filter_family(db, "PersonFilter Amy Family", amy.id)
    _person_filter_family(db, "PersonFilter Zoe Family", zoe.id)
    _person_filter_family(db, "PersonFilter Plain Family", None)

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families", params={"search_name": "PersonFilter", "delivery_person": "assigned"})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 2

    resp = test_client.get("/api/admin/families", params={"search_name": "PersonFilter", "delivery_person": "unassigned"})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 1
    assert resp.json()["families"][0]["family_name"] == "PersonFilter Plain Family"

    resp = test_client.get("/api/admin/families", params={"search_name": "PersonFilter"})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 3


def test_list_filter_by_specific_person(test_client, admin_user, db):
    amy = _delivery_person(db, "specific.amy@test.com", "Specific Amy")
    zoe = _delivery_person(db, "specific.zoe@test.com", "Specific Zoe")
    _person_filter_family(db, "SpecificFilter Amy Family", amy.id)
    _person_filter_family(db, "SpecificFilter Zoe Family", zoe.id)

    login_as(test_client, "admin@test.com", "AdminPass123!")
    for person, name in ((amy, "SpecificFilter Amy Family"), (zoe, "SpecificFilter Zoe Family")):
        resp = test_client.get("/api/admin/families", params={"search_name": "SpecificFilter", "delivery_person": person.id})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == name

    resp = test_client.get("/api/admin/families", params={"search_name": "SpecificFilter", "delivery_person": 999_999})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 0


@pytest.mark.parametrize("value", ["curbside", "7x", "ASSIGNED"])
def test_list_filter_invalid_delivery_person_422(test_client, admin_user, value):
    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families", params={"delivery_person": value})
    assert resp.status_code == 422, resp.json()


def test_deleted_list_supports_delivery_person_filter(test_client, admin_user, db):
    from datetime import datetime, timezone

    amy = _delivery_person(db, "deleted.amy@test.com", "Deleted Amy")
    assigned = _person_filter_family(db, "DeletedPerson Assigned Family", amy.id)
    plain = _person_filter_family(db, "DeletedPerson Plain Family", None)
    for fam in (assigned, plain):
        fam.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedPerson", "delivery_person": "assigned"})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 1
    assert resp.json()["families"][0]["family_name"] == "DeletedPerson Assigned Family"

    resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedPerson", "delivery_person": "unassigned"})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 1
    assert resp.json()["families"][0]["family_name"] == "DeletedPerson Plain Family"


def test_deleted_list_filter_by_specific_person(test_client, admin_user, db):
    from datetime import datetime, timezone

    amy = _delivery_person(db, "deleted.specific.amy@test.com", "Deleted Specific Amy")
    zoe = _delivery_person(db, "deleted.specific.zoe@test.com", "Deleted Specific Zoe")
    amy_fam = _person_filter_family(db, "DeletedSpecific Amy Family", amy.id)
    zoe_fam = _person_filter_family(db, "DeletedSpecific Zoe Family", zoe.id)
    for fam in (amy_fam, zoe_fam):
        fam.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    for person, name in ((amy, "DeletedSpecific Amy Family"), (zoe, "DeletedSpecific Zoe Family")):
        resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedSpecific", "delivery_person": person.id})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["total"] == 1
        assert resp.json()["families"][0]["family_name"] == name

    resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedSpecific", "delivery_person": 999_999})
    assert resp.status_code == 200, resp.json()
    assert resp.json()["total"] == 0


def test_deleted_list_sort_by_delivery_user_name(test_client, admin_user, db):
    from datetime import datetime, timezone

    amy = _delivery_person(db, "deleted.sort.amy@test.com", "Amy Driver")
    zoe = _delivery_person(db, "deleted.sort.zoe@test.com", "Zoe Driver")
    families = [
        _person_filter_family(db, "DeletedSort Zoe Family", zoe.id),
        _person_filter_family(db, "DeletedSort Amy Family", amy.id),
        _person_filter_family(db, "DeletedSort Plain Family", None),
    ]
    for fam in families:
        fam.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedSort", "sort": "delivery_user_name"})
    assert resp.status_code == 200, resp.json()
    assert [f["family_name"] for f in resp.json()["families"]] == [
        "DeletedSort Amy Family",
        "DeletedSort Zoe Family",
        "DeletedSort Plain Family",
    ]

    resp = test_client.get("/api/admin/families/deleted", params={"search_name": "DeletedSort", "sort": "-delivery_user_name"})
    assert resp.status_code == 200, resp.json()
    assert [f["family_name"] for f in resp.json()["families"]] == [
        "DeletedSort Plain Family",
        "DeletedSort Zoe Family",
        "DeletedSort Amy Family",
    ]


def test_list_sort_by_delivery_user_name(test_client, admin_user, db):
    amy = _delivery_person(db, "sort.amy@test.com", "Amy Driver")
    zoe = _delivery_person(db, "sort.zoe@test.com", "Zoe Driver")
    _person_filter_family(db, "SortPerson Zoe Family", zoe.id)
    _person_filter_family(db, "SortPerson Amy Family", amy.id)
    _person_filter_family(db, "SortPerson Plain Family", None)

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families", params={"search_name": "SortPerson", "sort": "delivery_user_name"})
    assert resp.status_code == 200, resp.json()
    assert [f["family_name"] for f in resp.json()["families"]] == [
        "SortPerson Amy Family",
        "SortPerson Zoe Family",
        "SortPerson Plain Family",
    ]

    resp = test_client.get("/api/admin/families", params={"search_name": "SortPerson", "sort": "-delivery_user_name"})
    assert resp.status_code == 200, resp.json()
    assert [f["family_name"] for f in resp.json()["families"]] == [
        "SortPerson Plain Family",
        "SortPerson Zoe Family",
        "SortPerson Amy Family",
    ]


def test_list_sort_deleted_delivery_user_as_unassigned(test_client, admin_user, db):
    from datetime import datetime, timezone

    amy = _delivery_person(db, "sortdeleted.amy@test.com", "Amy Driver")
    zoe = _delivery_person(db, "sortdeleted.zoe@test.com", "Zoe Driver")
    _person_filter_family(db, "SortDeleted Amy Family", amy.id)
    _person_filter_family(db, "SortDeleted Zoe Family", zoe.id)
    amy.deleted_at = datetime.now(timezone.utc)
    db.commit()

    login_as(test_client, "admin@test.com", "AdminPass123!")
    resp = test_client.get("/api/admin/families", params={"search_name": "SortDeleted", "sort": "delivery_user_name"})
    assert resp.status_code == 200, resp.json()
    assert [f["family_name"] for f in resp.json()["families"]] == ["SortDeleted Zoe Family", "SortDeleted Amy Family"]
