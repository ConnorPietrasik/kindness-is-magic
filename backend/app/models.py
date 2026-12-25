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

# Clamped to this width by the User.display_name validator.
DISPLAY_NAME_MAX_LENGTH = 40

# Column widths validated by csv_import; the JSON API mirrors them as pydantic max_length.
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
    """Derive a default display name from the email local-part (e.g. ``"Sarah.chen"``)."""
    local = email.split("@")[0] if email else ""
    return local[:1].upper() + local[1:]


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        # Named FK so DROP ALL in tests can resolve the users<->family cycle.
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
        return value.strip().lower()

    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(DISPLAY_NAME_MAX_LENGTH), nullable=False)
    role: Mapped[UserRole] = mapped_column(SAEnum(UserRole, name="user_role", create_constraint=True), nullable=False)
    referrer_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("referrer.id", ondelete="SET NULL"), nullable=True)

    @validates("display_name")
    def _default_display_name(self, _key: str, value: str | None) -> str:
        """Default to the email local-part; clamp to the column width."""
        if not value:
            value = default_display_name_from_email(self.email)
        return value[:DISPLAY_NAME_MAX_LENGTH]

    family_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    referrer_obj: Mapped["Referrer | None"] = relationship("Referrer", foreign_keys=[referrer_id], backref="users")
    family_obj: Mapped["Family | None"] = relationship("Family", foreign_keys=[family_id], backref="users")


class ReferrerInviteToken(Base):
    """One-time invite codes for referrer self-registration; locked_email restricts redemption to one address."""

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

    created_by_admin: Mapped["User"] = relationship("User", foreign_keys=[created_by_admin_id])


class PasswordResetToken(Base):
    """One-time tokens for the password-reset flow."""

    __tablename__ = "password_reset_tokens"
    __table_args__ = (Index("ix_password_reset_tokens_user_id_used_at", "user_id", "used_at"),)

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
        # Named FK so DROP ALL in tests can resolve the users<->referrer cycle.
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
    # When the referrer picks up their referred families' gifts.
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
    """Verification state for families self-registering via invite (referrer confirms intent)."""

    pending = "pending"
    verified = "verified"
    rejected = "rejected"


class WishLockLevel(str, enum.Enum):
    """Three-tier wish edit lock.

    * ``family`` — family can edit; referrer/admin also can.
    * ``referrer`` — family locked out.
    * ``admin`` — only admin can edit.
    """

    family = "family"
    referrer = "referrer"
    admin = "admin"


class WishApprovalStatus(str, enum.Enum):
    """Derived wish approval state, sent by the API in place of the raw lock level.

    * ``entering_wishes`` — family still adding/revising; no review pending.
    * ``waiting_referrer`` — family requested review; referrer hasn't acted.
    * ``waiting_admin`` — referrer approved; awaiting admin.
    * ``fully_approved`` — admin approved; visible to donors.
    """

    entering_wishes = "entering_wishes"
    waiting_referrer = "waiting_referrer"
    waiting_admin = "waiting_admin"
    fully_approved = "fully_approved"


class DeliveryMethod(str, enum.Enum):
    """How a family's gifts reach them; admin-set. NULL = unset."""

    pickup = "pickup"
    delivery = "delivery"
    other = "other"


class DeliveryTime(str, enum.Enum):
    """Part of the day gifts are delivered; admin-set. NULL = unset."""

    morning = "morning"
    afternoon = "afternoon"
    evening = "evening"


class Family(Base):
    __tablename__ = "family"
    __table_args__ = (
        Index("ix_family_referrer_id_deleted_at", "referrer_id", "deleted_at"),
        # Named FK so DROP ALL in tests can resolve the users<->family cycle.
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
    # The family's thank-you message for their sponsor/donor: one value per
    # family, editable anytime, included with any thank-you photos.
    thank_you_note: Mapped[str | None] = mapped_column(String(1500), nullable=True, default=None)
    # When the family's thank-you was forwarded to its sponsor. NULL = never.
    # Material newer than this (a later photo, or an edited note) re-surfaces
    # the family, so freshness is compared rather than reset.
    thank_you_forwarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # When the note last changed, for the same comparison. Set only on an
    # actual change — a re-send of the current value leaves it alone.
    thank_you_note_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    bio: Mapped[str | None] = mapped_column(String(FAMILY_BIO_MAX_LENGTH), nullable=True)
    address: Mapped[str] = mapped_column(String(ADDRESS_MAX_LENGTH), nullable=False, server_default="none")
    phone_number: Mapped[str] = mapped_column(String(PHONE_NUMBER_MAX_LENGTH), nullable=False, server_default="")
    contact_name: Mapped[str] = mapped_column(String(CONTACT_NAME_MAX_LENGTH), nullable=False)
    verification_status: Mapped[FamilyVerificationStatus] = mapped_column(
        SAEnum(FamilyVerificationStatus, name="family_verification_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )

    # Admin-set: shopping has started; blocks new gift claims, cash stays open.
    cash_only: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))

    # Admin-set handoff method; visible to admins and delivery-capable users. NULL = unset.
    delivery_method: Mapped[DeliveryMethod | None] = mapped_column(
        SAEnum(DeliveryMethod, name="delivery_method", create_constraint=True), nullable=True, default=None
    )

    # Admin-set delivery schedule; visible to admins and delivery-capable users. NULL = unset.
    delivery_date: Mapped[date | None] = mapped_column(Date, nullable=True, default=None)
    delivery_time: Mapped[DeliveryTime | None] = mapped_column(
        SAEnum(DeliveryTime, name="delivery_time", create_constraint=True), nullable=True, default=None
    )

    # When the gifts were handed off (pickup or delivery); set by admins and
    # delivery-capable users. Visible to admins and delivery-capable users only. NULL = not yet handed off.
    handed_off_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)

    wish_lock_level: Mapped[WishLockLevel] = mapped_column(
        SAEnum(WishLockLevel, name="wish_lock_level", create_constraint=True),
        server_default="family",
        nullable=False,
    )
    wish_review_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    wish_rejection_reason: Mapped[str | None] = mapped_column(String(400), nullable=True, default=None)

    # Visible to referrers and admins only.
    referrer_notes: Mapped[str | None] = mapped_column(String(1000), nullable=True, default=None)

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    @property
    def wish_approval_status(self) -> WishApprovalStatus:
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

    delivery_user_id: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
    )
    delivery_user: Mapped["User | None"] = relationship("User", foreign_keys=[delivery_user_id])


class PersonRole(str, enum.Enum):
    """A person's family role, chosen by whoever enters the person."""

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
    __table_args__ = (Index("ix_person_family_id_deleted_at", "family_id", "deleted_at"),)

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
        if value:
            return value[:1].upper() + value[1:]
        return value


class WishType(str, enum.Enum):
    """One ``adult`` wish for adults 18+; one ``practical`` + one ``fun`` for
    children; one ``family`` wish bound to the family rather than a person."""

    adult = "adult"
    practical = "practical"
    fun = "fun"
    family = "family"


class Wish(Base):
    __tablename__ = "wish"
    __table_args__ = (
        # One active wish per (person_id, type); soft-deleted rows excluded.
        Index(
            "uq_wish_person_type_active",
            "person_id",
            "type",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "uq_wish_family_type_active",
            "family_id",
            "type",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("ix_wish_person_id_deleted_at", "person_id", "deleted_at"),
        Index("ix_wish_family_id_deleted_at", "family_id", "deleted_at"),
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
    # Pure dates — Pacific days per config.py.
    purchased_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    purchased_where: Mapped[str | None] = mapped_column(String(200), nullable=True)
    received_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    purchaser_note: Mapped[str | None] = mapped_column(String(400), nullable=True)
    # Stamped only by the explicit print action, never on read.
    printed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    person: Mapped["Person | None"] = relationship("Person", back_populates="wishes")
    family: Mapped["Family | None"] = relationship("Family", back_populates="family_wishes")
    assigned_to: Mapped["User | None"] = relationship("User", foreign_keys=[assigned_to_id])


class RefreshToken(Base):
    """Server-side refresh token tracking.

    Rotation stamps ``rotated_at`` instead of deleting, so a concurrent tab
    holding the pre-rotation token is tolerated for a grace window; logout
    and password-change hard-delete rows.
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
    # Re-send of an unredeemed email-locked referrer invite.
    referrer_invite_reminder = "referrer_invite_reminder"
    password_reset = "password_reset"
    family_pending = "family_pending"
    family_verified = "family_verified"
    family_rejected = "family_rejected"
    referrer_approved = "referrer_approved"
    referrer_rejected = "referrer_rejected"
    claim_confirmation = "claim_confirmation"
    admin_failure_notice = "admin_failure_notice"
    # Cash sponsorship payment flow (Zeffy).
    payment_request = "payment_request"
    payment_confirmed = "payment_confirmed"
    payment_expired = "payment_expired"
    # Staff notices: large cart tripwire; sponsorship cancellation.
    large_cash_claim_notice = "large_cash_claim_notice"
    claim_cancellation_notice = "claim_cancellation_notice"
    custom_message = "custom_message"
    campaign = "campaign"


class EmailStatus(str, enum.Enum):
    """``sent`` / ``failed`` (failure_reason set) / ``reset`` (admin cleared the record)."""

    sent = "sent"
    failed = "failed"
    reset = "reset"


class SentEmail(Base):
    """Log of every email send attempt.

    ``user_id`` is the *actor* (NULL when unauthenticated). ``subject`` /
    ``body_html`` / ``cc_emails`` / ``bcc_emails`` are recorded only for
    ``custom_message`` rows. The referrer invite rate limit counts rows with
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
    subject: Mapped[str | None] = mapped_column(String(200), nullable=True)
    body_html: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    # Whether the unsubscribe footer was included on the actual send (the
    # history preview mirrors it even for kinds whose body isn't stored).
    include_unsubscribe_link: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Requested envelope, stored even on blocked attempts so the log shows
    # what was addressed.
    cc_emails: Mapped[list | None] = mapped_column(JSON, nullable=True)
    bcc_emails: Mapped[list | None] = mapped_column(JSON, nullable=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    @validates("recipient_email")
    def _normalize_email(self, _key: str, value: str) -> str:
        return value.strip().lower()


class EmailInboxState(Base):
    """Single-row high-water mark for the received-email poller.

    ``last_uid`` covers every UID processed, including deliberately-skipped
    ones. A missing row means "baseline": record the mailbox's current state
    and store nothing, so pre-feature mail is never imported.
    """

    __tablename__ = "email_inbox_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False, default=1)
    last_uid: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class ReceivedEmail(Base):
    """Emails received at the org address, mirrored over IMAP (append-only;
    the mailbox itself is never modified).

    ``message_id`` dedupes. Stored values are clamped at ingestion —
    senders control these headers and an over-long value must never break
    the poll batch.
    """

    __tablename__ = "received_emails"
    __table_args__ = (
        Index("uq_received_emails_message_id", "message_id", unique=True),
        Index("ix_received_emails_received_at", "received_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # IMAP UID in the org mailbox.
    imap_uid: Mapped[int] = mapped_column(BigInteger, nullable=False)
    message_id: Mapped[str] = mapped_column(String(998), nullable=False)
    from_email: Mapped[str] = mapped_column(String(320), nullable=False)
    from_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    to_email: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(998), nullable=True)
    # Best plain-text part; inbound HTML is dropped (no sanitizer in the stack).
    text_body: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # NULL = unread (the banner counts unread rows).
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    replied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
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


# Email images (the admin picture library)

# Doubles as the <img> alt text rendered from message markers.
EMAIL_IMAGE_LABEL_MAX_LENGTH = 120


class EmailImage(Base):
    """A picture usable in composed emails: an admin library upload
    (``family_id`` NULL) or a family's thank-you upload (``family_id`` set;
    the family's thank-you note lives on the family, not the photo).

    Messages carry ``{{image:<url_token>}}`` markers that the renderer swaps
    for an ``<img>`` at the public URL. ``url_token`` (not the sequential
    id) is public and unguessable — the serving endpoint is unauthenticated
    and pictures can show a family's home. Delete is a hard delete: the URL
    switches to a friendly placeholder. Family uploads have their metadata
    (EXIF GPS and friends) stripped before the bytes are stored; admin
    library uploads are stored byte-exact.
    """

    __tablename__ = "email_images"
    __table_args__ = (Index("uq_email_images_url_token", "url_token", unique=True),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    url_token: Mapped[str] = mapped_column(String(32), nullable=False)
    label: Mapped[str] = mapped_column(String(EMAIL_IMAGE_LABEL_MAX_LENGTH), nullable=False)
    # Sniffed from the bytes at upload, never taken from the client.
    content_type: Mapped[str] = mapped_column(String(50), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    created_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Set for family thank-you uploads (NULL for admin library pictures).
    family_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("family.id", ondelete="SET NULL"), nullable=True, index=True)
    # Family thank-you uploads only: donor_consent (required at upload — the
    # photo may be forwarded privately to the sponsor/donor) and the separate
    # public_consent opt-in (website, social media, fundraising materials).
    donor_consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    public_consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


# Email campaigns (admin batch email)


class RecipientSegment(str, enum.Enum):
    """State-aware recipient audiences, resolved at send time.

    * ``families_not_submitted_for_review`` — the user accounts of families
      still at the family lock.
    * ``referrers_families_not_submitted`` — referrers with at least one
      family at the family lock.
    * ``donors_unfulfilled_gift_claims`` — donors with an active, unfulfilled
      gift claim.
    """

    families_not_submitted_for_review = "families_not_submitted_for_review"
    referrers_families_not_submitted = "referrers_families_not_submitted"
    donors_unfulfilled_gift_claims = "donors_unfulfilled_gift_claims"


class EmailCampaignStatus(str, enum.Enum):
    """Campaign lifecycle.

    * ``draft`` — raw selection only, no recipient rows.
    * ``pending`` — activated (or scheduled); not yet being delivered. A
      future-scheduled campaign resolves its recipients at send time.
    * ``sending`` — the worker is delivering.
    * ``completed`` — every recipient row processed.
    * ``canceled`` — canceled by an admin.
    """

    draft = "draft"
    pending = "pending"
    sending = "sending"
    completed = "completed"
    canceled = "canceled"


class EmailCampaignRecipientSource(str, enum.Enum):
    """Resolved from a selected role or state segment, or typed in by hand."""

    role = "role"
    segment = "segment"
    manual = "manual"


class EmailCampaignRecipientStatus(str, enum.Enum):
    """Outcome of one recipient: pending / sent / failed / canceled."""

    pending = "pending"
    sent = "sent"
    failed = "failed"
    canceled = "canceled"


class EmailCampaign(Base):
    """An admin's batch email, delivered slowly to a snapshot of recipients.

    Drafts carry the raw selection (``roles`` + ``segments`` +
    ``extra_emails``); activation resolves and freezes the recipient
    snapshot, so a draft sent later emails the users existing *then* (a
    future-scheduled campaign resolves at send time). No ``deleted_at`` —
    an activated campaign is an immutable audit record; only drafts are
    hard-deletable.
    """

    __tablename__ = "email_campaigns"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    created_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    # Plain text; rendered to escaped HTML at send time.
    message: Mapped[str] = mapped_column(String(5000), nullable=False)
    status: Mapped[EmailCampaignStatus] = mapped_column(
        SAEnum(EmailCampaignStatus, name="email_campaign_status", create_constraint=True),
        server_default="pending",
        nullable=False,
    )
    # The raw selection (audit display on activated campaigns; re-resolved
    # at activation). The recipient rows are the truth of who was emailed.
    roles: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    segments: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    extra_emails: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # Earliest send time (UTC); NULL = as soon as the worker can reach it.
    scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # Maintained transactionally with the recipient rows; 0 for drafts.
    total_recipients: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sent_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)

    creator: Mapped["User | None"] = relationship("User", foreign_keys=[created_by])
    recipients: Mapped[list["EmailCampaignRecipient"]] = relationship(
        "EmailCampaignRecipient", back_populates="campaign", cascade="all, delete-orphan"
    )


class EmailCampaignRecipient(Base):
    """One resolved recipient snapshot (not a live user). ``user_id`` is NULL
    only for manual addresses no account belongs to."""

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

    campaign: Mapped["EmailCampaign"] = relationship("EmailCampaign", back_populates="recipients")


# Event deadlines


class DeadlineType(str, enum.Enum):
    """Kind of event deadline."""

    family_info = "family_info"
    referrer_review = "referrer_review"
    gift_dropoff = "gift_dropoff"


class DeadlineMode(str, enum.Enum):
    """``display`` = banner only; ``enforced`` = banner plus the type's
    enforced action past the cutoff (01:00 Pacific the day after the due
    date). Reminder emails are campaigns, not deadline modes."""

    display = "display"
    enforced = "enforced"


class Deadline(Base):
    """Admin-configured deadline; multiple rows per type allowed. Hard-deleted
    — a trivial config row that nothing references."""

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


# Donor claims


class CommitmentType(str, enum.Enum):
    """Type of commitment a donor makes to a family."""

    gifts = "gifts"
    cash = "cash"


class ClaimPaymentStatus(str, enum.Enum):
    """Cash claims start ``pending`` and flip to ``paid`` when the payment is
    applied; gift claims are always ``paid``."""

    pending = "pending"
    paid = "paid"


class FamilyClaim(Base):
    """A donor's claim on a family (gift promise or cash commitment). Only
    admins can mark a claim fulfilled."""

    __tablename__ = "family_claims"
    __table_args__ = (
        Index(
            "uq_family_claims_family_active",
            "family_id",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("ix_family_claims_donor_deleted", "donor_user_id", "deleted_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    donor_user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id"), nullable=False)
    family_id: Mapped[int] = mapped_column(Integer, ForeignKey("family.id"), nullable=False)
    commitment_type: Mapped[CommitmentType] = mapped_column(
        SAEnum(CommitmentType, name="commitment_type", create_constraint=True),
        nullable=False,
    )
    payment_status: Mapped[ClaimPaymentStatus] = mapped_column(
        SAEnum(ClaimPaymentStatus, name="claim_payment_status", create_constraint=True),
        server_default="paid",
        nullable=False,
    )
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    # Indexed but NOT unique: one Zeffy payment covers every claim in the cart.
    zeffy_payment_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # Groceries add-on on top of the flat cash amount.
    includes_groceries: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    fulfilled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    donor_user: Mapped["User"] = relationship("User")
    family: Mapped["Family"] = relationship("Family")


class DonorThank(Base):
    """Row existence marks a donor as thanked (set when a thank-you email goes
    out, or by the admin's manual mark). Hard-deleted status table — nothing
    references it, no audit history needed."""

    __tablename__ = "donor_thanks"

    email: Mapped[str] = mapped_column(String(120), primary_key=True)
    thanked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    thanked_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    thanked_by_user: Mapped["User | None"] = relationship("User", foreign_keys=[thanked_by])

    @validates("email")
    def _normalize_email(self, _key: str, value: str) -> str:
        return value.strip().lower()


# Zeffy payment mirror (admin banner + local reconciliation)


class ZeffyPaymentRecord(Base):
    """Local mirror of Zeffy payments, one row per payment id (never deleted).

    Match state is *not* stored here — a payment is matched when a live
    claim stores it on ``FamilyClaim.zeffy_payment_id``. Only
    dedicated-campaign payments can be matched; general-campaign rows feed
    the admin thank-you list. ``seen_at``/``seen_by`` are the admin's
    "no action needed" acknowledgment (banner suppression); the apply path
    clears them on match, so a later unmatch re-surfaces the payment.
    """

    __tablename__ = "zeffy_payments"
    __table_args__ = (
        # Name matches the migration exactly; the mirror race detector matches on it.
        Index("uq_zeffy_payments_payment_id", "payment_id", unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    payment_id: Mapped[str] = mapped_column(String(64), nullable=False)
    # When Zeffy recorded the payment, not local ingest time.
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    buyer_email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    buyer_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    campaign_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    receipt_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # Refreshed on the sync walk (e.g. a refund), so the page shows fresh state.
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    # Zeffy enum: "none" | "partial" | "full", stored verbatim.
    refund_status: Mapped[str] = mapped_column(String(20), nullable=False, default="none")
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    seen_by: Mapped[int | None] = mapped_column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, default=None)
