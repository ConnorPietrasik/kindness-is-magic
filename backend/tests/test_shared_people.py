"""Tests for shared person endpoints: GET/PATCH/DELETE /api/people/{id}.

These endpoints are used by both referrers and family users with ownership checks.
"""

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import login_as, make_family, mark_wish_purchased

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _admin_login(client: TestClient) -> dict:
    return login_as(client, "admin@test.com", "AdminPass123!")


def _tree_referrer_login(client: TestClient) -> dict:
    return login_as(client, "tree_referrer@test.com", "TreeRef1234!")


def _another_referrer_login(client: TestClient) -> dict:
    return login_as(client, "another_referrer@test.com", "AnotherRef1234!")


def _family_login(client: TestClient) -> dict:
    return login_as(client, "family@test.com", "FamPass1234!")


def _another_family_login(client: TestClient) -> dict:
    return login_as(client, "another_family@test.com", "AnotherFam1234!")


# =========================================================================
# Shared Person — GET
# =========================================================================


class TestPersonGetShared:
    def test_200_referrer_gets_own_person(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        person = referrer_with_full_tree["person"]
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["id"] == person.id
        assert body["given_name"] == "Tree Person"

    def test_200_family_gets_own_person(self, test_client: TestClient, family_user, family_with_people):
        _family_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200
        body = resp.json()
        assert body["given_name"] == "Alice"

    def test_200_admin_gets_any(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200

    def test_404_not_found(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        resp = test_client.get("/api/people/99999")
        assert resp.status_code == 404

    def test_403_other_referrers_person(
        self,
        test_client: TestClient,
        referrer_with_full_tree,
        another_referrer,
        db: Session,
    ):
        from app.models import Person, PersonRole, Wish, WishType

        # Create a family and person under another_referrer
        other_fam = make_family(
            db,
            referrer_id=another_referrer["referrer"].id,
            family_name="Other Family",
            family_wish="Something",
            contact_name="Other",
            phone_number="555-000-0000",
        )
        db.add(other_fam)
        db.commit()
        db.refresh(other_fam)

        other_person = Person(
            family_id=other_fam.id,
            given_name="Other Person",
            age=5,
            role=PersonRole.son,
        )
        db.add(other_person)
        db.flush()
        w1 = Wish(person_id=other_person.id, type=WishType.practical, description="A coat")
        w2 = Wish(person_id=other_person.id, type=WishType.fun, description="A toy")
        db.add_all([w1, w2])
        db.commit()
        db.refresh(other_person)

        # Login as tree_referrer, try to access another_referrer's person
        _tree_referrer_login(test_client)
        resp = test_client.get(f"/api/people/{other_person.id}")
        assert resp.status_code == 403

    def test_403_other_family_person(
        self,
        test_client: TestClient,
        family_user,
        another_family,
        person_in_another_family,
    ):
        other_person = person_in_another_family["person"]

        _family_login(test_client)
        resp = test_client.get(f"/api/people/{other_person.id}")
        assert resp.status_code == 403

    def test_401_unauthenticated(self, test_client: TestClient, referrer_with_full_tree):
        person = referrer_with_full_tree["person"]
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 401


# =========================================================================
# Shared Person — tracking-field visibility
# =========================================================================


class TestPersonTrackingVisibility:
    """Purchase- and print-tracking fields on wishes are admin-only.

    Referrer and family responses must never carry assigned_to / purchased_*
    / received_at / purchaser_note / printed_at; admin keeps everything on
    the same endpoints.
    """

    @staticmethod
    def _wish_in(body: dict, wish_id: int) -> dict:
        return next(w for w in body["wishes"] if w["id"] == wish_id)

    @staticmethod
    def _assert_hidden(wish: dict) -> None:
        assert wish["assigned_to_id"] is None
        assert wish["purchased_at"] is None
        assert wish["purchased_where"] is None
        assert wish["received_at"] is None
        assert wish["purchaser_note"] is None
        assert wish["printed_at"] is None

    def test_200_referrer_get_hides_tracking_fields(self, test_client: TestClient, referrer_with_full_tree, admin_user, db: Session):
        person = referrer_with_full_tree["person"]
        wish = mark_wish_purchased(db, person.id, assigned_to_id=admin_user.id, printed=True)
        _tree_referrer_login(test_client)
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200
        body_wish = self._wish_in(resp.json(), wish.id)
        self._assert_hidden(body_wish)
        # Wish content is still present
        assert body_wish["description"] == wish.description
        assert body_wish["type"] == wish.type

    def test_200_family_get_hides_tracking_fields(self, test_client: TestClient, family_user, family_with_people, admin_user, db: Session):
        person = family_with_people["people"][0]
        wish = mark_wish_purchased(db, person.id, assigned_to_id=admin_user.id, printed=True)
        _family_login(test_client)
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200
        self._assert_hidden(self._wish_in(resp.json(), wish.id))

    def test_200_admin_get_keeps_tracking_fields(self, test_client: TestClient, referrer_with_full_tree, admin_user, db: Session):
        person = referrer_with_full_tree["person"]
        wish = mark_wish_purchased(db, person.id, assigned_to_id=admin_user.id, printed=True)
        _admin_login(test_client)
        resp = test_client.get(f"/api/people/{person.id}")
        assert resp.status_code == 200
        body_wish = self._wish_in(resp.json(), wish.id)
        assert body_wish["assigned_to_id"] == admin_user.id
        assert body_wish["purchased_at"] is not None
        assert body_wish["purchased_where"] == "Community Center"
        assert body_wish["received_at"] is not None
        assert body_wish["purchaser_note"] == "Great deal"
        assert body_wish["printed_at"] is not None

    def test_200_referrer_patch_response_hides_tracking_fields(
        self, test_client: TestClient, referrer_with_full_tree, admin_user, db: Session
    ):
        person = referrer_with_full_tree["person"]
        wish = mark_wish_purchased(db, person.id, assigned_to_id=admin_user.id, printed=True)
        _tree_referrer_login(test_client)
        resp = test_client.patch(f"/api/people/{person.id}", json={"given_name": "Updated"})
        assert resp.status_code == 200
        self._assert_hidden(self._wish_in(resp.json(), wish.id))

    def test_200_family_patch_response_hides_tracking_fields(
        self, test_client: TestClient, family_user, family_with_people, admin_user, db: Session
    ):
        person = family_with_people["people"][0]
        wish = mark_wish_purchased(db, person.id, assigned_to_id=admin_user.id, printed=True)
        _family_login(test_client)
        resp = test_client.patch(f"/api/people/{person.id}", json={"age": 9})
        assert resp.status_code == 200
        self._assert_hidden(self._wish_in(resp.json(), wish.id))


# =========================================================================
# Shared Person — PATCH
# =========================================================================


class TestPersonUpdateShared:
    def test_200_referrer_updates_own(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        person = referrer_with_full_tree["person"]
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"given_name": "Updated Tree Person"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["given_name"] == "Updated Tree Person"
        assert body["age"] == 10  # unchanged

    def test_200_family_updates_own(self, test_client: TestClient, family_user, family_with_people):
        _family_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"age": 9},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["age"] == 9
        assert body["given_name"] == "Alice"  # unchanged

    def test_200_admin_updates_any(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"given_name": "Admin Updated Alice"},
        )
        assert resp.status_code == 200
        assert resp.json()["given_name"] == "Admin Updated Alice"

    def test_404_not_found(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        resp = test_client.patch(
            "/api/people/99999",
            json={"given_name": "Nope"},
        )
        assert resp.status_code == 404

    def test_403_referrer_other_referrers_person(
        self,
        test_client: TestClient,
        referrer_with_full_tree,
        another_referrer,
        db: Session,
    ):
        from app.models import Person, PersonRole, Wish, WishType

        other_fam = make_family(
            db,
            referrer_id=another_referrer["referrer"].id,
            family_name="Other Family",
            family_wish="Something",
            contact_name="Other",
            phone_number="555-000-0000",
        )
        db.add(other_fam)
        db.commit()
        db.refresh(other_fam)

        other_person = Person(
            family_id=other_fam.id,
            given_name="Other Person",
            age=5,
            role=PersonRole.son,
        )
        db.add(other_person)
        db.flush()
        w1 = Wish(person_id=other_person.id, type=WishType.practical, description="A coat")
        w2 = Wish(person_id=other_person.id, type=WishType.fun, description="A toy")
        db.add_all([w1, w2])
        db.commit()
        db.refresh(other_person)

        _tree_referrer_login(test_client)
        resp = test_client.patch(
            f"/api/people/{other_person.id}",
            json={"given_name": "Hacked"},
        )
        assert resp.status_code == 403

    def test_403_family_other_family_person(
        self,
        test_client: TestClient,
        family_user,
        another_family,
        person_in_another_family,
    ):
        other_person = person_in_another_family["person"]
        _family_login(test_client)
        resp = test_client.patch(
            f"/api/people/{other_person.id}",
            json={"given_name": "Hacked"},
        )
        assert resp.status_code == 403

    def test_200_null_unchanges_nullable_field(self, test_client: TestClient, family_user, family_with_people):
        """Sending null for a nullable field should leave it unchanged."""
        person = family_with_people["people"][0]
        person.note = "Important note"
        person._sa_instance_state.session.commit()

        _family_login(test_client)
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"note": None},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["note"] == "Important note"  # unchanged

    def test_200_empty_string_clears_nullable_field(self, test_client: TestClient, family_user, family_with_people):
        """Sending '' for a nullable field should clear it to None."""
        person = family_with_people["people"][0]
        person.note = "Important note"
        person._sa_instance_state.session.commit()

        _family_login(test_client)
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"note": ""},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["note"] is None  # cleared

    def test_422_bad_data(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        person = referrer_with_full_tree["person"]
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"given_name": ""},
        )
        assert resp.status_code == 422

    def test_401_unauthenticated(self, test_client: TestClient, referrer_with_full_tree):
        person = referrer_with_full_tree["person"]
        resp = test_client.patch(
            f"/api/people/{person.id}",
            json={"given_name": "Nope"},
        )
        assert resp.status_code == 401


# =========================================================================
# Shared Person — DELETE
# =========================================================================


class TestPersonDeleteShared:
    def test_204_referrer_deletes_own(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        person = referrer_with_full_tree["person"]
        resp = test_client.delete(f"/api/people/{person.id}")
        assert resp.status_code == 204

    def test_204_family_deletes_own(self, test_client: TestClient, family_user, family_with_people):
        _family_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.delete(f"/api/people/{person.id}")
        assert resp.status_code == 204

    def test_204_admin_deletes_any(self, test_client: TestClient, admin_user, family_with_people):
        _admin_login(test_client)
        person = family_with_people["people"][0]
        resp = test_client.delete(f"/api/people/{person.id}")
        assert resp.status_code == 204

    def test_404_not_found(self, test_client: TestClient, referrer_with_full_tree):
        _tree_referrer_login(test_client)
        resp = test_client.delete("/api/people/99999")
        assert resp.status_code == 404

    def test_403_referrer_other_referrers_person(
        self,
        test_client: TestClient,
        referrer_with_full_tree,
        another_referrer,
        db: Session,
    ):
        from app.models import Person, PersonRole, Wish, WishType

        other_fam = make_family(
            db,
            referrer_id=another_referrer["referrer"].id,
            family_name="Other Family",
            family_wish="Something",
            contact_name="Other",
            phone_number="555-000-0000",
        )
        db.add(other_fam)
        db.commit()
        db.refresh(other_fam)

        other_person = Person(
            family_id=other_fam.id,
            given_name="Other Person",
            age=5,
            role=PersonRole.son,
        )
        db.add(other_person)
        db.flush()
        w1 = Wish(person_id=other_person.id, type=WishType.practical, description="A coat")
        w2 = Wish(person_id=other_person.id, type=WishType.fun, description="A toy")
        db.add_all([w1, w2])
        db.commit()
        db.refresh(other_person)

        _tree_referrer_login(test_client)
        resp = test_client.delete(f"/api/people/{other_person.id}")
        assert resp.status_code == 403

    def test_403_family_other_family_person(
        self,
        test_client: TestClient,
        family_user,
        another_family,
        person_in_another_family,
    ):
        other_person = person_in_another_family["person"]
        _family_login(test_client)
        resp = test_client.delete(f"/api/people/{other_person.id}")
        assert resp.status_code == 403

    def test_401_unauthenticated(self, test_client: TestClient, referrer_with_full_tree):
        person = referrer_with_full_tree["person"]
        resp = test_client.delete(f"/api/people/{person.id}")
        assert resp.status_code == 401
