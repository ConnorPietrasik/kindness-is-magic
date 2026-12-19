"""Tests for the wish-assignment audit log lines.

Every change to ``wish.assigned_to_id`` must log one line per wish with
``event="wish_assigned"`` and the from→to transition, so a single grep of a
wish id across the persistent log files reconstructs who assigned what and
to whom (the "was this wish assigned twice?" investigation). No-op sends —
the current value, or clearing an already-empty field — change nothing and
log nothing. Bulk clears (user/referrer soft-delete) log
``event="wishes_unassigned"`` with ids.
"""

import logging

import pytest
from sqlalchemy.orm import Session

from app.auth import get_password_hash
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
from tests.conftest import login_as, make_family


@pytest.fixture()
def wish_tree(db: Session):
    """Referrer → family → person → 2 wishes (slim audit variant; tests log in via the shared admin_user fixture)."""
    ref = Referrer(
        name="Audit Referrer",
        family_limit=10,
        phone_number="555-000-0009",
        family_invite_code="KFI-AUDIT0",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)

    fam = make_family(
        db,
        referrer_id=ref.id,
        family_name="Audit Family",
        family_wish="A warm coat",
        contact_name="Audit Contact",
        phone_number="555-000-0008",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    person = Person(family_id=fam.id, given_name="AuditChild", age=10, role=PersonRole.son)
    db.add(person)
    db.flush()

    w1 = Wish(person_id=person.id, type=WishType.practical, description="A backpack", size="Medium")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A doll")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(w1)
    db.refresh(w2)

    return {"referrer": ref, "family": fam, "person": person, "wishes": [w1, w2]}


def _assignment_events(caplog):
    """Return (wish_id, from_assignee, to_assignee) tuples from caplog records."""
    return [
        (record.wish_id, record.from_assignee, record.to_assignee)
        for record in caplog.records
        if getattr(record, "event", None) == "wish_assigned"
    ]


def _unassigned_events(caplog):
    return [record for record in caplog.records if getattr(record, "event", None) == "wishes_unassigned"]


class TestBatchAssignAudit:
    def test_batch_assign_logs_one_line_per_wish(self, test_client, admin_user, wish_tree, caplog):
        """Assigning N wishes logs N transition lines (from=None for unassigned)."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1, w2 = wish_tree["wishes"]

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-assign",
                json={"wish_ids": [w1.id, w2.id], "assigned_to_id": admin_user.id},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [
            (w1.id, None, admin_user.id),
            (w2.id, None, admin_user.id),
        ]

    def test_batch_unassign_logs_previous_assignee(self, test_client, admin_user, wish_tree, db, caplog):
        """Unassigning logs from=<previous assignee> to=None."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1, w2 = wish_tree["wishes"]
        w1.assigned_to_id = admin_user.id
        w2.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-assign",
                json={"wish_ids": [w1.id, w2.id], "assigned_to_id": 0},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [
            (w1.id, admin_user.id, None),
            (w2.id, admin_user.id, None),
        ]

    def test_batch_assign_reassignment_shows_both_sides(self, test_client, admin_user, wish_tree, db, caplog):
        """Assigning an already-assigned wish logs from=old to=new (the double-assignment case)."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]

        # A second admin (the only other valid assignment target role here)
        other_admin = User(
            email="second_admin_audit@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other_admin)
        db.commit()
        db.refresh(other_admin)

        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-assign",
                json={"wish_ids": [w1.id], "assigned_to_id": other_admin.id},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, admin_user.id, other_admin.id)]

    def test_batch_assign_same_assignee_logs_no_line(self, test_client, admin_user, wish_tree, db, caplog):
        """Re-assigning to the current assignee is a no-op — no audit line."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-assign",
                json={"wish_ids": [w1.id], "assigned_to_id": admin_user.id},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []


class TestUpdateWishAudit:
    def test_patch_assignee_change_logs_transition_and_changed_fields(self, test_client, admin_user, wish_tree, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"assigned_to_id": admin_user.id})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, None, admin_user.id)]

        update_line = next(
            (r for r in caplog.records if r.getMessage().startswith("Admin updated wish")),
            None,
        )
        assert update_line is not None
        assert update_line.changed_fields == ["assigned_to_id"]

    def test_patch_clear_assignee_logs_transition_to_none(self, test_client, admin_user, wish_tree, db, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"assigned_to_id": 0})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, admin_user.id, None)]

    def test_patch_without_assignee_logs_no_assignment_line(self, test_client, admin_user, wish_tree, caplog):
        """A patch that doesn't mention assigned_to_id must not emit a wish_assigned line."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"description": "A bigger backpack"})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []

        update_line = next(
            (r for r in caplog.records if r.getMessage().startswith("Admin updated wish")),
            None,
        )
        assert update_line is not None
        assert update_line.changed_fields == ["description"]

    def test_patch_null_assignee_is_noop_without_audit_line(self, test_client, admin_user, wish_tree, db, caplog):
        """An explicit null is a no-op (partial-update convention) — no change, no audit line."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"assigned_to_id": None})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []
        assert db.get(Wish, w1.id).assigned_to_id == admin_user.id

    def test_patch_same_assignee_logs_no_line(self, test_client, admin_user, wish_tree, db, caplog):
        """Sending the current assignee is a no-op — no audit line, empty changed_fields."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"assigned_to_id": admin_user.id})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []

        update_line = next(
            (r for r in caplog.records if r.getMessage().startswith("Admin updated wish")),
            None,
        )
        assert update_line is not None
        assert update_line.changed_fields == []

    def test_patch_clear_already_unassigned_logs_no_line(self, test_client, admin_user, wish_tree, caplog):
        """Clearing an already-unassigned wish is a no-op — no audit line."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.patch(f"/api/admin/wishes/{w1.id}", json={"assigned_to_id": 0})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []


class TestMarkPurchasedAssignmentAudit:
    """Mark-purchased claims unassigned wishes outright; someone else's wish
    moves only with ``assign_to_self``. Every real move gets a ``wish_assigned``
    line; no-ops log nothing.
    """

    def test_single_mark_purchased_on_own_wish_is_a_no_op(self, test_client, admin_user, wish_tree, db, caplog):
        """A wish the caller already holds moves nowhere — no claim, no log line."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(f"/api/admin/wishes/{w1.id}/mark-purchased", json={})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []
        db.refresh(w1)
        assert w1.assigned_to_id == admin_user.id

    def test_single_mark_purchased_claims_unassigned_without_the_flag(self, test_client, admin_user, wish_tree, db, caplog):
        """An unassigned wish is the caller's to claim — the claim is audited like any move."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = None
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(f"/api/admin/wishes/{w1.id}/mark-purchased", json={})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, None, admin_user.id)]
        db.refresh(w1)
        assert w1.assigned_to_id == admin_user.id

    def test_single_mark_purchased_without_the_flag_logs_nothing_for_a_foreign_assignee(
        self, test_client, admin_user, wish_tree, db, caplog
    ):
        """A purchase recorded on someone else's wish is not a silent reassignment."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        other = User(
            email="other_admin_mark@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other)
        db.commit()
        db.refresh(other)

        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = other.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(f"/api/admin/wishes/{w1.id}/mark-purchased", json={})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []
        db.refresh(w1)
        assert w1.assigned_to_id == other.id

    def test_single_mark_purchased_assign_to_self_logs_transition(self, test_client, admin_user, wish_tree, db, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = None
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(f"/api/admin/wishes/{w1.id}/mark-purchased", json={"assign_to_self": True})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, None, admin_user.id)]
        db.refresh(w1)
        assert w1.assigned_to_id == admin_user.id

    def test_single_mark_purchased_assign_to_self_when_already_mine_logs_nothing(self, test_client, admin_user, wish_tree, db, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = admin_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(f"/api/admin/wishes/{w1.id}/mark-purchased", json={"assign_to_self": True})
        assert resp.status_code == 200
        assert _assignment_events(caplog) == []

    def test_batch_mark_purchased_claims_unassigned_and_logs(self, test_client, admin_user, wish_tree, db, caplog):
        """Without the flag, only the unassigned claims happen — one audited line each."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        w1, w2 = wish_tree["wishes"]

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-mark-purchased",
                json={"wish_ids": [w1.id, w2.id]},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, None, admin_user.id), (w2.id, None, admin_user.id)]
        for w in (w1, w2):
            db.refresh(w)
            assert w.assigned_to_id == admin_user.id

    def test_batch_mark_purchased_assign_to_self_logs_transitions(self, test_client, admin_user, wish_tree, db, caplog):
        """One line per wish the takeover moved, unassigned included."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        other = User(
            email="other_admin_batch_audit@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(other)
        db.commit()
        db.refresh(other)

        w1, w2 = wish_tree["wishes"]
        w1.assigned_to_id = other.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_wishes"):
            resp = test_client.post(
                "/api/admin/wishes/batch-mark-purchased",
                json={"wish_ids": [w1.id, w2.id], "assign_to_self": True},
            )
        assert resp.status_code == 200
        assert _assignment_events(caplog) == [(w1.id, other.id, admin_user.id), (w2.id, None, admin_user.id)]
        db.refresh(w1)
        db.refresh(w2)
        assert w1.assigned_to_id == admin_user.id
        assert w2.assigned_to_id == admin_user.id


class TestBulkUnassignAudit:
    def test_user_delete_logs_unassigned_wish_ids(self, test_client, admin_user, wish_tree, db, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")

        # The wish must be assigned to the user being deleted (assignment
        # targets are admin/purchaser, so the victim is a second admin).
        victim = User(
            email="victim_admin_audit@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(victim)
        db.commit()
        db.refresh(victim)

        w1 = wish_tree["wishes"][0]
        w1.assigned_to_id = victim.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_users"):
            resp = test_client.delete(f"/api/admin/users/{victim.id}")
        assert resp.status_code == 204

        events = _unassigned_events(caplog)
        assert len(events) == 1
        assert events[0].reason == "user_deleted"
        assert events[0].wish_ids == [w1.id]
        assert events[0].count == 1

    def test_user_delete_without_wishes_logs_no_unassign_line(self, test_client, admin_user, db, caplog):
        login_as(test_client, admin_user.email, "AdminPass123!")

        victim = User(
            email="victim_no_wishes@test.com",
            hashed_password=get_password_hash("AdminPass123!"),
            role=UserRole.admin,
            display_name=None,
        )
        db.add(victim)
        db.commit()
        db.refresh(victim)

        with caplog.at_level(logging.INFO, logger="app.admin_users"):
            resp = test_client.delete(f"/api/admin/users/{victim.id}")
        assert resp.status_code == 204
        assert _unassigned_events(caplog) == []

    def test_referrer_delete_logs_unassigned_wish_ids(self, test_client, admin_user, referrer_with_full_tree, db, caplog):
        """The referrer soft-delete cascade unassigns the referrer's users' wishes."""
        login_as(test_client, admin_user.email, "AdminPass123!")
        ref = referrer_with_full_tree["referrer"]
        ref_user = referrer_with_full_tree["user"]

        # Assign one of the family's wishes to the referrer's user (direct DB
        # — the role doesn't matter to the cascade).
        wish = db.query(Wish).filter(Wish.person_id == referrer_with_full_tree["person"].id, Wish.deleted_at.is_(None)).first()
        wish.assigned_to_id = ref_user.id
        db.commit()

        with caplog.at_level(logging.INFO, logger="app.admin_referrers"):
            resp = test_client.delete(f"/api/admin/referrers/{ref.id}")
        assert resp.status_code == 204

        events = _unassigned_events(caplog)
        assert len(events) == 1
        assert events[0].reason == "referrer_deleted"
        assert wish.id in events[0].wish_ids
        assert events[0].count == 1
