"""Shared fixtures for the kindness-is-magic backend test suite.

Uses a dedicated Postgres test container (test_db in docker-compose.yml)
with transaction rollback for fast, isolated test runs.

Run with:
    ./run-compose.sh up test_db   # start the test DB
    ./run-compose.sh run test      # run the tests
"""

import os
import sys
import uuid
from collections.abc import Generator
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urlunparse

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

# ---------------------------------------------------------------------------
# Ensure the app package is importable from the test directory
# ---------------------------------------------------------------------------
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

# ---------------------------------------------------------------------------
# Suppress email sending in tests (set before any app imports)
# ---------------------------------------------------------------------------
os.environ.setdefault("SUPPRESS_SEND", "1")

# ---------------------------------------------------------------------------
# Postgres test engine (connects to the test_db docker service)
# ---------------------------------------------------------------------------
TEST_DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql+psycopg://KindDB:testpassword@test_db:5432/kindness_is_magic_test",
)


def _get_test_schema():
    """Return a unique per-run schema name.

    The uuid suffix makes every run's schema distinct, so two concurrent
    runs against the same test DB can never drop or deadlock on each
    other's tables. Under xdist each worker gets its own schema on top
    of that, so parallel tests don't collide on unique constraints.
    """
    run_suffix = uuid.uuid4().hex[:8]
    worker_id = os.environ.get("PYTEST_XDIST_WORKER")
    if worker_id:
        return f"test_{worker_id}_{run_suffix}"
    return f"test_{run_suffix}"


_engine_schema = _get_test_schema()

engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)

# Use event listener to set search_path on every connection so each run
# (and each xdist worker within a run) operates on its own schema, and
# concurrent runs never collide on tables or unique constraints.
if _engine_schema:
    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def _set_search_path(dbapi_conn, connection_record):
        cursor = dbapi_conn.cursor()
        # Create the schema lazily on first connect (idempotent, cheap) so
        # the xdist master — which imports this module but never connects —
        # doesn't leak an empty schema per run.
        cursor.execute(f'CREATE SCHEMA IF NOT EXISTS "{_engine_schema}"')
        cursor.execute(f'SET search_path TO "{_engine_schema}"')
        cursor.close()
        # Commit the implicit transaction: without this, the SET search_path
        # only survives while that transaction stays open — the pool's
        # reset-on-return (ROLLBACK) would undo it, and a connection
        # re-checked-out later would silently point at the default schema
        # ("public") and fail with "relation does not exist". Tests keep one
        # session/connection open for a test's whole duration, which masks
        # this; any session returned to the pool mid-test exposes it.
        dbapi_conn.commit()


TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def _ensure_test_db_exists():
    """Create the test database if it does not already exist.

    Connects to the default 'postgres' database on the same server to
    check / create the target database.
    """
    parsed = urlparse(TEST_DATABASE_URL)
    db_name = parsed.path.lstrip("/")

    # Build an admin URL pointing to the 'postgres' default database
    admin_parsed = parsed._replace(path="/postgres")
    admin_url = urlunparse(admin_parsed)

    admin_engine = create_engine(admin_url)
    try:
        with admin_engine.connect() as conn:
            # Check if database exists
            result = conn.execute(
                text("SELECT 1 FROM pg_database WHERE datname = :dbname"),
                {"dbname": db_name},
            ).fetchone()
            if not result:
                conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    finally:
        admin_engine.dispose()


# Ensure the test database exists at import time
# (wrapped so import doesn't crash if DB is not yet reachable —
#  the _setup_test_schema fixture will fail with a clear error instead)
try:
    _ensure_test_db_exists()
except Exception:  # noqa: BLE001
    pass  # will fail later at fixture time with a clearer error


@pytest.fixture(autouse=True)
def _env_isolation(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """Strip env vars that would leak real credentials / production DB."""
    monkeypatch.delenv("ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    monkeypatch.setenv("DEBUG", "true")
    # Unique per-test leader lock: parallel (xdist) lifespans never contend,
    # and every test's lifespan becomes the leader (pre-lock behavior).
    monkeypatch.setenv("LIFESPAN_LOCK_PATH", str(tmp_path / "leader.lock"))
    # Tests run the app lifespan per test; without this guard a past-dated
    # enforced deadline row created by a test would let the daily
    # deadline-check task run the batches on the shared test DB mid-suite,
    # racing the tests' own state assertions.
    monkeypatch.setenv("DISABLE_BACKGROUND_TASKS", "1")
    # Ensure our test DATABASE_URL and secrets are set
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("SECRET_KEY", "test-secret-key-do-not-use-in-production-aaaabbbbccccdddd")
    monkeypatch.setenv("REFRESH_SECRET_KEY", "test-refresh-secret-key-do-not-use-in-production-aaaabbbbccccdddd")


@pytest.fixture(scope="session")
def _setup_test_schema() -> Generator[None, None, None]:
    """Create all tables and seed required data once at the start of the test
    session, then tear everything down at the end.

    Every run gets its own unique schema (see _get_test_schema) so
    concurrent runs against the same test DB can't drop or deadlock on
    each other's tables. Under xdist, each worker additionally gets its
    own schema (set via search_path) so parallel tests don't collide on
    unique constraints.
    """
    from app.models import Base
    from app import models  # noqa: F401 — register all model metadata

    Base.metadata.create_all(bind=engine)

    yield

    # Drop circular FK constraints before drop_all so SQLAlchemy can
    # resolve the dependency cycle (users.family_id ↔ family.delivery_user_id).
    # Constraints are removed from both the DB and SQLAlchemy metadata so
    # drop_all doesn't retry them. Update this list if new circular FKs are added.
    from sqlalchemy import ForeignKeyConstraint as SAForeignKeyConstraint
    from app.models import Family, User

    _CIRCULAR_FK_CONSTRAINTS = [
        ("users", "fk_users_family_id", User.__table__),
        ("family", "fk_family_delivery_user_id", Family.__table__),
    ]

    with engine.connect() as conn:
        for table_name, constraint_name, sa_table in _CIRCULAR_FK_CONSTRAINTS:
            conn.execute(
                text(f'ALTER TABLE "{table_name}" DROP CONSTRAINT IF EXISTS "{constraint_name}"'),
            )
            for fk in sa_table.foreign_keys.copy():
                c = fk.constraint
                if isinstance(c, SAForeignKeyConstraint) and c.name == constraint_name:
                    sa_table.foreign_keys.discard(fk)
        conn.commit()

    Base.metadata.drop_all(bind=engine)
    # Drop the per-worker schema if we created one
    if _engine_schema:
        with engine.connect() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{_engine_schema}" CASCADE'))
            conn.commit()


@pytest.fixture()
def db(_setup_test_schema: None) -> Generator[Session, Any, None]:
    """Yield a database session wrapped in a transaction that rolls back after each test.

    Uses a savepoint (nested transaction) so that ``db.commit()`` in seed
    fixtures works correctly — the savepoint is committed, but the outer
    transaction is rolled back, leaving the next test with a clean DB.
    """
    connection = engine.connect()
    transaction = connection.begin()
    # Savepoint lets individual commits work inside the outer transaction
    connection.begin_nested()

    session = TestingSessionLocal(bind=connection)

    yield session

    session.close()
    transaction.rollback()
    connection.close()


# ---------------------------------------------------------------------------
# Override get_db so every route hit during tests uses the test DB
# ---------------------------------------------------------------------------


@pytest.fixture()
def test_client(db: Session) -> Generator[Any, Any, None]:
    """Yield a synchronous TestClient bound to the Postgres test DB.

    Patches database.get_db (used by route handlers) and
    SessionLocal (used directly by some modules) so that all database
    access goes through the test session.
    """
    from app.main import app
    from app import database

    # Patch the DB dependency at the module level

    def _override_get_db() -> Generator[Session, Any, None]:
        yield db

    app.dependency_overrides[database.get_db] = _override_get_db

    # Patch SessionLocal in database.py (used by code that doesn't
    # go through the get_db dependency).
    _original_db_session_local = database.SessionLocal

    def _test_session_local(**kwargs):
        return db

    database.SessionLocal = _test_session_local  # type: ignore[assignment]

    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        yield client

    app.dependency_overrides.clear()
    database.SessionLocal = _original_db_session_local  # type: ignore[assignment]


# ---------------------------------------------------------------------------
# Helper: family factory (family + family wish in one call)
# ---------------------------------------------------------------------------


def make_family(db: Session, family_wish: str, **kwargs):
    """Create a Family row plus its family wish (a wish row) in one call.

    Mirrors the app invariant: every family is created with its family wish
    in the same transaction. Adds and flushes both rows; does **not** commit
    (the test's session/transaction is owned by the test).

    Returns the Family instance.
    """
    from app.models import Family, Wish, WishType

    fam = Family(**kwargs)
    db.add(fam)
    db.flush()
    db.add(Wish(family_id=fam.id, type=WishType.family, description=family_wish))
    return fam


def mark_wish_purchased(db: Session, person_id: int, assigned_to_id: int | None = None, printed: bool = False):
    """Set every purchase-tracking field on a person's first active wish (lowest ID).

    Used by tracking-visibility tests (referrer/family responses must strip
    these fields; admin keeps them). With ``printed=True`` also stamps
    ``printed_at`` (wish-card print state — likewise hidden from referrers
    and families, visible to admin). Commits and returns the wish.

    Requires the person to have at least one active wish (asserts otherwise).
    """
    from datetime import date, datetime, timezone

    from app.models import Wish

    wish = db.query(Wish).filter(Wish.person_id == person_id, Wish.deleted_at.is_(None)).order_by(Wish.id).first()
    assert wish is not None, f"person {person_id} has no active wish"
    when = date(2025, 1, 15)
    wish.purchased_at = when
    wish.purchased_where = "Community Center"
    wish.received_at = when
    wish.purchaser_note = "Great deal"
    wish.assigned_to_id = assigned_to_id
    if printed:
        wish.printed_at = datetime(2025, 1, 15, tzinfo=timezone.utc)
    db.commit()
    db.refresh(wish)
    return wish


# ---------------------------------------------------------------------------
# Helper: create seed data for auth testing
# ---------------------------------------------------------------------------


@pytest.fixture()
def admin_user(db: Session):
    """Create a bootstrap admin user and return it."""
    from app.models import User, UserRole
    from app.auth import get_password_hash

    user = User(
        email="admin@test.com",
        hashed_password=get_password_hash("AdminPass123!"),
        role=UserRole.admin,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def referrer_record(db: Session):
    """Create a Referrer row in the DB."""
    from app.models import Referrer, ReferrerApprovalStatus

    r = Referrer(
        name="Test Referrer",
        family_limit=10,
        phone_number="555-000-0001",
        family_invite_code="KFI-TEST01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(r)
    db.commit()
    db.refresh(r)
    return r


@pytest.fixture()
def referrer_user(db: Session, referrer_record):
    """Create a referrer-role User linked to the Referrer record."""
    from app.models import User, UserRole
    from app.auth import get_password_hash

    user = User(
        email="referrer@test.com",
        hashed_password=get_password_hash("RefPass1234!"),
        role=UserRole.referrer,
        referrer_id=referrer_record.id,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def family_record(db: Session):
    """Create a Family row."""
    from app.models import FamilyVerificationStatus

    f = make_family(
        db,
        family_name="TestFamily",
        family_wish="World peace",
        contact_name="Contact Person",
        phone_number="555-000-0000",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(f)
    db.commit()
    db.refresh(f)
    return f


@pytest.fixture()
def family_user(db: Session, family_record):
    """Create a family-role User linked to the Family record."""
    from app.models import User, UserRole
    from app.auth import get_password_hash

    user = User(
        email="family@test.com",
        hashed_password=get_password_hash("FamPass1234!"),
        role=UserRole.family,
        family_id=family_record.id,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# ---------------------------------------------------------------------------
# Helper: log in as a user and return the response JSON
# ---------------------------------------------------------------------------


def login_as(client: Any, email: str, password: str) -> dict:
    """POST to /api/auth/login and return the response JSON."""
    return client.post("/api/auth/login", json={"email": email, "password": password}).json()


# ---------------------------------------------------------------------------
# Phase 1 fixtures — Referrer + Family + Person trees for admin CRUD tests
# ---------------------------------------------------------------------------


@pytest.fixture()
def referrer_with_families(db: Session, referrer_record):
    """Create a Referrer with 1-2 Family rows."""
    from app.models import FamilyVerificationStatus

    f1 = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Smith Family",
        family_wish="A new roof",
        contact_name="Jane Smith",
        phone_number="555-010-0101",
        verification_status=FamilyVerificationStatus.verified,
    )
    f2 = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Jones Family",
        family_wish="Warm clothes",
        contact_name="Bob Jones",
        phone_number="555-010-0102",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add_all([f1, f2])
    db.commit()
    db.refresh(f1)
    db.refresh(f2)
    return {"referrer": referrer_record, "families": [f1, f2]}


@pytest.fixture()
def family_with_people(db: Session, family_record):
    """Create a Family with 1-2 Person rows, each with wishes."""
    from app.models import Person, PersonRole, Wish, WishType

    p1 = Person(
        family_id=family_record.id,
        given_name="Alice",
        age=8,
        role=PersonRole.son,
    )
    p2 = Person(
        family_id=family_record.id,
        given_name="Charlie",
        age=12,
        role=PersonRole.son,
    )
    db.add_all([p1, p2])
    db.flush()

    w1a = Wish(person_id=p1.id, type=WishType.practical, description="A backpack")
    w1b = Wish(person_id=p1.id, type=WishType.fun, description="A doll")
    w2a = Wish(person_id=p2.id, type=WishType.practical, description="New shoes")
    w2b = Wish(person_id=p2.id, type=WishType.fun, description="A football")
    db.add_all([w1a, w1b, w2a, w2b])
    db.commit()
    db.refresh(p1)
    db.refresh(p2)
    return {"family": family_record, "people": [p1, p2]}


# ---------------------------------------------------------------------------
# Phase 3 fixtures — Self-service trees for referrer/family ownership tests
# ---------------------------------------------------------------------------


@pytest.fixture()
def referrer_with_full_tree(db: Session):
    """Referrer with 1 Family + 1 Person, plus a referrer-role User.

    Returns a dict with keys: referrer, family, person, user.
    """
    from app.models import FamilyVerificationStatus, Person, PersonRole, Referrer, ReferrerApprovalStatus, User, UserRole
    from app.auth import get_password_hash

    ref = Referrer(
        name="Tree Referrer",
        family_limit=5,
        phone_number="555-100-1000",
        family_invite_code="KFI-TREE01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)

    fam = make_family(
        db,
        referrer_id=ref.id,
        family_name="Tree Family",
        family_wish="A new home",
        contact_name="Tree Contact",
        phone_number="555-100-1001",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    person = Person(
        family_id=fam.id,
        given_name="Tree Person",
        age=10,
        role=PersonRole.son,
    )
    db.add(person)
    db.flush()

    from app.models import Wish, WishType

    w1 = Wish(person_id=person.id, type=WishType.practical, description="A bike")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A game")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(person)

    user = User(
        email="tree_referrer@test.com",
        hashed_password=get_password_hash("TreeRef1234!"),
        role=UserRole.referrer,
        referrer_id=ref.id,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return {"referrer": ref, "family": fam, "person": person, "user": user}


@pytest.fixture()
def another_referrer(db: Session):
    """Second Referrer + referrer-role User (for 403 cross-referrer tests).

    Returns a dict with keys: referrer, user.
    """
    from app.models import Referrer, ReferrerApprovalStatus, User, UserRole
    from app.auth import get_password_hash

    ref = Referrer(
        name="Another Referrer",
        family_limit=5,
        phone_number="555-200-2000",
        family_invite_code="KFI-ANOT01",
        approval_status=ReferrerApprovalStatus.approved,
    )
    db.add(ref)
    db.commit()
    db.refresh(ref)

    user = User(
        email="another_referrer@test.com",
        hashed_password=get_password_hash("AnotherRef1234!"),
        role=UserRole.referrer,
        referrer_id=ref.id,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return {"referrer": ref, "user": user}


@pytest.fixture()
def another_family(db: Session, referrer_record):
    """Second Family + family-role User (for 403 cross-family tests).

    Returns a dict with keys: family, user.
    """
    from app.models import FamilyVerificationStatus, User, UserRole
    from app.auth import get_password_hash

    fam = make_family(
        db,
        referrer_id=referrer_record.id,
        family_name="Another Family",
        family_wish="A computer",
        contact_name="Another Contact",
        phone_number="555-200-2001",
        verification_status=FamilyVerificationStatus.verified,
    )
    db.add(fam)
    db.commit()
    db.refresh(fam)

    user = User(
        email="another_family@test.com",
        hashed_password=get_password_hash("AnotherFam1234!"),
        role=UserRole.family,
        family_id=fam.id,
        display_name=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return {"family": fam, "user": user}


@pytest.fixture()
def person_in_another_family(db: Session, another_family):
    """Person in another_family (for 403 cross-family person tests).

    Returns a dict with keys: family, person.
    """
    from app.models import Person, PersonRole

    fam = another_family["family"]
    person = Person(
        family_id=fam.id,
        given_name="Another Person",
        age=7,
        role=PersonRole.son,
    )
    db.add(person)
    db.flush()

    from app.models import Wish, WishType

    w1 = Wish(person_id=person.id, type=WishType.practical, description="A jacket")
    w2 = Wish(person_id=person.id, type=WishType.fun, description="A toy")
    db.add_all([w1, w2])
    db.commit()
    db.refresh(person)

    return {"family": fam, "person": person}
