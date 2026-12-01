"""Tests for the admin-only wish ``shoppable`` marker ("cleared to shop").

Covers the admin surface (update / detail / list + filter + sort), the
non-visibility in purchaser/referrer/family/donor responses, and the
cash-only invariant: the flip edge auto-marks a family's active wishes,
unlocking clears nothing, and wishes born on a cash-only family are
born shoppable.
"""

from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import (
    Family,
    FamilyVerificationStatus,
    Person,
    PersonRole,
    User,
    Wish,
    WishLockLevel,
    WishType,
)
from tests.conftest import login_as, make_family

ADMIN_EMAIL = "admin@test.com"
ADMIN_PASSWORD = "AdminPass123!"
ROLE_PASSWORD = "RolePass1234!"


def _admin_login(client: TestClient) -> dict:
    return login_as(client, ADMIN_EMAIL, ADMIN_PASSWORD)


def _set_cash_only(client: TestClient, fam: Family, value: bool) -> None:
    resp = client.patch(f"/api/admin/families/{fam.id}", json={"cash_only": value})
    assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.json()}"
    assert resp.json()["cash_only"] is value


def _family_with_person(db: Session, name: str, **kwargs) -> tuple[Family, Person, list[Wish], Wish]:
    """A family (with its family wish) + one person with practical + fun wishes.

    Returns (family, person, [practical, fun], family_wish).
    """
    fam = make_family(
        db,
        family_name=name,
        family_wish="A family wish",
        contact_name="Shoppable Contact",
        phone_number="555-010-0100",
        **kwargs,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)
    person = Person(family_id=fam.id, given_name="Kid", age=10, role=PersonRole.son)
    db.add(person)
    db.flush()
    w1 = Wish(person_id=person.id, type=WishType.practical, description=f"Practical {name}")
    w2 = Wish(person_id=person.id, type=WishType.fun, description=f"Fun {name}")
    db.add_all([w1, w2])
    db.commit()
    for w in (w1, w2):
        db.refresh(w)
    family_wish = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family).first()
    return fam, person, [w1, w2], family_wish


def _all_wishes_of(db: Session, fam: Family) -> list[Wish]:
    """Every active wish of the family: the family wish + all person wishes."""
    person_ids = [row[0] for row in db.query(Person.id).filter(Person.family_id == fam.id).all()]
    return db.query(Wish).filter(Wish.deleted_at.is_(None), or_(Wish.family_id == fam.id, Wish.person_id.in_(person_ids))).all()


# =========================================================================
# Admin surface: update / detail / list
# =========================================================================


class TestAdminShoppableSurface:
    def test_admin_sets_clears_and_omitted_is_noop(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Shoppable Admin Family")

        assert all(w.shoppable is False for w in wishes)

        # Set
        resp = test_client.patch(f"/api/admin/wishes/{wishes[0].id}", json={"shoppable": True})
        assert resp.status_code == 200, resp.json()
        assert resp.json()["shoppable"] is True
        db.refresh(wishes[0])
        assert wishes[0].shoppable is True
        # The sibling wish is untouched
        db.refresh(wishes[1])
        assert wishes[1].shoppable is False

        # Clear
        resp = test_client.patch(f"/api/admin/wishes/{wishes[0].id}", json={"shoppable": False})
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is False
        db.refresh(wishes[0])
        assert wishes[0].shoppable is False

        # Omitted = no-op (a note-only update leaves the flag alone)
        wishes[0].shoppable = True
        db.commit()
        resp = test_client.patch(f"/api/admin/wishes/{wishes[0].id}", json={"purchaser_note": "still fine"})
        assert resp.status_code == 200
        db.refresh(wishes[0])
        assert wishes[0].shoppable is True
        assert wishes[0].purchaser_note == "still fine"

    def test_admin_detail_carries_shoppable(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Shoppable Detail Family")
        wishes[0].shoppable = True
        db.commit()

        resp = test_client.get(f"/api/admin/wishes/{wishes[0].id}")
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is True

        resp = test_client.get(f"/api/admin/wishes/{wishes[1].id}")
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is False

    def test_admin_list_carries_filters_and_sorts(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        fam, person, wishes, family_wish = _family_with_person(db, "Shoppable List Family")
        wishes[0].shoppable = True
        db.commit()
        base = {"family_id": fam.id, "columns": "id,description,shoppable"}

        # Carried on every row (family wish + two person wishes)
        resp = test_client.get("/api/admin/wishes", params=base)
        assert resp.status_code == 200
        items = resp.json()["wishes"]
        assert len(items) == 3
        assert all("shoppable" in item for item in items)

        # Filter: true / false
        resp = test_client.get("/api/admin/wishes", params={**base, "shoppable": True})
        flagged = resp.json()["wishes"]
        assert [w["id"] for w in flagged] == [wishes[0].id]

        resp = test_client.get("/api/admin/wishes", params={**base, "shoppable": False})
        unflagged = resp.json()["wishes"]
        assert sorted(w["id"] for w in unflagged) == sorted([wishes[1].id, family_wish.id])

        # Sort: false rows first, then true
        resp = test_client.get("/api/admin/wishes", params={**base, "sort": "shoppable"})
        items = resp.json()["wishes"]
        assert [w["shoppable"] for w in items] == [False, False, True]

    def test_admin_person_wish_endpoints_carry_shoppable(self, test_client: TestClient, db: Session, admin_user):
        """Person-scoped admin wish responses carry the flag (the body there is
        definition-only — the flag is set via the main wish endpoint)."""
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Shoppable PersonWish Family")

        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": fam.id,
                "given_name": "NewKid",
                "role": "daughter",
                "age": 7,
                "wishes": [
                    {"type": "practical", "description": "Raincoat"},
                    {"type": "fun", "description": "A scooter"},
                ],
            },
        )
        assert resp.status_code == 201, resp.json()
        new_person = db.query(Person).filter(Person.family_id == fam.id, Person.given_name == "NewKid").first()
        scooter = [w for w in _all_wishes_of(db, fam) if w.description == "A scooter"][0]

        # Set the flag via the main admin wish endpoint
        resp = test_client.patch(f"/api/admin/wishes/{scooter.id}", json={"shoppable": True})
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is True

        # A definition-only update through the person endpoint preserves it
        resp = test_client.patch(f"/api/admin/people/{new_person.id}/wishes/{scooter.id}", json={"description": "A red scooter"})
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is True
        db.refresh(scooter)
        assert scooter.shoppable is True


# =========================================================================
# Non-visibility: purchaser / referrer / family / donor
# =========================================================================


class TestShoppableHiddenFromNonAdmins:
    def test_purchaser_detail_null_and_list_absent(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Shoppable Purchaser Family")

        # A purchaser user + assignment in one patch (sets both)
        resp = test_client.post(
            "/api/admin/users",
            json={"email": "purchaser-shoppable@test.com", "password": ROLE_PASSWORD, "role": "purchaser"},
        )
        assert resp.status_code == 201, resp.json()
        purchaser = db.query(User).filter(User.email == "purchaser-shoppable@test.com").first()
        resp = test_client.patch(f"/api/admin/wishes/{wishes[0].id}", json={"assigned_to_id": purchaser.id, "shoppable": True})
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is True

        login_as(test_client, "purchaser-shoppable@test.com", ROLE_PASSWORD)

        # Detail: the field serializes as null (not the value)
        resp = test_client.get(f"/api/purchaser/wishes/{wishes[0].id}")
        assert resp.status_code == 200
        assert resp.json()["shoppable"] is None

        # List item: the field is absent entirely
        resp = test_client.get("/api/purchaser/wishes")
        assert resp.status_code == 200
        assert resp.json()["wishes"], "expected the assigned wish in the purchaser list"
        for item in resp.json()["wishes"]:
            assert "shoppable" not in item

    def test_referrer_person_view_absent(self, test_client: TestClient, db: Session, referrer_user, referrer_record):
        login_as(test_client, "referrer@test.com", "RefPass1234!")
        fam, person, wishes, _ = _family_with_person(db, "Shoppable Referrer Family", referrer_id=referrer_record.id)
        wishes[0].shoppable = True
        db.commit()

        resp = test_client.get(f"/api/referrer/families/{fam.id}/people")
        assert resp.status_code == 200
        for p in resp.json()["people"]:
            for w in p["wishes"]:
                assert "shoppable" not in w

    def test_family_person_view_absent(self, test_client: TestClient, db: Session, family_user, family_record):
        login_as(test_client, "family@test.com", "FamPass1234!")
        person = Person(family_id=family_record.id, given_name="FamKid", age=8, role=PersonRole.daughter)
        db.add(person)
        db.flush()
        wish = Wish(person_id=person.id, type=WishType.fun, description="FamKid fun wish")
        db.add(wish)
        db.commit()
        wish.shoppable = True
        db.commit()

        resp = test_client.get("/api/family/people")
        assert resp.status_code == 200
        assert resp.json()["people"], "expected the family's people"
        for p in resp.json()["people"]:
            for w in p["wishes"]:
                assert "shoppable" not in w

    def test_donor_public_wish_list_absent(self, test_client: TestClient, db: Session):
        fam, person, wishes, family_wish = _family_with_person(
            db,
            "Shoppable Public Family",
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.admin,
        )
        wishes[0].shoppable = True
        db.commit()

        resp = test_client.get(f"/api/families/{fam.id}/wish-list")
        assert resp.status_code == 200
        data = resp.json()
        for p in data["people"]:
            for w in p["wishes"]:
                assert "shoppable" not in w
        if data.get("family_wish") is not None:
            assert "shoppable" not in data["family_wish"]


# =========================================================================
# Cash-only invariant: flip edge
# =========================================================================


class TestCashOnlyFlipMarksWishes:
    def test_flip_marks_all_active_wishes(self, test_client: TestClient, db: Session, admin_user):
        """The false→true flip clears every active wish (family + person)."""
        _admin_login(test_client)
        fam, person, wishes, family_wish = _family_with_person(db, "Flip Family")
        other_fam, _, other_wishes, other_family_wish = _family_with_person(db, "Flip Other Family")

        _set_cash_only(test_client, fam, True)

        for w in _all_wishes_of(db, fam):
            assert w.shoppable is True, f"wish {w.id} ({w.type.value}) not marked"
        # Other families are untouched
        for w in [*other_wishes, other_family_wish]:
            db.refresh(w)
            assert w.shoppable is False

    def test_flip_overwrites_manual_false(self, test_client: TestClient, db: Session, admin_user):
        """Shopping-started means everything is cleared, even manual holds."""
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Flip Override Family")
        wishes[0].shoppable = False  # explicitly False — the default, but be loud
        db.commit()

        _set_cash_only(test_client, fam, True)

        db.refresh(wishes[0])
        assert wishes[0].shoppable is True

    def test_unlock_clears_nothing(self, test_client: TestClient, db: Session, admin_user):
        """true→false is a no-op for the flag: auto and manual values survive."""
        _admin_login(test_client)
        fam, person, wishes, family_wish = _family_with_person(db, "Flip Unlock Family")

        _set_cash_only(test_client, fam, True)
        wishes[1].shoppable = False  # a manual hold after the flip
        db.commit()

        _set_cash_only(test_client, fam, False)

        for w in _all_wishes_of(db, fam):
            db.refresh(w)
            expected = False if w.id == wishes[1].id else True
            assert w.shoppable is expected, f"wish {w.id} ({w.type.value}) changed on unlock"

    def test_non_flip_update_does_not_mark(self, test_client: TestClient, db: Session, admin_user):
        """A bio-only update (no cash_only) leaves every flag alone."""
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Flip Noop Family")

        resp = test_client.patch(f"/api/admin/families/{fam.id}", json={"bio": "Just a bio update"})
        assert resp.status_code == 200

        for w in _all_wishes_of(db, fam):
            db.refresh(w)
            assert w.shoppable is False

    def test_soft_deleted_wishes_not_marked(self, test_client: TestClient, db: Session, admin_user):
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Flip Deleted Family")
        wishes[0].deleted_at = datetime.now(timezone.utc)
        db.commit()

        _set_cash_only(test_client, fam, True)

        db.refresh(wishes[0])
        assert wishes[0].shoppable is False
        for w in _all_wishes_of(db, fam):
            assert w.shoppable is True


# =========================================================================
# Cash-only invariant: creation rule
# =========================================================================


class TestCreationRule:
    def test_admin_create_family_with_cash_only_marks_family_wish(self, test_client: TestClient, db: Session, admin_user):
        """A family born cash-only has its family wish born shoppable."""
        _admin_login(test_client)
        resp = test_client.post(
            "/api/admin/families",
            json={
                "family_name": "Born Cash Family",
                "family_wish": "A warm coat",
                "contact_name": "Born Cash Contact",
                "address": "1 Born Lane",
                "phone_number": "555-010-0101",
                "cash_only": True,
            },
        )
        assert resp.status_code == 201, resp.json()
        fam = db.query(Family).filter(Family.family_name == "Born Cash Family").first()
        family_wish = db.query(Wish).filter(Wish.family_id == fam.id, Wish.type == WishType.family).first()
        assert family_wish.shoppable is True

    def test_admin_person_create_on_cash_only_family(self, test_client: TestClient, db: Session, admin_user):
        """Persons (and their wishes) added to a cash-only family are born shoppable."""
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Born Cash Person Family")
        _set_cash_only(test_client, fam, True)

        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": fam.id,
                "given_name": "Baby",
                "role": "son",
                "age": 4,
                "wishes": [
                    {"type": "practical", "description": "Boots"},
                    {"type": "fun", "description": "Blocks"},
                ],
            },
        )
        assert resp.status_code == 201, resp.json()
        new_wishes = [w for w in _all_wishes_of(db, fam) if w.description in ("Boots", "Blocks")]
        assert len(new_wishes) == 2
        for w in new_wishes:
            assert w.shoppable is True

    def test_admin_person_create_on_open_family_defaults_false(self, test_client: TestClient, db: Session, admin_user):
        """Control: the same creation on a non-cash-only family stays false."""
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Born Open Person Family")

        resp = test_client.post(
            "/api/admin/people",
            json={
                "family_id": fam.id,
                "given_name": "Kid2",
                "role": "daughter",
                "age": 6,
                "wishes": [
                    {"type": "practical", "description": "Socks"},
                    {"type": "fun", "description": "A kite"},
                ],
            },
        )
        assert resp.status_code == 201, resp.json()
        new_wish = [w for w in _all_wishes_of(db, fam) if w.description == "A kite"][0]
        assert new_wish.shoppable is False

    def test_admin_direct_wish_create_on_cash_only_family(self, test_client: TestClient, db: Session, admin_user):
        """The person-scoped admin wish-create follows the same rule.

        The endpoint validates the created wish against the person's age, so a
        single-wish create only works for adults — use an adult whose wish was
        replaced (soft-deleted + recreated), the realistic admin flow.
        """
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Born Cash Direct Family")
        _set_cash_only(test_client, fam, True)

        adult = Person(family_id=fam.id, given_name="GrownKid", age=20, role=PersonRole.son)
        db.add(adult)
        db.flush()
        adult_wish = Wish(person_id=adult.id, type=WishType.adult, description="Old tools")
        db.add(adult_wish)
        db.commit()
        db.refresh(adult_wish)

        resp = test_client.delete(f"/api/admin/people/{adult.id}/wishes/{adult_wish.id}")
        assert resp.status_code == 204, resp.json()

        resp = test_client.post(
            f"/api/admin/people/{adult.id}/wishes",
            json={"type": "adult", "description": "A tool set"},
        )
        assert resp.status_code == 201, resp.json()
        new_wish = db.query(Wish).filter(Wish.person_id == adult.id, Wish.description == "A tool set").first()
        assert new_wish.shoppable is True

    def test_person_update_readding_wish_type_on_cash_only_family(self, test_client: TestClient, db: Session, admin_user):
        """A wish type re-added through a person update (sync_person_wishes)
        is born shoppable too — the create endpoints alone don't cover it.
        """
        _admin_login(test_client)
        fam, person, wishes, _ = _family_with_person(db, "Born Cash Sync Family")
        _set_cash_only(test_client, fam, True)

        # Remove the fun wish, then re-add both types through the person
        # update — the sync creates a fresh row for the missing type.
        fun_wish = next(w for w in wishes if w.type == WishType.fun)
        resp = test_client.delete(f"/api/admin/people/{person.id}/wishes/{fun_wish.id}")
        assert resp.status_code == 204
        resp = test_client.patch(
            f"/api/admin/people/{person.id}",
            json={"wishes": [{"type": "practical", "description": "Practical again"}, {"type": "fun", "description": "Fun again"}]},
        )
        assert resp.status_code == 200, resp.json()

        new_fun = db.query(Wish).filter(Wish.person_id == person.id, Wish.type == WishType.fun, Wish.deleted_at.is_(None)).first()
        assert new_fun is not None and new_fun.id != fun_wish.id
        assert new_fun.shoppable is True
