import enum
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    func,
    text,
    Enum as SAEnum,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.database import Base


# ---------------------------------------------------------------------------
# Auth models
# ---------------------------------------------------------------------------

# Width of User.display_name. Derived names (email local-part) and longer
# source fields (e.g. the 60-char Referrer.name) are clamped to this in the
# User.display_name validator so inserts never exceed the column.
DISPLAY_NAME_MAX_LENGTH = 40

# Column-width limits for the free-text fields the CSV import validates.
# The JSON API mirrors these as pydantic max_length; csv_import row-errors
# values that would overflow the column instead of failing the whole import.
PHONE_NUMBER_MAX_LENGTH = 20
REFERRER_NAME_MAX_LENGTH = 60
FAMILY_NAME_MAX_LENGTH = 40
CONTACT_NAME_MAX_LENGTH = 40
FAMILY_BIO_MAX_LENGTH = 400
ADDRESS_MAX_LENGTH = 200
GIVEN_NAME_MAX_LENGTH = 40
PERSON_NOTE_MAX_LENGTH = 400
WISH_DESCRIPTION_MAX_LENGTH = 100
WISH_SIZE_MAX_LENGTH = 20
WISH_COLOR_MAX_LENGTH = 20


class UserRole(str, enum.Enum):
    admin = "admin"
    referrer = "referrer"
    family = "family"
    purchaser = "purchaser"
    delivery = "delivery"
    donor = "donor"


def default_display_name_from_email(email: str | None) -> str:
    """Derive a default display name from the email local-part.

    Capitalizes the first character, e.g. ``sarah.chen@example.com`` → ``"Sarah.chen"``.
    """
    local = email.split("@")[0] if email else ""
    return local[:1].upper() + local[1:]


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        # Explicitly name the FK to family so SQLAlchemy can resolve the
        # circular dependency (users.family_id → family.id ↔ family.delivery_user_id → users.id)
        # during DROP ALL at test teardown.
        ForeignKeyConstraint(
            ["family_id"],
            ["family.id"],
            name="fk_users_family_id",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    email: Mapped[str] = mapped_column(String(120), unique=True, nullable=False, index=True)

    @validates("email")
    def _normalize_email(self, _key: str, value: str) -> str:
        """Always store email in lowercase for consistent lookups."""
        return value.strip().lower()

    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(DISPLAY_NAME_MAX_LENGTH), nullable=False)
    role: Mapped[UserRole] = mapped_column(SAEnum(UserRole, name="user_role", create_constraint=True), nullable=False)
    referrer_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("referrer.id", ondelete="SET NULL"), nullable=True)

    @validates("display_name")
    def _default_display_name(self, _key: str, value: str | None) -> str:
        """Ensure display_name always has a value and fits the column.

        If not provided or empty, defaults to the email local-part with the
        first letter capitalized (e.g. ``sarah.chen@example.com`` → ``"Sarah.chen"``).
        Longer values are clamped to ``DISPLAY_NAME_MAX_LENGTH`` — e.g. a
        60-char referrer name or a name derived from a long email local-part —
        so no insert path can exceed the column width.
        """
        if not value:
            value = default_display_name_from_email(self.email)
        return value[:DISPLAY_NAME_MAX_LENGTH]

    family_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # Relationships to existing domain models
    referrer_obj: Mapped["Referrer | None"] = relationship("Referrer", foreign_keys=[referrer_id], backref="users")
    family_obj: Mapped["Family | None"] = relationship("Family", foreign_keys=[family_id], backref="users")


class ReferrerInviteToken(Base):
    """One-time invite codes that admins generate for referrer self-registration.

    When ``locked_email`` is set the code can only be redeemed by that exact
    email address, enabling pre-filled / locked invite flows.
    """

    __tablename__ = "referrer_invite_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    code: Mapped[str] = mapped_column(String(10), nullable=False, unique=True, index=True)
    family_limit: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    locked_email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    redeemed_by_user_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id"), nullable=True)
    redeemed_by_referrer_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("referrer.id"), nullable=True)
    created_by_admin_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"), nullable=False)

    # Relationships
    created_by_admin: Mapped["User"] = relationship("User", foreign_keys=[created_by_admin_id])


class PasswordResetToken(Base):
    """One-time tokens for password-reset flow."""

    __tablename__ = "password_reset_tokens"
    __table_args__ = (
        # Invalidation queries filter on user_id (the leading column);
        # used_at is still read by the one-shot lookup and legacy consumed rows.
        Index("ix_password_reset_tokens_user_id_used_at", "user_id", "used_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship("User", backref="reset_tokens")


class ReferrerApprovalStatus(str, enum.Enum):
    """Approval state for referrers who self-register via unlocked invite codes."""

    pending = "pending"
    approved = "approved"
    rejected = "rejected"


class Referrer(Base):
    __tablename__ = "referrer"
    __table_args__ = (
        # Explicitly name the FK back to users so SQLAlchemy can resolve the
        # circular dependency (users.referrer_id → referrer.id ↔ referrer.approved_by_admin_id → users.id)
        # during DROP ALL at test teardown.
        ForeignKeyConstraint(
            ["approved_by_admin_id"],
            ["users.id"],
            name="fk_referrer_approved_by_admin_id",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(REFERRER_NAME_MAX_LENGTH), nullable=False)
    family_limit: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    phone_number: Mapped[str] = mapped_column(String(PHONE_NUMBER_MAX_LENGTH), nullable=False)
    # When this referrer's referred families' gifts should be picked up — the
    # referrer handles pickup and the last leg for all of their families.
    pickup_window: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    family_invite_code: Mapped[str] = mapped_column(String(10), nullable=False, unique=True, index=True)
    approval_status: Mapped[ReferrerApprovalStatus] = mapped_column(
        SAEnum(ReferrerApprovalStatus, name="referrer_approval_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )
    approved_by_admin_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    families: Mapped[list["Family"]] = relationship("Family", back_populates="referrer")
    approved_by_admin: Mapped["User | None"] = relationship("User", foreign_keys=[approved_by_admin_id])


class FamilyVerificationStatus(str, enum.Enum):
    """Verification state for families that self-register via invite.

    The referrer confirms that a referred family is one they intended to
    refer (families sometimes share invite codes).
    """

    pending = "pending"
    verified = "verified"
    rejected = "rejected"


class WishLockLevel(str, enum.Enum):
    """Three-tier wish approval lock.

    * ``family`` — family can edit freely; referrer/admin can also edit.
    * ``referrer`` — family is locked out; referrer and admin can edit.
    * ``admin`` — only admin can edit (family and referrer locked out).
    """

    family = "family"
    referrer = "referrer"
    admin = "admin"


class WishApprovalStatus(str, enum.Enum):
    """Derived wish approval workflow state (sent by the API in place of the raw lock level).

    * ``entering_wishes`` — family is still adding people/wishes (or revising
      after a referrer rejection); no review request pending.
    * ``waiting_referrer`` — family requested review; referrer hasn't acted.
    * ``waiting_admin`` — referrer approved; admin hasn't (or admin rejected
      and the referrer hasn't re-submitted).
    * ``fully_approved`` — admin approved; wishes visible to donors.
    """

    entering_wishes = "entering_wishes"
    waiting_referrer = "waiting_referrer"
    waiting_admin = "waiting_admin"
    fully_approved = "fully_approved"


# Column width of Family.delivery_method — the free-text handoff note. Not
# CSV-imported, so it lives here rather than in the import-validated block
# above (same shape as EMAIL_IMAGE_LABEL_MAX_LENGTH); the JSON API mirrors it
# as a pydantic max_length and the frontend caps its input to match
# (DELIVERY_METHOD_MAX_LENGTH in src/lib/constants.ts).
DELIVERY_METHOD_MAX_LENGTH = 60


class Family(Base):
    __tablename__ = "family"
    __table_args__ = (
        # Queries always filter (referrer_id, deleted_at) together —
        # e.g. referrer list_families, family_limit check, build_referrer_detail.
        Index("ix_family_referrer_id_deleted_at", "referrer_id", "deleted_at"),
        # Explicitly name the FK back to users so SQLAlchemy can resolve the
        # circular dependency (users.family_id → family.id ↔ family.delivery_user_id → users.id)
        # during DROP ALL at test teardown.
        ForeignKeyConstraint(
            ["delivery_user_id"],
            ["users.id"],
            name="fk_family_delivery_user_id",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)

    referrer_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("referrer.id", ondelete="SET NULL"),
        nullable=True,
    )
    family_name: Mapped[str] = mapped_column(String(FAMILY_NAME_MAX_LENGTH), nullable=False)
    bio: Mapped[str | None] = mapped_column(String(FAMILY_BIO_MAX_LENGTH), nullable=True)
    address: Mapped[str] = mapped_column(String(ADDRESS_MAX_LENGTH), nullable=False, server_default="none")
    phone_number: Mapped[str] = mapped_column(String(PHONE_NUMBER_MAX_LENGTH), nullable=False, server_default="")
    contact_name: Mapped[str] = mapped_column(String(CONTACT_NAME_MAX_LENGTH), nullable=False)
    verification_status: Mapped[FamilyVerificationStatus] = mapped_column(
        SAEnum(FamilyVerificationStatus, name="family_verification_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )

    # Cash-only lock (admin-set): shopping for this family has started, so new
    # gift claims are blocked while cash sponsorships stay open. Donors see an
    # "(already shopping)" marker. Admin-write only (AdminFamilyUpdate).
    cash_only: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))

    # How this family's gifts reach them — free text, so admins can record
    # anything ("Pick-up" and "Delivery" are the common values the UI
    # suggests, never an enforced vocabulary). NULL means not set: whitespace-
    # only input is stored as NULL on both the create and the clear paths.
    # Admin-write (FamilyCreate / AdminFamilyUpdate); read by admins and
    # delivery people only — never emitted to referrer, family, or donor views.
    delivery_method: Mapped[str | None] = mapped_column(String(DELIVERY_METHOD_MAX_LENGTH), nullable=True, default=None)

    # Wish approval workflow fields
    wish_lock_level: Mapped[WishLockLevel] = mapped_column(
        SAEnum(WishLockLevel, name="wish_lock_level", create_constraint=True),
        server_default="family",
        nullable=False,
    )
    wish_review_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    wish_rejection_reason: Mapped[str | None] = mapped_column(String(400), nullable=True, default=None)

    # Internal notes visible only to referrers and admins
    referrer_notes: Mapped[str | None] = mapped_column(String(1000), nullable=True, default=None)

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    @property
    def wish_approval_status(self) -> WishApprovalStatus:
        """Derived approval workflow position (see :class:`WishApprovalStatus`)."""
        if self.wish_lock_level == WishLockLevel.admin:
            return WishApprovalStatus.fully_approved
        if self.wish_lock_level == WishLockLevel.referrer:
            return WishApprovalStatus.waiting_admin
        if self.wish_review_requested_at is not None:
            return WishApprovalStatus.waiting_referrer
        return WishApprovalStatus.entering_wishes

    referrer: Mapped["Referrer | None"] = relationship("Referrer", back_populates="families")
    persons: Mapped[list["Person"]] = relationship("Person", back_populates="family", cascade="all, delete-orphan")
    family_wishes: Mapped[list["Wish"]] = relationship("Wish", back_populates="family", cascade="all, delete-orphan")

    # Delivery assignment — many families can share one delivery person
    delivery_user_id: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
    )
    delivery_user: Mapped["User | None"] = relationship("User", foreign_keys=[delivery_user_id])


class PersonRole(str, enum.Enum):
    """A person's family role, chosen by whoever enters the person.

    Stored lowercase (like the other role/status enums); the UI capitalizes
    for display. Member names and values match, so SQLAlchemy's default
    name-based enum labels are identical to the stored values.
    """

    son = "son"
    daughter = "daughter"
    grandson = "grandson"
    granddaughter = "granddaughter"
    mother = "mother"
    father = "father"
    grandfather = "grandfather"
    grandmother = "grandmother"
    aunt = "aunt"
    uncle = "uncle"
    cousin = "cousin"
    nephew = "nephew"
    niece = "niece"
    cat = "cat"
    dog = "dog"


class Person(Base):
    __tablename__ = "person"
    __table_args__ = (
        # Queries always filter (family_id, deleted_at) together —
        # e.g. build_family_detail, list_family_people, list_people.
        Index("ix_person_family_id_deleted_at", "family_id", "deleted_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    family_id: Mapped[int] = mapped_column(Integer, ForeignKey("family.id"), nullable=False)
    given_name: Mapped[str] = mapped_column(String(GIVEN_NAME_MAX_LENGTH), nullable=False)
    role: Mapped[PersonRole] = mapped_column(SAEnum(PersonRole, name="person_role", create_constraint=True), nullable=False)
    age: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str] = mapped_column(String(PERSON_NOTE_MAX_LENGTH), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    family: Mapped["Family"] = relationship("Family", back_populates="persons")
    wishes: Mapped[list["Wish"]] = relationship("Wish", back_populates="person")

    @validates("given_name")
    def _capitalize_name_fields(self, key: str, value: str | None) -> str | None:
        """Always store given_name with the first letter capitalized."""
        if value:
            return value[:1].upper() + value[1:]
        return value


class WishType(str, enum.Enum):
    """Wish type determined by person age, plus the family-level wish.

    Adults (18+) get one ``adult`` wish.
    Children (under 18) get one ``practical`` and one ``fun`` wish.
    Every family has one ``family`` wish, bound to the family (no person).
    """

    adult = "adult"
    practical = "practical"
    fun = "fun"
    family = "family"


class Wish(Base):
    __tablename__ = "wish"
    __table_args__ = (
        # Partial unique index: only one active wish per (person_id, type).
        # Soft-deleted wishes (deleted_at IS NOT NULL) are excluded so new
        # wishes can reuse the same (person_id, type) combination.
        Index(
            "uq_wish_person_type_active",
            "person_id",
            "type",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        # Partial unique index: at most one active family wish per family.
        Index(
            "uq_wish_family_type_active",
            "family_id",
            "type",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("ix_wish_person_id_deleted_at", "person_id", "deleted_at"),
        Index("ix_wish_family_id_deleted_at", "family_id", "deleted_at"),
        # A wish belongs to exactly one owner: a person or a family.
        CheckConstraint("((person_id IS NOT NULL) <> (family_id IS NOT NULL))", name="ck_wish_exactly_one_owner"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    person_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("person.id"), nullable=True)
    family_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("family.id"), nullable=True)
    type: Mapped[WishType] = mapped_column(SAEnum(WishType, name="wish_type", create_constraint=True), nullable=False)
    description: Mapped[str] = mapped_column(String(WISH_DESCRIPTION_MAX_LENGTH), nullable=False)
    size: Mapped[str | None] = mapped_column(String(WISH_SIZE_MAX_LENGTH), nullable=True)
    color: Mapped[str | None] = mapped_column(String(WISH_COLOR_MAX_LENGTH), nullable=True)
    assigned_to_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id"), nullable=True)
    # Pure dates (no time-of-day) — Pacific calendar days per config.py.
    purchased_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    purchased_where: Mapped[str | None] = mapped_column(String(200), nullable=True)
    received_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    purchaser_note: Mapped[str | None] = mapped_column(String(400), nullable=True)
    # When the wish card was last marked printed (explicit action — the sheet
    # pages and list pages never stamp it on read).
    printed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    person: Mapped["Person | None"] = relationship("Person", back_populates="wishes")
    family: Mapped["Family | None"] = relationship("Family", back_populates="family_wishes")
    assigned_to: Mapped["User | None"] = relationship("User", foreign_keys=[assigned_to_id])


class RefreshToken(Base):
    """Server-side refresh token tracking for security.

    Each issued refresh token is recorded here.  On rotation (the /refresh
    endpoint) the old row is stamped with ``rotated_at`` instead of deleted,
    so a concurrent client that still holds the pre-rotation token (the
    browser cookie jar is shared across tabs) is tolerated for a short grace
    window after rotation.  Rows outside the window (or past their expiry)
    are garbage-collected on the next refresh.  Logout and password-change
    hard-delete rows, ending the session for good.
    """

    __tablename__ = "refresh_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    token: Mapped[str] = mapped_column(String(512), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship("User", backref="refresh_tokens")


class EmailKind(str, enum.Enum):
    """Type of email the application sends (log category)."""

    family_invite = "family_invite"
    referrer_invite = "referrer_invite"
    # Re-send of an email-locked referrer invite that hasn't been redeemed
    # yet (the "send reminder" action — see admin_invites.remind_invite).
    referrer_invite_reminder = "referrer_invite_reminder"
    password_reset = "password_reset"
    family_pending = "family_pending"
    family_verified = "family_verified"
    family_rejected = "family_rejected"
    referrer_approved = "referrer_approved"
    referrer_rejected = "referrer_rejected"
    claim_confirmation = "claim_confirmation"
    admin_failure_notice = "admin_failure_notice"
    # Cash sponsorship payment flow (Zeffy): "please pay" nudge at checkout /
    # gifts→cash toggle, confirmation when a payment is applied, and the
    # expiry notice when an unpaid claim is swept.
    payment_request = "payment_request"
    payment_confirmed = "payment_confirmed"
    payment_expired = "payment_expired"
    # Staff notice: a donor's pending cash cart exceeded
    # LARGE_CASH_CLAIM_NOTIFY_THRESHOLD families at checkout (cash is
    # intentionally uncapped — this is the large-cart tripwire, see
    # donor_routes checkout).
    large_cash_claim_notice = "large_cash_claim_notice"
    # Staff notice: a donor (or another claim-capable actor) cancelled a
    # sponsorship, freeing the family for someone else to sponsor. An admin
    # cancelling their own work sends nothing — see mail.py.
    claim_cancellation_notice = "claim_cancellation_notice"
    # Freeform email an admin hand-wrote and sent to any recipient.
    custom_message = "custom_message"
    # Admin email campaign: one slow-drip batch send to selected roles /
    # manual addresses (see EmailCampaign).
    campaign = "campaign"


class EmailStatus(str, enum.Enum):
    """Outcome of an email send attempt.

    * ``sent`` — the SMTP send succeeded.
    * ``failed`` — the send was blocked or errored (``failure_reason`` set).
    * ``reset`` — an admin cleared the record via reset-sent-emails so the
      send no longer counts toward rate limits.
    """

    sent = "sent"
    failed = "failed"
    reset = "reset"


class SentEmail(Base):
    """Log of every email send attempt made by the application.

    ``user_id`` is the *actor* whose action triggered the send (e.g. a
    referrer sending a family invite, an admin approving a referrer) —
    NULL for unauthenticated requests (e.g. password reset).

    ``subject`` / ``body_html`` / ``cc_emails`` / ``bcc_emails`` record the
    sent email itself (body as passed to ``send_email`` — pre brand-chrome,
    envelope as requested, normalized) so the admin history view can show
    what went out. Only ``custom_message`` rows carry these — the other
    kinds hold fixed template bodies and would just waste space — and all
    four are NULL on rows logged before recording began.

    Referrer invite rate limits only count rows with
    ``kind == family_invite AND status == 'sent'``.
    """

    __tablename__ = "sent_emails"
    __table_args__ = (
        Index("ix_sent_emails_user_sent", "user_id", "sent_at"),
        Index("ix_sent_emails_recipient_sent", "recipient_email", "sent_at"),
        Index("ix_sent_emails_kind_sent", "kind", "sent_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    recipient_email: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[EmailKind] = mapped_column(SAEnum(EmailKind, name="email_kind", create_constraint=True), nullable=False)
    status: Mapped[EmailStatus] = mapped_column(SAEnum(EmailStatus, name="email_status", create_constraint=True), nullable=False)
    failure_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # The sent subject (admin history view; only custom-message rows carry
    # one — NULL elsewhere, incl. pre-recording rows).
    subject: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # The rendered body as passed to send_email (pre brand-chrome — the
    # admin history view renders it inside the shared preview frame). Deferred:
    # only the drill-in reads it.
    body_html: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    # Whether the unsubscribe footer was included on the actual send (the
    # footer-less kinds — replies, notifications — omit it). The history
    # preview mirrors what went out, so it needs this even for kinds whose
    # body isn't stored.
    include_unsubscribe_link: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=text("true"))
    # The requested CC / BCC envelope, normalized (strip + lower, deduped)
    # — stored even on blocked attempts so the log shows what was addressed;
    # NULL when nothing was requested.
    cc_emails: Mapped[list | None] = mapped_column(JSON, nullable=True)
    bcc_emails: Mapped[list | None] = mapped_column(JSON, nullable=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    @validates("recipient_email")
    def _normalize_email(self, _key: str, value: str) -> str:
        return value.strip().lower()


class EmailInboxState(Base):
    """Single-row high-water mark for the received-email poller.

    ``last_uid`` is the highest IMAP UID already processed — including UIDs
    that were fetched but deliberately not stored (own-address senders, auto
    replies), so those are never re-fetched. The row is created on the
    poller's first run; a missing row means "baseline" — the poller records
    the mailbox's current state and stores nothing, so mail that predates
    the feature is never imported.
    """

    __tablename__ = "email_inbox_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False, default=1)
    last_uid: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class ReceivedEmail(Base):
    """Emails received at the org address, mirrored from the mailbox over IMAP.

    Append-only mirror written by the ingestion poller (``received_emails``):
    rows are never soft-deleted, and the mailbox itself is never modified
    (messages are fetched without touching their flags). ``message_id`` is
    the dedupe key — one row per Message-ID (a UID-derived fallback for the
    rare message without one). ``read_at`` is the admin's read
    acknowledgment (unread = NULL); ``replied_at``/``replied_sent_email_id``
    link the reply through its ``SentEmail`` log row.

    Column widths are deliberately generous and every stored value is
    clamped at ingestion: senders control these headers and an over-long
    value must never break the poll batch.
    """

    __tablename__ = "received_emails"
    __table_args__ = (
        Index("uq_received_emails_message_id", "message_id", unique=True),
        Index("ix_received_emails_received_at", "received_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # IMAP UID in the org mailbox (never reused by the server; not unique
    # across mailboxes, hence the separate message_id dedupe key).
    imap_uid: Mapped[int] = mapped_column(BigInteger, nullable=False)
    message_id: Mapped[str] = mapped_column(String(998), nullable=False)
    from_email: Mapped[str] = mapped_column(String(320), nullable=False)
    from_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    to_email: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(998), nullable=True)
    # Best plain-text part, as decoded by the ingestion poller; inbound HTML
    # parts are dropped there (untrusted markup, no sanitizer in the stack).
    # Deferred: only the drill-in reads it.
    text_body: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Admin read acknowledgment; NULL means unread (banner shows the count).
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    replied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # The reply's SentEmail row (kind ``custom``) — NULL until replied.
    replied_sent_email_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("sent_emails.id", ondelete="SET NULL"), nullable=True, default=None
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    @validates("from_email", "to_email")
    def _normalize_email(self, _key: str, value: str) -> str:
        return value.strip().lower()


class EmailPreference(Base):
    """Unsubscribe blocklist — rows created when a user clicks an unsubscribe link."""

    __tablename__ = "email_preferences"

    email: Mapped[str] = mapped_column(String(120), primary_key=True, index=True)
    unsubscribed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# ---------------------------------------------------------------------------
# Email images (the admin picture library)
# ---------------------------------------------------------------------------

# Column width of EmailImage.label — the admin-facing name, which doubles as
# the <img> alt text a message marker renders (see email_images.IMAGE_MARKER_RE).
EMAIL_IMAGE_LABEL_MAX_LENGTH = 120


class EmailImage(Base):
    """A picture an admin uploaded for use in emails they compose.

    The library a composed message draws from: a message carries a marker
    naming one of these (``{{image:<url_token>}}`` — see
    ``email_images``), and the shared renderer swaps it for an ``<img>``
    pointing at the public serving URL. Bytes live in Postgres rather than on
    a volume so backups and multi-worker deploys cover them unchanged.

    ``url_token`` — not ``id`` — is what the public URL carries: the serving
    endpoint is unauthenticated and a library picture can show a family's
    home, so sequential ids would be enumerable.

    ``data`` is deferred (only the serving endpoint reads it) and its content
    type comes from the *sniffed* bytes, never the client's declaration.

    Deleting a picture is a hard delete: the row goes, its URL stops serving
    the bytes (it switches to a friendly "picture unavailable" placeholder),
    and a message still carrying the marker renders without the picture.
    Copies a mail client already cached cannot be retracted — see
    ``email_images.get_email_image`` for the cache policies and the caveat.
    """

    __tablename__ = "email_images"
    __table_args__ = (Index("uq_email_images_url_token", "url_token", unique=True),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # Unguessable public key (see the docstring) — the only part of the URL.
    url_token: Mapped[str] = mapped_column(String(32), nullable=False)
    # Admin-facing name; also the alt text the marker renders.
    label: Mapped[str] = mapped_column(String(EMAIL_IMAGE_LABEL_MAX_LENGTH), nullable=False)
    # Sniffed from the bytes at upload (see email_images.sniff_content_type).
    content_type: Mapped[str] = mapped_column(String(50), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    # The admin who uploaded it. SET NULL like SentEmail.user_id.
    created_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


# ---------------------------------------------------------------------------
# Email campaigns (admin batch email)
# ---------------------------------------------------------------------------


class RecipientSegment(str, enum.Enum):
    """State-aware recipient audiences a campaign can target.

    Like ``UserRole`` and ``DeadlineType``, the set is defined in code —
    admins select from it, they don't create it. Each segment is a (state
    predicate, user mapping) resolved at send time (see
    ``email_campaigns.SEGMENT_RESOLVERS``):

    * ``families_not_submitted_for_review`` — families still at the family
      lock with no review request pending (a referrer rejection sends the
      family back there; an admin rejection keeps it at the referrer lock
      until the referrer re-submits). Recipients: the families' user
      accounts.
    * ``referrers_families_not_submitted`` — referrers with at least one
      family still at the family lock (not yet approved into review),
      whether or not the family has requested it. Recipients: the
      referrers' user accounts.
    * ``donors_unfulfilled_gift_claims`` — accounts with an active gift
      claim not yet fulfilled (claims can be made by any claim-capable
      role, not only ``donor``). Recipients: the claim donor accounts.
    """

    families_not_submitted_for_review = "families_not_submitted_for_review"
    referrers_families_not_submitted = "referrers_families_not_submitted"
    donors_unfulfilled_gift_claims = "donors_unfulfilled_gift_claims"


class EmailCampaignStatus(str, enum.Enum):
    """Lifecycle of an admin email campaign.

    * ``draft`` — saved, not yet active. Carries the raw selection
      (``roles`` + ``segments`` + ``extra_emails``) and no recipient rows;
      activation flips it to ``pending`` (resolving the recipients then,
      or at send time for a future ``scheduled_for``).
    * ``pending`` — activated, not yet picked up by the delivery worker
      (or picked up but not yet due — see ``scheduled_for``). A campaign
      with a future ``scheduled_for`` starts here unresolved (no recipient
      rows): the worker resolves its selection at send time, completing it
      with zero sent if nothing matches then, or canceling it if the set
      exceeds the cap.
    * ``sending`` — the worker has started delivering recipients.
    * ``completed`` — every recipient row is processed (sent or failed).
    * ``canceled`` — an admin canceled it; its pending recipients were
      flipped to ``canceled``.
    """

    draft = "draft"
    pending = "pending"
    sending = "sending"
    completed = "completed"
    canceled = "canceled"


class EmailCampaignRecipientSource(str, enum.Enum):
    """How a recipient got onto a campaign: resolved from a selected role,
    resolved from a selected state segment, or typed in by the admin by
    hand."""

    role = "role"
    segment = "segment"
    manual = "manual"


class EmailCampaignRecipientStatus(str, enum.Enum):
    """Outcome of one recipient in a campaign.

    * ``pending`` — not yet attempted.
    * ``sent`` — the SMTP send succeeded.
    * ``failed`` — blocked or errored (``failure_reason`` mirrors the
      ``send_email`` reason string, e.g. ``unsubscribed`` / ``smtp_error``).
    * ``canceled`` — the campaign was canceled before this row was reached.
    """

    pending = "pending"
    sent = "sent"
    failed = "failed"
    canceled = "canceled"


class EmailCampaign(Base):
    """An admin's batch email: one subject + plain-text message, delivered
    slowly over time to a snapshot of recipients (see
    ``EmailCampaignRecipient``).

    A ``draft`` campaign carries the *raw* selection (``roles`` +
    ``segments`` + ``extra_emails``) with no recipient rows; activation
    (send/schedule) resolves the recipients and freezes the snapshot — so a
    draft sent later emails the users existing *then*, not at draft time.
    A campaign with a future ``scheduled_for`` (created or activated with
    one) carries the raw selection and stays unresolved (no rows) until
    the worker reaches its time: the snapshot freezes at send time, so a
    state segment matches who is in that state *then*. Once resolved the
    recipient set is frozen (soft-deleted users excluded), and the delivery
    worker never re-queries roles or segments.

    ``scheduled_for`` (NULL = send ASAP) is the earliest send time: the
    worker only picks a campaign up once it is due. No ``deleted_at`` — an
    activated campaign is an immutable audit record; the only post-activation
    mutations are edit-while-nothing-settled and cancel. A draft (nothing
    ever sent) is hard-deletable, as it holds no audit record.
    """

    __tablename__ = "email_campaigns"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # The acting admin. SET NULL like SentEmail.user_id: the campaign row
    # survives even if the admin account is ever hard-deleted.
    created_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    # Plain text only — rendered to escaped HTML at send time by the shared
    # renderer (see mail.render_custom_message_html).
    message: Mapped[str] = mapped_column(String(5000), nullable=False)
    status: Mapped[EmailCampaignStatus] = mapped_column(
        SAEnum(EmailCampaignStatus, name="email_campaign_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )
    # The selected roles — for audit display on activated campaigns (the
    # recipient rows are the truth of who was (and was not) emailed) and as
    # the role half of the raw selection on drafts (activation re-resolves
    # it).
    roles: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # The selected state segments (``RecipientSegment`` values) — the
    # segment half of the raw selection, same audit/draft semantics as
    # ``roles``.
    segments: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # The manual (typed-in) addresses of the selection — the address half
    # of the raw selection on drafts, retained after activation for audit
    # and edit prefill (the recipient rows are the truth of who was
    # emailed).
    extra_emails: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # Earliest send time (UTC). NULL = send as soon as the worker can reach
    # the campaign. The delivery worker skips campaigns whose time has not
    # come; a past time is simply due now.
    scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # Progress counters, maintained transactionally with the recipient rows by
    # the delivery worker and the cancel path. 0 for drafts (no rows).
    # pending/canceled are derived (total - sent - failed - <other>) by the
    # response builders.
    total_recipients: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sent_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)

    # Relationships
    creator: Mapped["User | None"] = relationship("User", foreign_keys=[created_by])
    recipients: Mapped[list["EmailCampaignRecipient"]] = relationship(
        "EmailCampaignRecipient", back_populates="campaign", cascade="all, delete-orphan"
    )


class EmailCampaignRecipient(Base):
    """One resolved recipient of a campaign (snapshot row, not a live user).

    ``user_id`` is set whenever the address belongs to an account —
    including a manual entry that happens to match one (the explicit entry
    wins ``source = manual``; the account id is kept so the recipient row
    can show the account name). It is NULL only for manual addresses no
    account belongs to.
    """

    __tablename__ = "email_campaign_recipients"
    __table_args__ = (
        # The delivery worker claims the lowest-id pending row per campaign.
        Index("ix_email_campaign_recipients_campaign_status", "campaign_id", "status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    campaign_id: Mapped[int] = mapped_column(Integer, ForeignKey("email_campaigns.id", ondelete="CASCADE"), nullable=False)
    email: Mapped[str] = mapped_column(String(120), nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    source: Mapped[EmailCampaignRecipientSource] = mapped_column(
        SAEnum(EmailCampaignRecipientSource, name="email_campaign_recipient_source", create_constraint=True),
        nullable=False,
    )
    status: Mapped[EmailCampaignRecipientStatus] = mapped_column(
        SAEnum(EmailCampaignRecipientStatus, name="email_campaign_recipient_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )
    failure_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)

    @validates("email")
    def _normalize_email(self, _key: str, value: str) -> str:
        return value.strip().lower()

    # Relationships
    campaign: Mapped["EmailCampaign"] = relationship("EmailCampaign", back_populates="recipients")


# ---------------------------------------------------------------------------
# Event deadlines
# ---------------------------------------------------------------------------


class DeadlineType(str, enum.Enum):
    """Kind of event deadline (stored lowercase, like the other enums).

    The set of types is defined in code; admins create rows, not types.
    """

    family_info = "family_info"
    referrer_review = "referrer_review"
    gift_dropoff = "gift_dropoff"


class DeadlineMode(str, enum.Enum):
    """What a dated deadline row does.

    * ``display`` — banner on that date (visual channel).
    * ``enforced`` — banner, plus the type's enforced action once the
      cutoff (01:00 Pacific the day after the due date) has passed.

    Reminder emails are not a deadline mode — schedule an email campaign
    for those (it targets roles and state segments and sends at an exact
    time).
    """

    display = "display"
    enforced = "enforced"


class Deadline(Base):
    """Admin-configured event deadline.

    Multiple rows per type are allowed (e.g. a display heads-up a week
    before the enforced one). An undated row is inert everywhere. No
    ``deleted_at`` — deletion is a hard delete: a deadline is a trivially
    re-creatable config row that nothing references, so the soft-delete
    convention (domain entities) doesn't apply.
    """

    __tablename__ = "deadlines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    type: Mapped[DeadlineType] = mapped_column(
        SAEnum(DeadlineType, name="deadline_type", create_constraint=True),
        nullable=False,
    )
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True, default=None)
    mode: Mapped[DeadlineMode] = mapped_column(
        SAEnum(DeadlineMode, name="deadline_mode", create_constraint=True),
        server_default="display",
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------------------------------------------------------------------------
# Donor claims
# ---------------------------------------------------------------------------


class CommitmentType(str, enum.Enum):
    """Type of commitment a donor makes to a family."""

    gifts = "gifts"
    cash = "cash"


class ClaimPaymentStatus(str, enum.Enum):
    """Payment state of a cash claim (gift claims carry no payment step).

    * ``pending`` — cash claim awaiting its payment (Zeffy auto-match, manual
      confirm, webhook, or offline admin record). Expires at
      ``created_at + CASH_CLAIM_PAYMENT_HOURS`` (derived, not stored).
    * ``paid`` — payment received; also the state of every gift claim.
    """

    pending = "pending"
    paid = "paid"


class FamilyClaim(Base):
    """A donor's claim on a family (gift promise or cash commitment).

    Any claim-capable role (admin, referrer, purchaser, donor) can create
    and manage claims.  Only admins can mark a claim as fulfilled.
    """

    __tablename__ = "family_claims"
    __table_args__ = (
        # One non-deleted claim per family at a time.
        Index(
            "uq_family_claims_family_active",
            "family_id",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        # Index for the gift-cap query (count active non-deleted gift claims per donor).
        Index("ix_family_claims_donor_deleted", "donor_user_id", "deleted_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    donor_user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"), nullable=False)
    family_id: Mapped[int] = mapped_column(Integer, ForeignKey("family.id"), nullable=False)
    commitment_type: Mapped[CommitmentType] = mapped_column(
        SAEnum(CommitmentType, name="commitment_type", create_constraint=True),
        nullable=False,
    )
    # Payment state — cash claims start ``pending`` at checkout and flip to
    # ``paid`` when the payment is applied; gift claims are always ``paid``
    # (existing rows migrate to ``paid`` via the server default).
    payment_status: Mapped[ClaimPaymentStatus] = mapped_column(
        SAEnum(ClaimPaymentStatus, name="claim_payment_status", create_constraint=True),
        server_default="paid",
        nullable=False,
    )
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # Zeffy payment covering this claim — indexed but NOT unique: one payment
    # covers every claim in the cart at once.
    zeffy_payment_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # Groceries add-on on top of the flat cash amount (price: the
    # env-overridable CASH_CLAIM_GROCERIES_AMOUNT_USD in config). Donor-toggled
    # in the cart (local items) and via the cart item toggle (committed items).
    includes_groceries: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    fulfilled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    donor_user: Mapped["User"] = relationship("User")
    family: Mapped["Family"] = relationship("Family")


class DonorThank(Base):
    """The "thanked" state of the admin thank-you-emails section.

    One row per donor email (stored lowercase), covering both candidate
    kinds: sponsors with fulfilled claims and general-donation buyers. The
    row's existence *is* the thanked state — set when a thank-you email
    goes out, or by the admin's manual mark (out-of-band thanking).

    Unmarking is a hard delete — a small status table like
    ``EmailPreference`` (nothing references it, no audit history needed),
    so the domain soft-delete convention doesn't apply.
    """

    __tablename__ = "donor_thanks"

    email: Mapped[str] = mapped_column(String(120), primary_key=True)
    thanked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    # The acting admin. SET NULL like SentEmail.user_id: the row survives
    # even if the admin account is ever hard-deleted.
    thanked_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    thanked_by_user: Mapped["User | None"] = relationship("User", foreign_keys=[thanked_by])

    @validates("email")
    def _normalize_email(self, _key: str, value: str) -> str:
        """Always store the donor email in lowercase for consistent lookups."""
        return value.strip().lower()


# ---------------------------------------------------------------------------
# Zeffy payment mirror (admin unmatched-payments banner + local reconciliation)
# ---------------------------------------------------------------------------


class ZeffyPaymentRecord(Base):
    """Local mirror of a Zeffy payment observed on the org's mirrored
    campaigns: the dedicated sponsorship campaign, plus the separate
    general-donation campaign when ``ZEFFY_GENERAL_CAMPAIGN_ID`` is set.

    One row per Zeffy payment id, upserted by every path that fetches a
    payment (webhook, hourly sync walk, admin "sync now", shared apply
    path). Snapshot fields carry display data. **Match state is not stored
    here** — a payment is matched when a live (non-deleted) claim stores
    its ``payment_id`` on ``FamilyClaim.zeffy_payment_id`` — so match and
    unmatch via the existing endpoints keep the banner and the local list
    in sync for free. Only dedicated-campaign payments can ever be matched
    (manual match and the apply paths reject the others); general-donation
    campaign rows feed the admin thank-you list and stay out of the
    reconciliation page and banner.

    ``seen_at``/``seen_by`` are the admin's explicit "no action needed"
    acknowledgment; the banner shows payments with no live match and no
    ``seen_at``. The apply path clears them on match, so a later unmatch
    re-surfaces the payment. Rows are never deleted (mirror history).
    """

    __tablename__ = "zeffy_payments"
    __table_args__ = (
        # One mirror row per Zeffy payment id. The name matches the
        # migration's index exactly, so create_all-built schemas (tests)
        # report the same constraint_name as migrated ones — the mirror
        # race detector matches on it.
        Index("uq_zeffy_payments_payment_id", "payment_id", unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # Zeffy payment id (UUID string) — unique: one mirror row per payment.
    payment_id: Mapped[str] = mapped_column(String(64), nullable=False)
    # When Zeffy recorded the payment (its ``created`` unix timestamp).
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    buyer_email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    buyer_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    campaign_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    receipt_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # Succeeded on ingest; the match endpoint and the sync walk's newest
    # known row refresh these (e.g. a refund), so the page shows a fresh
    # state.
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    # Zeffy's refund_status enum: "none" | "partial" | "full" (stored
    # verbatim; "full" is the fully-refunded state).
    refund_status: Mapped[str] = mapped_column(String(20), nullable=False, default="none")
    # Admin "seen" acknowledgment (banner suppression), set/cleared by the
    # seen endpoints; cleared again by the apply path on match.
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    seen_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, default=None)
