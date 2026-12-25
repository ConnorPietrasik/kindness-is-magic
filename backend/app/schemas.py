"""Pydantic request/response schemas."""

from datetime import date, datetime
from enum import Enum
from typing import Annotated, Any, Literal, Optional, TypeVar

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
    model_serializer,
    model_validator,
)

from app.models import (
    ADDRESS_MAX_LENGTH,
    ClaimPaymentStatus,
    CommitmentType,
    CONTACT_NAME_MAX_LENGTH,
    DeadlineMode,
    DeadlineType,
    DeliveryMethod,
    DISPLAY_NAME_MAX_LENGTH,
    EMAIL_IMAGE_LABEL_MAX_LENGTH,
    EmailCampaignRecipientSource,
    EmailCampaignRecipientStatus,
    EmailCampaignStatus,
    EmailKind,
    EmailStatus,
    FAMILY_BIO_MAX_LENGTH,
    FAMILY_NAME_MAX_LENGTH,
    FamilyVerificationStatus,
    GIVEN_NAME_MAX_LENGTH,
    PERSON_NOTE_MAX_LENGTH,
    PHONE_NUMBER_MAX_LENGTH,
    PersonRole,
    DeliveryTime,
    REFERRER_NAME_MAX_LENGTH,
    RecipientSegment,
    ReferrerApprovalStatus,
    UserRole,
    WISH_COLOR_MAX_LENGTH,
    WISH_DESCRIPTION_MAX_LENGTH,
    WISH_SIZE_MAX_LENGTH,
    WishApprovalStatus,
    WishType,
)
from app.auth import PASSWORD_MAX_LENGTH
from app.user_validation import MAX_EMAIL_LENGTH, sanitize_multiline_text, sanitize_plain_text, validate_email, validate_phone_number


def _validate_password_bytes(value: str) -> str:
    """Reject passwords whose UTF-8 encoding exceeds bcrypt's 72-byte limit."""
    if len(value.encode("utf-8")) > PASSWORD_MAX_LENGTH:
        raise ValueError(f"Password must be 8-{PASSWORD_MAX_LENGTH} characters")
    return value


# Password for auth endpoints: 8-72 characters, and at most 72 UTF-8 bytes (bcrypt limit).
PasswordField = Annotated[
    str,
    StringConstraints(min_length=8, max_length=PASSWORD_MAX_LENGTH),
    AfterValidator(_validate_password_bytes),
]


# Request schemas


class UserLogin(BaseModel):
    """Login with email + password."""

    email: str
    password: str

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)


class ChangePassword(BaseModel):
    """Change own password."""

    old_password: str
    new_password: PasswordField


class ForgotPassword(BaseModel):
    """Request a password-reset token."""

    email: str

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)


class ResetPassword(BaseModel):
    """Consume a reset token and set a new password."""

    token: str
    new_password: PasswordField


class ReferrerInviteCreate(BaseModel):
    """Admin: create an invite token."""

    family_limit: int = Field(..., ge=1, le=999)
    email: str | None = Field(None, max_length=MAX_EMAIL_LENGTH)
    email_message: str | None = Field(None, max_length=5000)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return validate_email(v)

    @field_validator("email_message")
    @classmethod
    def clean_email_message(cls, v: str | None) -> str | None:
        """Strip surrounding whitespace; blank values fall back to the default email message."""
        if v is None:
            return None
        stripped = v.strip()
        return stripped or None


class ReferrerSelfRegister(BaseModel):
    """Public: redeem an invite code to register as a referrer."""

    code: str
    name: str = Field(..., min_length=1, max_length=REFERRER_NAME_MAX_LENGTH)
    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)
    phone_number: str = Field(..., min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)
    password: PasswordField

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("phone_number")
    @classmethod
    def check_phone(cls, v: str) -> str:
        validate_phone_number(v)
        return v


_CLEAR = object()
"""Sentinel: field was sent as empty string — clear to NULL."""


def _validate_nullable_datetime(v):
    """Maps ``''`` to ``_CLEAR`` and parses ISO strings; the explicit rejects
    matter because the ``object`` union member would otherwise carry junk
    through to a Postgres cast 500.
    """
    if v is None:
        return v
    if isinstance(v, str):
        if v == "":
            return _CLEAR
        try:
            return datetime.fromisoformat(v)
        except ValueError:
            raise ValueError("must be an ISO 8601 datetime (e.g. 2026-02-14T09:30:00Z)") from None
    if isinstance(v, datetime):
        return v
    raise ValueError("must be an ISO 8601 datetime (e.g. 2026-02-14T09:30:00Z)")


def clearable_text(max_length: int, zero_as_clear: bool = False):
    """Omitted/``null`` → no-op; ``""`` → :data:`_CLEAR`; with *zero_as_clear*
    also ``"0"`` → ``_CLEAR``. Length/type are enforced in the validator —
    field constraints would be bypassed by the ``object`` union member.
    """

    def _validate(v: Any, info: ValidationInfo) -> Any:
        if v is None:
            return v
        if not isinstance(v, str):
            raise ValueError(f"{info.field_name} must be a string")
        if v == "" or (zero_as_clear and v == "0"):
            return _CLEAR
        if len(v) > max_length:
            raise ValueError(f"{info.field_name} must be {max_length} characters or fewer")
        return sanitize_plain_text(v)

    return Annotated[str | None | object, Field(default=None), BeforeValidator(_validate)]


def clearable_datetime():
    """Same contract as :func:`clearable_text` for datetimes."""
    return Annotated[datetime | None | object, Field(default=None), BeforeValidator(_validate_nullable_datetime)]


def _validate_nullable_date(v):
    """Maps ``''`` to ``_CLEAR`` and parses ISO date strings. A ``datetime``
    is rejected explicitly — it is a ``date`` subclass and would otherwise be
    stored truncated.
    """
    if v is None:
        return v
    if isinstance(v, str):
        if v == "":
            return _CLEAR
        try:
            return date.fromisoformat(v)
        except ValueError:
            raise ValueError("must be an ISO 8601 date (e.g. 2026-12-15)") from None
    if isinstance(v, datetime):
        raise ValueError("must be an ISO 8601 date (e.g. 2026-12-15)")
    if isinstance(v, date):
        return v
    raise ValueError("must be an ISO 8601 date (e.g. 2026-12-15)")


def clearable_date():
    """Same contract as :func:`clearable_text` for dates."""
    return Annotated[date | None | object, Field(default=None), BeforeValidator(_validate_nullable_date)]


def clearable_fk():
    """Omitted/``null`` → no-op; ``0`` → :data:`_CLEAR` (SERIAL ids start at 1).
    Booleans are rejected explicitly — they are an ``int`` subclass.
    """

    def _validate(v: Any, info: ValidationInfo) -> Any:
        if v is None:
            return v
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be an integer")
        if v == 0:
            return _CLEAR
        return v

    return Annotated[int | None | object, Field(default=None), BeforeValidator(_validate)]


EnumT = TypeVar("EnumT", bound=Enum)


def clearable_enum(enum_cls: type[EnumT]):
    """Omitted/``null`` → no-op; ``""`` → :data:`_CLEAR`; otherwise the value
    must match an enum member's value (case-sensitive)."""

    def _validate(v: Any, info: ValidationInfo) -> Any:
        if v is None:
            return v
        if isinstance(v, enum_cls):
            return v
        if not isinstance(v, str):
            raise ValueError(f"{info.field_name} must be a string")
        if v == "":
            return _CLEAR
        for member in enum_cls:
            if member.value == v:
                return member
        raise ValueError(f"{info.field_name} must be one of: {', '.join(m.value for m in enum_cls)}")

    return Annotated[enum_cls | None | object, Field(default=None), BeforeValidator(_validate)]


class UpdateProfile(BaseModel):
    """Update the authenticated user's profile."""

    display_name: str | None = None

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, v: str | None) -> str | None:
        if v is None:
            return v  # null → no-op (handled in to_update_dict)
        if isinstance(v, str) and v == "":
            raise ValueError("display_name cannot be empty")
        if isinstance(v, str) and len(v) > 40:
            raise ValueError("display_name must be 40 characters or fewer")
        if isinstance(v, str):
            return sanitize_plain_text(v)
        raise ValueError("display_name must be a string")

    def to_update_dict(self) -> dict:
        """Omitted and ``null`` fields are excluded (no-op)."""
        result: dict[str, str | None] = {}
        dn = self.display_name
        if dn is not None:
            result["display_name"] = dn
        return result


class FamilySelfRegister(BaseModel):
    """Public: family self-registers via a referrer's family invite code."""

    code: str
    family_name: str = Field(..., min_length=1, max_length=FAMILY_NAME_MAX_LENGTH)
    family_wish: str = Field(..., min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    contact_name: str = Field(..., min_length=1, max_length=CONTACT_NAME_MAX_LENGTH)
    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)
    password: PasswordField
    bio: Optional[str] = Field(None, max_length=FAMILY_BIO_MAX_LENGTH)
    address: str = Field(..., min_length=1, max_length=ADDRESS_MAX_LENGTH)
    phone_number: str = Field(..., min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)

    @field_validator("family_name", "family_wish", "contact_name", "address", "phone_number")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("bio")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("phone_number")
    @classmethod
    def check_phone(cls, v: str) -> str:
        validate_phone_number(v)
        return v


# Response schemas


class UserResponse(BaseModel):
    """Public user profile — never exposes the password hash."""

    id: int
    email: str
    role: UserRole
    display_name: str
    referrer_id: Optional[int] = None
    family_id: Optional[int] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ReferrerInviteResponse(BaseModel):
    """Returned when admin creates an invite."""

    code: str
    family_limit: int
    locked_email: str | None = None
    expires_at: datetime
    created_at: datetime
    email_error: str | None = None

    model_config = {"from_attributes": True}


class ReferrerSummary(BaseModel):
    """Minimal referrer info returned on self-registration and list views."""

    id: int
    name: str
    family_limit: int
    family_count: int = 0
    family_invite_code: str
    approval_status: ReferrerApprovalStatus
    approved_by_admin_name: str | None = None
    approved_at: datetime | None = None
    deleted_at: datetime | None = None

    model_config = {"from_attributes": True}


class ReferrerSelfRegisterResponse(BaseModel):
    """Returned when a person redeems an invite."""

    user: UserResponse
    referrer: ReferrerSummary


# Dropdown schemas — minimal {id, name} for select inputs


class UserDropdownItem(BaseModel):
    """Minimal user entry for dropdown selects."""

    id: int
    display_name: str

    model_config = {"from_attributes": True}


class ReferrerDropdownItem(BaseModel):
    """Minimal referrer entry for dropdown selects."""

    id: int
    name: str

    model_config = {"from_attributes": True}


class FamilyDropdownItem(BaseModel):
    """Minimal family entry for dropdown selects."""

    id: int
    family_name: str

    model_config = {"from_attributes": True}


# Admin CRUD schemas — Referrers


class ReferrerCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=REFERRER_NAME_MAX_LENGTH)
    family_limit: int = Field(..., ge=1, le=999)
    phone_number: str = Field(..., min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)
    pickup_window: Optional[datetime] = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("phone_number")
    @classmethod
    def check_phone(cls, v: str) -> str:
        validate_phone_number(v)
        return v


class ReferrerUpdate(BaseModel):
    """Referrer self-service update — family_limit and pickup_window are admin-only."""

    name: Optional[str] = Field(None, min_length=1, max_length=REFERRER_NAME_MAX_LENGTH)
    phone_number: Optional[str] = Field(None, min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("phone_number", mode="before")
    @classmethod
    def check_phone(cls, v: str | None) -> str | None:
        if v is not None:
            validate_phone_number(v)
        return v


class AdminReferrerUpdate(ReferrerUpdate):
    """Admin-only: extends ReferrerUpdate with family_limit and pickup_window."""

    family_limit: Optional[int] = Field(None, ge=1, le=999)
    pickup_window: clearable_datetime()


class ReferrerDetail(BaseModel):
    id: int
    name: str
    family_limit: int
    phone_number: str
    pickup_window: datetime | None = None
    family_invite_code: str
    family_count: int
    invite_count: int | None = None
    # Admin endpoints only (null elsewhere; referrer self-service shares this schema).
    email: str | None = None
    approval_status: ReferrerApprovalStatus
    approved_by_admin_name: str | None = None
    approved_at: datetime | None = None
    created_at: datetime
    deleted_at: datetime | None

    model_config = {"from_attributes": True}


class SendFamilyInviteRequest(BaseModel):
    """Referrer sends a family invite email to a given address."""

    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)


class SendFamilyInviteResponse(BaseModel):
    """200 = sent; failures come as HTTP status codes (429, 500)."""

    message: str = "Invite email sent successfully."


class ReferrerListResponse(BaseModel):
    referrers: list[ReferrerDetail]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class ReferrerInviteSummary(BaseModel):
    """Invite token summary for admin list/detail views."""

    id: int
    code: str
    family_limit: int
    locked_email: str | None = None
    expires_at: datetime
    created_at: datetime
    created_by_admin_name: str | None = None
    redeemed: bool = False
    redeemed_by_referrer_name: str | None = None
    referrer_approval_status: ReferrerApprovalStatus | None = None

    model_config = {"from_attributes": True}


class ReferrerInviteRemindResponse(ReferrerInviteSummary):
    """``email_error`` set when the send was blocked — the re-arm still applied."""

    email_error: str | None = None


class InviteListResponse(BaseModel):
    invites: list[ReferrerInviteSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class ReferrerInviteEmailItem(BaseModel):
    """Referrer-facing history entry for one family invite email attempt.

    All statuses are included (sent / failed / reset) — the referrer can see
    what happened to each address they invited.
    """

    id: int
    recipient_email: str
    status: EmailStatus
    failure_reason: str | None = None
    sent_at: datetime

    model_config = {"from_attributes": True}


# Admin sent-email log schemas


class SentEmailSummary(BaseModel):
    """Sent-email log entry for the admin log view."""

    id: int
    recipient_email: str
    # The sent subject — only custom-message rows carry one (the other kinds
    # hold fixed template bodies; NULL there and on pre-recording rows).
    subject: str | None = None
    kind: EmailKind
    status: EmailStatus
    failure_reason: str | None = None
    sent_at: datetime
    sender_name: str | None = None

    model_config = {"from_attributes": True}


class SentEmailDetail(SentEmailSummary):
    """Adds the saved envelope and body. Only ``custom_message`` rows carry
    them; the other kinds report null/empty and name their gallery
    templates (``template_keys``) instead.
    """

    body_html: str | None = None
    cc_emails: list[str] = Field(default_factory=list)
    bcc_emails: list[str] = Field(default_factory=list)
    include_unsubscribe_link: bool = True
    template_keys: list[str] = Field(default_factory=list)


class EmailSenderInfo(BaseModel):
    """The From line of every app email."""

    from_name: str
    from_email: str


class EmailTemplateExample(BaseModel):
    """``html`` is the finished document (header + footer included) — render as-is."""

    key: str
    label: str
    kind: EmailKind
    audience: str
    trigger: str
    subject: str
    include_unsubscribe_link: bool
    html: str
    notes: str | None = None


class EmailTemplateListResponse(BaseModel):
    """Every email template, in gallery order (see ``email_examples``)."""

    templates: list[EmailTemplateExample]


class EmailListResponse(BaseModel):
    emails: list[SentEmailSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class ReceivedEmailSummary(BaseModel):
    """Received-email inbox entry for the admin inbox view."""

    id: int
    from_email: str
    from_name: str | None = None
    subject: str | None = None
    received_at: datetime
    # NULL read_at means unread (the dashboard banner's population).
    read_at: datetime | None = None
    replied_at: datetime | None = None

    model_config = {"from_attributes": True}


class ReceivedEmailDetail(ReceivedEmailSummary):
    """``replied_sent_email_id`` links the reply's ``SentEmail`` log row."""

    to_email: str
    text_body: str | None = None
    replied_sent_email_id: int | None = None


class ReceivedEmailListResponse(BaseModel):
    emails: list[ReceivedEmailSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class ReceivedUnreadSummary(BaseModel):
    """The admin dashboard banner payload."""

    count: int = 0
    newest: ReceivedEmailSummary | None = None


class ReceivedReadResponse(BaseModel):
    id: int
    read_at: datetime | None = None


class AdminReplyEmailRequest(BaseModel):
    """Plain-text message; a blank subject becomes ``Re: <original>``."""

    subject: str | None = Field(None, max_length=200)
    message: str = Field(..., min_length=1, max_length=5000)

    @field_validator("message")
    @classmethod
    def check_message_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("message must not be blank")
        return v


class AdminSendEmailRequest(BaseModel):
    """Plain-text message; blank subject → server default. CC/BCC entries are
    validated and normalized (strip + lower) like the recipient.
    """

    recipient_email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)
    subject: str | None = Field(None, max_length=200)
    message: str = Field(..., min_length=1, max_length=5000)
    cc_emails: list[Annotated[str, StringConstraints(max_length=MAX_EMAIL_LENGTH)]] = Field(default_factory=list)
    bcc_emails: list[Annotated[str, StringConstraints(max_length=MAX_EMAIL_LENGTH)]] = Field(default_factory=list)

    @field_validator("recipient_email")
    @classmethod
    def check_recipient_email(cls, v: str) -> str:
        return validate_email(v)

    @field_validator("cc_emails", "bcc_emails")
    @classmethod
    def check_cc_bcc_emails(cls, v: list[str]) -> list[str]:
        # Normalized (strip + lower) like the recipient, so the request model
        # and the send path agree on what will actually go out.
        return [validate_email(email) for email in v]

    @field_validator("message")
    @classmethod
    def check_message_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("message must not be blank")
        return v


class InvalidEmail(BaseModel):
    """An envelope address the mail layer's strict validation rejected.

    ``part`` names the field it was on — that is the information the send
    failure must carry, because the app's looser request validation accepts
    what the mail layer rejects (e.g. special-use domains like ``.test``),
    and the recipient column alone doesn't say which field failed.
    """

    part: Literal["to", "cc", "bcc"]
    address: str


class AdminSendEmailResult(BaseModel):
    """Outcome of an admin custom-email send attempt.

    ``reason`` is ``"unsubscribed"``, ``"invalid_address"``, or
    ``"smtp_error"`` when ``sent`` is False — mirrors ``send_email``'s
    return dict minus its internal ``sent_email_id`` (the reply endpoint
    consumes that for linking; it isn't part of the HTTP response).
    ``unsubscribed_emails`` (non-empty only for an
    ``unsubscribed`` block) names exactly which To/Cc/Bcc addresses
    matched the blocklist, and ``invalid_emails`` (non-empty only for an
    ``invalid_address`` failure) names exactly which To/Cc/Bcc address(es)
    the mail layer rejected — so the admin can fix them and retry.
    """

    sent: bool
    reason: str | None = None
    unsubscribed_emails: list[str] = Field(default_factory=list)
    invalid_emails: list[InvalidEmail] = Field(default_factory=list)


class EmailPreferenceSummary(BaseModel):
    """One row of the unsubscribe blocklist for the admin view."""

    email: str
    unsubscribed_at: datetime

    model_config = {"from_attributes": True}


class EmailPreferenceListResponse(BaseModel):
    preferences: list[EmailPreferenceSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class AdminResubscribeRequest(BaseModel):
    """Admin re-subscribes a recipient (removes their unsubscribe record).

    The email is validated and normalized (strip + lower) to match the
    stored (lowercase) preference rows. It travels in the body — never
    the URL — so addresses don't leak into request access logs.
    """

    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)


# Admin email campaign (batch email) schemas


class CampaignSelection(BaseModel):
    """Recipient selection shared by the create and preview requests.

    ``roles`` + ``segments`` (state-aware audiences) + ``extra_emails`` —
    at least one is required. Every ``extra_emails`` entry is validated
    and normalized (strip + lower).
    """

    roles: list[UserRole] = Field(default_factory=list)
    segments: list[RecipientSegment] = Field(default_factory=list)
    extra_emails: list[Annotated[str, StringConstraints(max_length=MAX_EMAIL_LENGTH)]] = Field(default_factory=list)

    @field_validator("extra_emails")
    @classmethod
    def check_extra_emails(cls, v: list[str]) -> list[str]:
        for email in v:
            validate_email(email)
        return v

    @model_validator(mode="after")
    def check_has_recipients(self) -> "CampaignSelection":
        if not self.roles and not self.segments and not self.extra_emails:
            raise ValueError("Select at least one role or state segment, or add an email address")
        return self


class AdminCampaignCreateRequest(CampaignSelection):
    """Plain-text message; blank subject → server default. ``save_as_draft``
    stores without resolving or sending; ``scheduled_for`` (future) delays
    the first send.
    """

    subject: str | None = Field(None, max_length=200)
    message: str = Field(..., min_length=1, max_length=5000)
    save_as_draft: bool = False
    scheduled_for: datetime | None = None

    @field_validator("message")
    @classmethod
    def check_message_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("message must not be blank")
        return v


class AdminCampaignUpdateRequest(BaseModel):
    """Editable only until delivery starts (the route 409s otherwise). Omitted
    or ``null`` fields are no-ops; a provided selection dimension replaces
    that dimension alone; ``scheduled_for: ""`` clears the time.
    """

    subject: str | None = Field(None, max_length=200)
    message: str | None = Field(None, min_length=1, max_length=5000)
    roles: list[UserRole] | None = None
    segments: list[RecipientSegment] | None = None
    extra_emails: list[Annotated[str, StringConstraints(max_length=MAX_EMAIL_LENGTH)]] | None = None
    scheduled_for: clearable_datetime()

    @field_validator("message")
    @classmethod
    def check_message_not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("message must not be blank")
        return v

    @field_validator("extra_emails")
    @classmethod
    def check_extra_emails(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        for email in v:
            validate_email(email)
        return v


class AdminCampaignPreviewRequest(CampaignSelection):
    """Only the selection travels — the blast size is independent of the body."""


class EmailCampaignPreviewResponse(BaseModel):
    """An address in several selections counts once, in the winning bucket
    (manual > segment > role) — the tallies sum to ``total``.
    """

    total: int
    by_role: dict[str, int]
    by_segment: dict[str, int]
    manual: int


class EmailCampaignSummary(BaseModel):
    """``pending_count`` / ``canceled_count`` are derived from the recipient
    rows. ``scheduled_for`` NULL = send ASAP; on a draft, the intended time.
    """

    id: int
    subject: str
    roles: list[str]
    segments: list[str]
    status: EmailCampaignStatus
    total_recipients: int
    sent_count: int
    failed_count: int
    pending_count: int
    canceled_count: int
    created_at: datetime
    completed_at: datetime | None
    scheduled_for: datetime | None = None
    sender_name: str | None = None

    model_config = {"from_attributes": True}


class EmailCampaignDetail(EmailCampaignSummary):
    """Full campaign view — the summary plus the stored message body and,
    for drafts (and edit prefill), the stored manual addresses."""

    message: str
    extra_emails: list[str] = Field(default_factory=list)


class EmailCampaignListResponse(BaseModel):
    campaigns: list[EmailCampaignSummary]


class EmailCampaignRecipientSummary(BaseModel):
    """One recipient row of a campaign (the delivery progress audit)."""

    id: int
    email: str
    source: EmailCampaignRecipientSource
    status: EmailCampaignRecipientStatus
    failure_reason: str | None = None
    sent_at: datetime | None = None
    user_display_name: str | None = None

    model_config = {"from_attributes": True}


class EmailCampaignDetailResponse(BaseModel):
    """Campaign detail with its recipients as a paginated, column-filtered page."""

    campaign: EmailCampaignDetail
    recipients: list[EmailCampaignRecipientSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


# Admin email images (the picture library)


class EmailImageCreate(BaseModel):
    """Base64 in JSON — the app has no ``python-multipart`` dependency. Decoding,
    format sniffing and the size cap are the route's job (413 over the cap).
    """

    label: str = Field(..., min_length=1, max_length=EMAIL_IMAGE_LABEL_MAX_LENGTH)
    data_base64: str = Field(..., min_length=1)

    @field_validator("label")
    @classmethod
    def clean_label(cls, v: str) -> str:
        cleaned = sanitize_plain_text(v)
        if not cleaned:
            raise ValueError("label must not be blank")
        return cleaned


class EmailImageUpdate(BaseModel):
    """The bytes, type and token never change — replacing a picture means
    uploading a new one, so URLs in sent emails keep pointing at what the
    recipient saw.
    """

    label: Optional[str] = Field(None, min_length=1, max_length=EMAIL_IMAGE_LABEL_MAX_LENGTH)

    @field_validator("label")
    @classmethod
    def clean_label(cls, v: str | None) -> str | None:
        if v is None:
            return v
        cleaned = sanitize_plain_text(v)
        if not cleaned:
            raise ValueError("label must not be blank")
        return cleaned


class EmailImageItem(BaseModel):
    """One library row (the image bytes are never part of an API response).

    ``family_id``/``family_name`` are set on family thank-you uploads;
    ``donor_consent``/``public_consent`` record the family's consent for
    those uploads (both false for admin library pictures).
    """

    id: int
    url_token: str
    label: str
    content_type: str
    size_bytes: int
    created_at: datetime
    created_by_name: str | None = None
    family_id: int | None = None
    family_name: str | None = None
    donor_consent: bool = False
    public_consent: bool = False


class EmailImageListResponse(BaseModel):
    """No pagination/columns — a settings list of a handful of pictures."""

    images: list[EmailImageItem]


# Family thank-you photos (self-service uploads of email-image rows)


class FamilyThankYouPhotoCreate(BaseModel):
    """One family thank-you photo upload. The family's thank-you note lives
    on the family, not the photo. ``donor_consent`` (parent/guardian or
    permission for everyone identifiable, for private forwarding to the
    sponsor/donor) is required; ``public_consent`` is the separate opt-in
    for public use.
    """

    donor_consent: bool = False
    public_consent: bool = False
    data_base64: str = Field(..., min_length=1)


class FamilyThankYouPhotoItem(BaseModel):
    """One family thank-you upload (the bytes never ride API responses)."""

    id: int
    url_token: str
    label: str
    donor_consent: bool = False
    public_consent: bool = False
    content_type: str
    size_bytes: int
    created_at: datetime


class FamilyThankYouPhotoListResponse(BaseModel):
    photos: list[FamilyThankYouPhotoItem]


class FamilyThankYouPhotoUpdate(BaseModel):
    """Change a family thank-you upload's public-use consent. Donor consent
    is given at upload and is not editable here."""

    public_consent: bool


class FamilyThankYouNoteUpdate(BaseModel):
    """The family's one thank-you note for their sponsor/donor.

    Omitted → no-op; null/blank → clear (see the handler's
    ``model_fields_set`` check)."""

    note: Optional[str] = Field(None, max_length=1500)

    @field_validator("note")
    @classmethod
    def clean_note(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return sanitize_multiline_text(v) or None


class FamilyThankYouNoteResponse(BaseModel):
    note: str | None = None


# Admin CRUD schemas — Families


class FamilyCreate(BaseModel):
    referrer_id: int | None = None
    family_name: str = Field(..., min_length=1, max_length=FAMILY_NAME_MAX_LENGTH)
    family_wish: str = Field(..., min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    contact_name: str = Field(..., min_length=1, max_length=CONTACT_NAME_MAX_LENGTH)
    bio: Optional[str] = Field(None, max_length=FAMILY_BIO_MAX_LENGTH)
    address: str = Field(..., min_length=1, max_length=ADDRESS_MAX_LENGTH)
    phone_number: str = Field(..., min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)
    cash_only: Optional[bool] = None
    delivery_method: DeliveryMethod | None = None
    delivery_date: date | None = None
    delivery_time: DeliveryTime | None = None
    handed_off_at: datetime | None = None

    @field_validator("family_name", "family_wish", "contact_name", "address", "phone_number")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("bio")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("phone_number")
    @classmethod
    def check_phone(cls, v: str) -> str:
        validate_phone_number(v)
        return v


class FamilyUpdate(BaseModel):
    family_name: Optional[str] = Field(None, min_length=1, max_length=FAMILY_NAME_MAX_LENGTH)
    family_wish: Optional[str] = Field(None, min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    contact_name: Optional[str] = Field(None, min_length=1, max_length=CONTACT_NAME_MAX_LENGTH)
    bio: Optional[str] = Field(None, max_length=FAMILY_BIO_MAX_LENGTH)
    address: Optional[str] = Field(None, min_length=1, max_length=ADDRESS_MAX_LENGTH)
    phone_number: Optional[str] = Field(None, max_length=PHONE_NUMBER_MAX_LENGTH)

    @field_validator("family_name", "family_wish", "contact_name", "bio", "address")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("phone_number", mode="before")
    @classmethod
    def _phone_number_validate(cls, v: str | None) -> str | None:
        if v == "":
            raise ValueError("phone_number cannot be empty")
        if v is not None:
            validate_phone_number(v)
            return sanitize_plain_text(v)
        return v


class ReferrerFamilyUpdate(FamilyUpdate):
    """Referrer notes — internal metadata; ``""`` clears to NULL."""

    referrer_notes: clearable_text(1000)


class AdminFamilyUpdate(FamilyUpdate):
    """``0`` unassigns an FK. ``cash_only`` locks the family to cash
    sponsorships; cash_only, delivery_method, and the delivery schedule are
    admin-write only — deliberately NOT on the ``FamilyUpdate`` base.
    """

    referrer_id: clearable_fk()
    referrer_notes: clearable_text(1000)
    delivery_user_id: clearable_fk()
    cash_only: Optional[bool] = None
    delivery_method: clearable_enum(DeliveryMethod)
    delivery_date: clearable_date()
    delivery_time: clearable_enum(DeliveryTime)
    handed_off_at: clearable_datetime()


class FamilyBatchAssignDelivery(BaseModel):
    """``delivery_user_id: 0`` unassigns the selected families."""

    family_ids: list[int] = Field(..., min_length=1)
    delivery_user_id: int


class FamilyBatchSetDeliveryMethod(BaseModel):
    """Set one delivery method on many families at once (``null`` clears it)."""

    family_ids: list[int] = Field(..., min_length=1)
    delivery_method: DeliveryMethod | None


class FamilyBatchSetDeliverySchedule(BaseModel):
    """Set one delivery schedule on many families at once (``null`` clears each field)."""

    family_ids: list[int] = Field(..., min_length=1)
    delivery_date: date | None
    delivery_time: DeliveryTime | None


class FamilyBatchSetHandedOff(BaseModel):
    """Set one handed-off time on many families at once (``null`` clears it)."""

    family_ids: list[int] = Field(..., min_length=1)
    handed_off_at: datetime | None


class DeliveryHandedOffUpdate(BaseModel):
    """Delivery-capable hand-off stamp. Omitted/null stamps now; empty string clears."""

    handed_off_at: clearable_datetime()


class FamilyDetail(BaseModel):
    id: int
    referrer_id: int | None
    referrer_name: Optional[str] = None
    delivery_user_id: int | None = None
    delivery_user_name: Optional[str] = None
    display_id: str | None = None
    family_name: str
    bio: Optional[str] = None
    address: str
    phone_number: str
    # Optional: column-filtered list responses omit fields not requested
    # (the lookups are skipped too). Always present in detail responses.
    family_wish: str | None = None
    contact_name: str
    verification_status: FamilyVerificationStatus
    deleted_at: datetime | None = None
    person_count: int | None = None
    wish_approval_status: WishApprovalStatus
    wish_review_requested_at: datetime | None = None
    wish_rejection_reason: Optional[str] = None
    cash_only: bool = False
    referrer_notes: str | None = None
    # Delivery method; populated only by admin endpoints.
    delivery_method: DeliveryMethod | None = None
    # Delivery schedule; populated only by admin endpoints.
    delivery_date: date | None = None
    delivery_time: DeliveryTime | None = None
    # Handed-off timestamp; populated only by admin and delivery endpoints.
    handed_off_at: datetime | None = None
    # Admin endpoints only (null elsewhere; referrer self-service shares this schema).
    contact_email: str | None = None
    # Claim info for admin families table
    claim_status: str | None = None
    claim_commitment_type: str | None = None
    claim_donor_name: str | None = None
    claim_id: int | None = None

    model_config = {"from_attributes": True}


class FamilySelfServiceDetail(BaseModel):
    """Family detail for family self-service — excludes referrer_notes."""

    id: int
    referrer_id: int | None
    referrer_name: Optional[str] = None
    display_id: str
    family_name: str
    bio: Optional[str]
    address: str
    phone_number: str
    family_wish: str
    contact_name: str
    verification_status: FamilyVerificationStatus
    deleted_at: datetime | None
    person_count: int
    wish_approval_status: WishApprovalStatus
    wish_review_requested_at: datetime | None = None
    wish_rejection_reason: Optional[str] = None
    # Hand-off timestamp — gates the thank-you photos card; set by admin or
    # delivery-capable users once the family's gifts have been handed off.
    # Timestamp only; no sponsor data.
    handed_off_at: datetime | None = None

    model_config = {"from_attributes": True}


class FamilySummary(BaseModel):
    id: int
    display_id: str
    family_name: str
    family_wish: str
    contact_name: str
    referrer_id: int | None
    delivery_user_id: int | None = None
    delivery_user_name: Optional[str] = None
    verification_status: FamilyVerificationStatus
    deleted_at: datetime | None
    person_count: int = 0
    wish_approval_status: WishApprovalStatus
    wish_review_requested_at: datetime | None = None
    wish_rejection_reason: Optional[str] = None
    has_notes: bool = False

    model_config = {"from_attributes": True}


class FamilyReviewRequest(BaseModel):
    """Body for reject-wishes endpoints carrying the rejection reason."""

    reason: str = Field(..., min_length=1, max_length=400)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, v: str) -> str:
        return sanitize_plain_text(v)


class FamilyReviewList(BaseModel):
    """Review queue item for referrer and admin review list endpoints."""

    id: int
    display_id: str
    family_name: str
    contact_name: str
    referrer_id: int | None = None
    referrer_name: Optional[str] = None
    person_count: int = 0
    wish_review_requested_at: datetime
    wish_rejection_reason: Optional[str] = None


class PendingFamilySummary(BaseModel):
    """Like FamilySummary but adds verification_status and created_at for the verification queue."""

    id: int
    display_id: str
    family_name: str
    family_wish: str
    contact_name: str
    verification_status: FamilyVerificationStatus
    person_count: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


class FamilySelfRegisterResponse(BaseModel):
    """Returned when a family self-registers via invite."""

    user: UserResponse
    family: FamilySummary


class FamilyListResponse(BaseModel):
    families: list[FamilyDetail]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


# Wish schemas


def _normalize_size_or_color(v: str | None) -> str | None:
    """``None``/``""``/``"0"`` (the UI's N/A marker) → ``None``; other values sanitize."""
    if v is None or v == "" or v == "0":
        return None
    return sanitize_plain_text(v)


class WishCreate(BaseModel):
    """Create a single wish for a person (person_id inferred from route)."""

    type: WishType
    description: str = Field(..., min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    size: str | None = Field(None, max_length=WISH_SIZE_MAX_LENGTH)
    color: str | None = Field(None, max_length=WISH_COLOR_MAX_LENGTH)

    @field_validator("description")
    @classmethod
    def clean_description(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("size")
    @classmethod
    def normalize_size(cls, v: str | None) -> str | None:
        return _normalize_size_or_color(v)

    @field_validator("color")
    @classmethod
    def normalize_color(cls, v: str | None) -> str | None:
        return _normalize_size_or_color(v)


class WishUpdate(BaseModel):
    """Size/color clear on ``""`` or ``"0"`` (the UI's N/A marker)."""

    type: WishType | None = None
    description: Optional[str] = Field(None, min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    size: clearable_text(WISH_SIZE_MAX_LENGTH, zero_as_clear=True)
    color: clearable_text(WISH_COLOR_MAX_LENGTH, zero_as_clear=True)

    @field_validator("description")
    @classmethod
    def clean_description(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)


class WishSummary(BaseModel):
    """Compact wish representation embedded in person responses."""

    id: int
    display_id: str | None = None
    type: WishType
    description: str
    size: str | None = None
    color: str | None = None
    assigned_to_id: int | None = None
    purchased_at: date | None = None
    purchased_where: str | None = None
    received_at: date | None = None
    purchaser_note: str | None = None
    printed_at: datetime | None = None

    model_config = {"from_attributes": True}


class DonorWishSummary(BaseModel):
    """Content only — purchase tracking is org-role and never exposed to donors."""

    id: int
    display_id: str | None = None
    type: WishType
    description: str
    size: str | None = None
    color: str | None = None

    model_config = {"from_attributes": True}


class WishDetail(WishSummary):
    """Full wish with person info (person fields are null for family wishes)."""

    person_id: int | None = None
    person_given_name: str | None = None
    person_family_name: str | None = None


class AdminWishUpdate(BaseModel):
    type: WishType | None = None
    description: Optional[str] = Field(None, min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    size: clearable_text(WISH_SIZE_MAX_LENGTH, zero_as_clear=True)
    color: clearable_text(WISH_COLOR_MAX_LENGTH, zero_as_clear=True)
    assigned_to_id: clearable_fk()
    purchased_at: clearable_date()
    purchased_where: clearable_text(200)
    received_at: clearable_date()
    purchaser_note: clearable_text(400)

    @field_validator("description")
    @classmethod
    def clean_description(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)


class WishPurchaseMark(BaseModel):
    """``purchased_at`` omitted/null → today (Pacific); ``''`` clears."""

    purchased_at: clearable_date()
    purchased_where: clearable_text(200)
    purchaser_note: clearable_text(400)
    received_at: clearable_date()


class AdminWishPurchaseMark(WishPurchaseMark):
    """Admin-only mark-purchased. Unassigned wishes are always claimed by the
    calling admin; ``assign_to_self`` additionally takes over a wish someone
    else holds, so the purchase and the new assignee land together.
    """

    assign_to_self: bool = False


class WishBatchAssign(BaseModel):
    """``assigned_to_id: 0`` unassigns the selected wishes."""

    wish_ids: list[int] = Field(..., min_length=1)
    assigned_to_id: int


class WishBatchMarkPurchased(BaseModel):
    """Same date semantics as the single mark-purchased; ``purchaser_note``
    is not touched — notes are per-item.
    """

    wish_ids: list[int] = Field(..., min_length=1)
    purchased_at: clearable_date()
    purchased_where: clearable_text(200)
    received_at: clearable_date()


class AdminWishBatchMarkPurchased(WishBatchMarkPurchased):
    """Admin-only batch mark-purchased. Unassigned wishes are always claimed
    by the caller; ``assign_to_self`` additionally takes over every selected
    wish someone else holds — "I bought these myself".
    """

    assign_to_self: bool = False


class WishBatchReceivedMark(BaseModel):
    """Nothing but ``received_at`` is touched — a gift can arrive without a
    recorded purchase.
    """

    wish_ids: list[int] = Field(..., min_length=1)
    received_at: clearable_date()


class WishBatchPrintMark(BaseModel):
    wish_ids: list[int] = Field(..., min_length=1)


class WishSponsorship(BaseModel):
    claim_id: int
    commitment_type: CommitmentType


class WishListSummary(BaseModel):
    id: int
    display_id: str | None = None
    type: WishType
    description: str
    size: str | None = None
    color: str | None = None
    person_id: int | None = None
    person_given_name: str | None = None
    person_role: PersonRole | None = None
    person_age: int | None = None
    person_note: str | None = None
    family_id: int
    family_name: str | None = None
    family_contact_name: str | None = None
    family_phone_number: str | None = None
    family_address: str | None = None
    family_verification_status: FamilyVerificationStatus | None = None
    family_bio: str | None = None
    family_referrer_notes: str | None = None
    family_cash_only: bool | None = None
    family_sponsored: WishSponsorship | None = None
    family_wish_approval_status: WishApprovalStatus | None = None
    referrer_name: str | None = None
    referrer_phone_number: str | None = None
    referrer_pickup_window: datetime | None = None
    assigned_to_id: int | None = None
    assigned_to_name: str | None = None
    purchased_at: date | None = None
    purchased_where: str | None = None
    received_at: date | None = None
    purchaser_note: str | None = None
    printed_at: datetime | None = None
    created_at: datetime | None = None


class WishListResponse(BaseModel):
    """Paginated wish list response."""

    wishes: list[WishListSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class PurchaserWishSummary(BaseModel):
    """Non-PII context only. ``wish_approval_status`` gates the public
    wishlist link on ``fully_approved``.
    """

    id: int
    display_id: str | None = None
    type: WishType
    description: str
    size: str | None = None
    color: str | None = None
    person_id: int | None = None
    person_given_name: str | None = None
    person_role: PersonRole | None = None
    person_age: int | None = None
    person_note: str | None = None
    family_id: int
    family_display_id: str = "0"
    family_bio: str | None = None
    family_cash_only: bool | None = None
    wish_approval_status: WishApprovalStatus | None = None
    referrer_pickup_window: datetime | None = None
    assigned_to_id: int | None = None
    purchased_at: date | None = None
    purchased_where: str | None = None
    received_at: date | None = None
    purchaser_note: str | None = None
    printed_at: datetime | None = None
    created_at: datetime | None = None


class PurchaserWishUpdate(BaseModel):
    """Purchasers can only update purchaser_note and received_at."""

    purchaser_note: clearable_text(400)
    received_at: clearable_date()


class PurchaserWishListResponse(BaseModel):
    """Paginated wish list response for purchaser views."""

    wishes: list[PurchaserWishSummary]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class WishCardWish(DonorWishSummary):
    """Adds the optionally-printed purchase fields; ``printed_at`` is
    sheet-page tracking, not printed on the card.
    """

    purchased_where: str | None = None
    purchaser_note: str | None = None
    printed_at: datetime | None = None


class WishCardPerson(BaseModel):
    """Single person on a wish-card sheet (no family PII)."""

    display_id: str
    given_name: str
    role: PersonRole
    age: int
    wishes: list[WishCardWish] = []


class WishCardFamily(BaseModel):
    """A family (or person) appears iff ≥1 of its wishes is in the sheet's set — by default
    the ones assigned to the viewer; ``family_wish`` iff the family wish itself is.
    """

    display_id: str
    family_wish: WishCardWish | None = None
    people: list[WishCardPerson] = []


def validate_wish_list(wishes: list[WishCreate]) -> None:
    """Validate non-empty wish list with no duplicate types."""
    if not wishes:
        raise ValueError("At least one wish is required")
    types = {w.type for w in wishes}
    if len(types) != len(wishes):
        raise ValueError("Duplicate wish types in batch")


def validate_wishes_for_age(wishes: list[WishCreate], age: int) -> None:
    """Validate that wishes match the person's age.

    Raises ValueError with a descriptive message on failure.
    """
    types = {w.type for w in wishes}
    if age >= 18:
        if types != {WishType.adult}:
            raise ValueError(f"Adult (age {age}) must have exactly one 'adult' wish. Got: {sorted(types)}")
    else:
        if types != {WishType.practical, WishType.fun}:
            raise ValueError(f"Child (age {age}) must have one 'practical' and one 'fun' wish. Got: {sorted(types)}")


# Admin CRUD schemas — People


class PersonCreate(BaseModel):
    family_id: int
    given_name: str = Field(..., min_length=1, max_length=GIVEN_NAME_MAX_LENGTH)
    role: PersonRole
    age: int = Field(..., ge=0, le=200)
    wishes: list[WishCreate]
    note: Optional[str] = Field(None, max_length=PERSON_NOTE_MAX_LENGTH)

    @field_validator("given_name")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("note")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("wishes")
    @classmethod
    def validate_wishes(cls, v: list[WishCreate], info) -> list[WishCreate]:
        validate_wish_list(v)
        age = info.data.get("age")
        if age is not None:
            validate_wishes_for_age(v, age)
        return v


class PersonUpdate(BaseModel):
    given_name: Optional[str] = Field(None, min_length=1, max_length=GIVEN_NAME_MAX_LENGTH)
    role: Optional[PersonRole] = None
    age: Optional[int] = Field(None, ge=0, le=200)
    wishes: list[WishCreate] | None = None
    note: Optional[str] = Field(None, max_length=PERSON_NOTE_MAX_LENGTH)

    @field_validator("given_name", "note")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("wishes")
    @classmethod
    def validate_wishes(cls, v: list[WishCreate] | None) -> list[WishCreate] | None:
        if v is None:
            return v
        validate_wish_list(v)
        return v

    @model_validator(mode="after")
    def _validate_wishes_match_age(self) -> "PersonUpdate":
        """Wishes without age are validated in the route against the stored age."""
        if self.wishes is not None and self.age is not None:
            validate_wishes_for_age(self.wishes, self.age)
        return self


class PersonDetail(BaseModel):
    id: int
    family_id: int
    display_id: str | None = None
    given_name: str
    role: PersonRole
    age: int
    note: Optional[str] = None
    created_at: datetime
    deleted_at: datetime | None = None
    wishes: list[WishSummary] = []

    model_config = {"from_attributes": True}


class PersonListResponse(BaseModel):
    people: list[PersonDetail]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


# Admin CRUD schemas — Users


class AdminUserCreate(BaseModel):
    """Admin-only: create a new user."""

    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)
    password: PasswordField
    role: UserRole
    display_name: Optional[str] = Field(None, max_length=DISPLAY_NAME_MAX_LENGTH)
    referrer_id: Optional[int] = None
    family_id: Optional[int] = None

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)


class AdminUserUpdate(BaseModel):
    """No password field — use the reset endpoint; ``display_name`` can't be cleared."""

    display_name: Optional[str] = Field(None, max_length=DISPLAY_NAME_MAX_LENGTH)
    role: Optional[UserRole] = None
    referrer_id: clearable_fk()
    family_id: clearable_fk()

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, v: str | None) -> str | None:
        if v is None:
            return v
        if v == "":
            raise ValueError("display_name cannot be empty")
        return sanitize_plain_text(v)


class UserPasswordReset(BaseModel):
    """Admin-only: reset a user's password via the dedicated endpoint."""

    password: PasswordField


class UserDetail(BaseModel):
    id: int
    email: str
    display_name: str
    role: UserRole
    referrer_id: Optional[int] = None
    family_id: Optional[int] = None
    deleted_at: Optional[datetime] = None
    created_at: datetime
    referrer_name: Optional[str] = None
    family_name: Optional[str] = None

    model_config = {"from_attributes": True}


class UserListResponse(BaseModel):
    users: list[UserDetail]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


# Admin CRUD schemas — Deadlines


class DeadlineCreate(BaseModel):
    """``due_date`` may be omitted — undated rows are inert."""

    type: DeadlineType
    label: str = Field(..., min_length=1, max_length=100)
    due_date: date | None = None
    mode: DeadlineMode = DeadlineMode.display

    @field_validator("label")
    @classmethod
    def clean_label(cls, v: str) -> str:
        return sanitize_plain_text(v)


class DeadlineUpdate(BaseModel):
    """``due_date: ""`` clears to NULL; ``label`` cannot be cleared."""

    label: Optional[str] = Field(None, min_length=1, max_length=100)
    due_date: clearable_date()
    mode: DeadlineMode | None = None

    @field_validator("label")
    @classmethod
    def clean_label(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)


class DeadlineItem(BaseModel):
    id: int
    type: DeadlineType
    label: str
    due_date: date | None = None
    mode: DeadlineMode
    created_at: datetime

    model_config = {"from_attributes": True}


class DeadlineListResponse(BaseModel):
    """No pagination/columns — a handful-of-rows settings list."""

    deadlines: list[DeadlineItem]


# Public families list schemas


class PublicFamilySummary(BaseModel):
    """No PII — only ``display_id`` identifies the family. ``claim_status``
    is "active"/"fulfilled" on sponsored families, null when available.
    """

    id: int
    display_id: str
    bio: str | None = None
    person_count: int
    min_age: int | None = None
    max_age: int | None = None
    cash_only: bool = False
    claim_status: str | None = None

    model_config = {"from_attributes": True}


class PublicFamilyListResponse(BaseModel):
    """Paginated public families list response."""

    families: list[PublicFamilySummary]
    total: int = 0
    page: int = 1
    page_size: int = 12
    total_pages: int = 0
    # End-of-season banner counts — global and filter-independent. ``available_count`` is the
    # in-scope families with no live claim; ``open_gift_count`` the available ones not cash-locked.
    # See ``families_routes`` for where they are computed.
    fulfilled_count: int = 0
    in_scope_count: int = 0
    available_count: int = 0
    open_gift_count: int = 0


# Public wish-list schemas


class PersonWishItem(BaseModel):
    """Single person on the public wish list."""

    display_id: str
    given_name: str
    role: PersonRole
    age: int
    note: str | None = None
    wishes: list[DonorWishSummary] = []

    model_config = {"from_attributes": True}


class FamilyWishListResponse(BaseModel):
    """``family_name`` is intentionally excluded — ``display_id`` identifies the family."""

    display_id: str
    bio: str | None = None
    family_wish: DonorWishSummary | None = None
    people: list[PersonWishItem]
    claimed_by_current_user: bool = False
    claim_status: str | None = None
    claim_id: int | None = None
    cash_only: bool = False


# Packing slip schemas


class PackingSlipPersonItem(BaseModel):
    display_id: str
    given_name: str
    role: PersonRole
    age: int
    note: str | None = None
    wishes: list[WishSummary] = []


class PackingSlipItem(BaseModel):
    """Volunteer-safe: no family_name/contact_name/bio."""

    id: int
    display_id: str
    family_wish: str
    people: list[PackingSlipPersonItem] = []


# Delivery slip schemas


class DeliverySlipItem(BaseModel):
    """Deliberately carries family PII — the driver needs it."""

    id: int
    display_id: str
    family_name: str
    address: str
    contact_name: str
    phone_number: str
    delivery_method: DeliveryMethod | None = None
    delivery_date: date | None = None
    delivery_time: DeliveryTime | None = None
    gift_count: int = 0


# Self-service schemas (referrer / family — no FK IDs in body)


class FamilyCreateByReferrer(BaseModel):
    """Referrer creates a family — referrer_id is inferred from the session."""

    family_name: str = Field(..., min_length=1, max_length=FAMILY_NAME_MAX_LENGTH)
    family_wish: str = Field(..., min_length=1, max_length=WISH_DESCRIPTION_MAX_LENGTH)
    contact_name: str = Field(..., min_length=1, max_length=CONTACT_NAME_MAX_LENGTH)
    bio: Optional[str] = Field(None, max_length=FAMILY_BIO_MAX_LENGTH)
    address: str = Field(..., min_length=1, max_length=ADDRESS_MAX_LENGTH)
    phone_number: str = Field(..., min_length=1, max_length=PHONE_NUMBER_MAX_LENGTH)

    @field_validator("family_name", "family_wish", "contact_name", "address", "phone_number")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("bio")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("phone_number")
    @classmethod
    def check_phone(cls, v: str) -> str:
        validate_phone_number(v)
        return v


class PersonCreateInFamily(BaseModel):
    """Create a person inside a family — family_id is inferred from the URL or session."""

    given_name: str = Field(..., min_length=1, max_length=GIVEN_NAME_MAX_LENGTH)
    role: PersonRole
    age: int = Field(..., ge=0, le=200)
    wishes: list[WishCreate]
    note: Optional[str] = Field(None, max_length=PERSON_NOTE_MAX_LENGTH)

    @field_validator("given_name")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return sanitize_plain_text(v)

    @field_validator("note")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return sanitize_plain_text(v)

    @field_validator("wishes")
    @classmethod
    def validate_wishes(cls, v: list[WishCreate], info) -> list[WishCreate]:
        validate_wish_list(v)
        age = info.data.get("age")
        if age is not None:
            validate_wishes_for_age(v, age)
        return v


# Donor self-registration schemas


class DonorSelfRegister(BaseModel):
    """Public: donor self-registration (open, no invite code required)."""

    display_name: str = Field(..., min_length=1, max_length=DISPLAY_NAME_MAX_LENGTH)
    email: str = Field(..., min_length=1, max_length=MAX_EMAIL_LENGTH)
    password: PasswordField

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return validate_email(v)

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, v: str) -> str:
        return sanitize_plain_text(v)


class DonorSelfRegisterResponse(BaseModel):
    """Returned when a donor self-registers."""

    user: UserResponse


# Donor claim schemas


class FamilyInfo(BaseModel):
    """Minimal family info carried by claim responses.

    Deliberately PII-free (no family name/contact/address) — donors see
    only the display id and household summary.
    """

    id: int
    display_id: str
    bio: str | None = None
    person_count: int
    min_age: int | None = None
    max_age: int | None = None
    # Lets the UI mark a claim whose family was deleted, instead of showing a
    # bare "no members" page.
    deleted: bool = False


class FamilyClaimSummary(BaseModel):
    """Compact claim representation for list views."""

    id: int
    family: FamilyInfo
    commitment_type: CommitmentType
    payment_status: ClaimPaymentStatus
    notes: str | None = None
    created_at: datetime
    fulfilled_at: datetime | None = None
    # Payment fields — for cash claims (gift claims stay at the defaults).
    paid_at: datetime | None = None
    # Derived; may already be past while the claim is pending (sweep lag) —
    # clients render such items as expired.
    payment_expires_at: datetime | None = None
    zeffy_payment_id: str | None = None
    includes_groceries: bool = False
    email_error: str | None = None

    model_config = {"from_attributes": True}

    @model_serializer(mode="wrap")
    def _serialize(self, handler):
        result = handler(self)
        if self.email_error is None:
            result.pop("email_error", None)
        return result


class FamilyClaimDetail(BaseModel):
    """Full claim detail with wish list."""

    id: int
    family: FamilyInfo
    commitment_type: CommitmentType
    payment_status: ClaimPaymentStatus
    notes: str | None = None
    created_at: datetime
    fulfilled_at: datetime | None = None
    paid_at: datetime | None = None
    # Derived: created_at + CASH_CLAIM_PAYMENT_HOURS for pending cash claims,
    # None otherwise (see FamilyClaimSummary).
    payment_expires_at: datetime | None = None
    zeffy_payment_id: str | None = None
    includes_groceries: bool = False
    donor_user_id: int
    donor_display_name: str
    family_wish: DonorWishSummary | None = None
    people: list[PersonWishItem] = []

    model_config = {"from_attributes": True}


class AdminClaim(FamilyClaimSummary):
    """Active and cancelled claims — the only admin surface where cancelled
    sponsorships are readable.
    """

    donor_user_id: int
    donor_display_name: str
    donor_email: str
    family_name: str
    deleted_at: datetime | None


class AdminClaimListResponse(BaseModel):
    claims: list[AdminClaim]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class AdminClaimSponsor(BaseModel):
    """A donor with at least one active (non-deleted) claim.

    Dropdown option for filters that narrow by sponsor (e.g. the admin wish
    list's "Sponsorship" filter).
    """

    user_id: int
    display_name: str
    email: str


class AdminClaimSponsorListResponse(BaseModel):
    sponsors: list[AdminClaimSponsor]


class FamilyClaimCreate(BaseModel):
    """Body for creating a family claim."""

    commitment_type: CommitmentType


class FamilyClaimUpdate(BaseModel):
    """Non-admin partial update for a claim.

    No status field — only owner or admin can modify, and status changes
    go through dedicated endpoints (fulfill, cancel).
    """

    commitment_type: CommitmentType | None = None
    notes: clearable_text(500)


# Donor cart (cash sponsorship checkout)


class CartItem(BaseModel):
    """One committed (in-progress) pending cash claim in the donor's cart."""

    claim_id: int
    family: FamilyInfo
    includes_groceries: bool
    line_total_usd: int
    # Derived; may already be past while the claim is pending (sweep lag).
    payment_expires_at: datetime | None = None


class CartResponse(BaseModel):
    """The server half of the cart page; the frontend merges these committed
    items with the local uncommitted ones. The live price fields exist so the
    frontend never mirrors config in build-time constants.
    """

    items: list[CartItem]
    item_count: int
    total_usd: int
    cash_claim_amount_usd: int
    cash_claim_groceries_amount_usd: int
    payment_expires_at: datetime | None = None
    # Set when the window's "please pay" nudge failed and never succeeded;
    # the cart shows an inline note when set.
    email_error: str | None = None


class CartItemUpdate(BaseModel):
    """Body for PATCH /api/donor/cart/items/{claim_id}."""

    includes_groceries: bool


class CartCheckoutItem(BaseModel):
    """One uncommitted cart item submitted at checkout."""

    family_id: int
    includes_groceries: bool = False


class CartCheckoutRequest(BaseModel):
    """Body for POST /api/donor/cart/checkout.

    ``items`` is the donor's uncommitted (frontend-local) cart; an empty
    body is a pure re-checkout of the existing pending cart.
    """

    items: list[CartCheckoutItem] = []


class CartCheckoutResponse(BaseModel):
    """Zeffy forms can't pre-fill the amount — the donor enters the total by
    hand; the returned claim ids drop out of local storage.
    """

    zeffy_url: str
    claim_ids: list[int]


class CartConfirmResponse(BaseModel):
    """POST /api/donor/cart/confirm result.

    * ``pending`` — no matching payment found yet (keep polling the cart).
    * ``mismatch`` — this donor paid a different amount on the campaign
      (``expected_usd`` vs ``found_usd``); an admin can match manually.
    * ``paid`` — the payment was applied; ``claims`` are the now-paid claims.
    """

    status: Literal["pending", "mismatch", "paid"]
    expected_usd: int | None = None
    found_usd: int | None = None
    claims: list[FamilyClaimSummary] = []


class AdminClaimReassignDonor(BaseModel):
    """Body for the admin reassign-donor endpoint."""

    donor_user_id: int


class AdminClaimMarkPaid(BaseModel):
    """Body for the admin mark-paid endpoint (offline cash/cheque with no
    Zeffy record). ``zeffy_payment_id`` is optional — set when the offline
    payment does have a Zeffy record to link."""

    zeffy_payment_id: str | None = None


# Admin Zeffy reconciliation (unmatched-payments page)


class AdminZeffyPayment(BaseModel):
    """One mirrored Zeffy payment enriched with local match state.

    ``matched`` / ``claim_ids`` are local: the live claims storing this
    payment id (a matched payment lists them; an unmatched one has none).
    ``seen_at`` is the admin's "no action needed" acknowledgment; the
    snapshot fields (incl. ``refund_status``) are refreshed by the match
    endpoint and the sync walk's newest known row, so a recent refund shows
    up.
    """

    id: str
    created_at: datetime
    amount_cents: int
    currency: str
    buyer_name: str | None = None
    buyer_email: str | None = None
    receipt_url: str | None = None
    claim_ids: list[int]
    matched: bool
    seen_at: datetime | None = None
    refund_status: str = "none"


class AdminZeffyPaymentsResponse(BaseModel):
    """Mirrored payment list — the standard admin page envelope (the local
    table is the source; the webhook, the hourly sync, and Sync now keep
    it fresh)."""

    payments: list[AdminZeffyPayment]
    total: int = 0
    page: int = 1
    page_size: int = 20
    total_pages: int = 0


class AdminZeffyUnmatchedSummary(BaseModel):
    """The admin dashboard banner: how many mirrored payments are waiting
    for action (no live match, no "seen" acknowledgment) and the oldest."""

    count: int = 0
    oldest_created_at: datetime | None = None


class AdminZeffySyncResponse(BaseModel):
    """Result of an admin-triggered "sync now" pull of the campaign's
    payments into the local mirror."""

    new_count: int = 0
    updated_count: int = 0


class AdminZeffySeenResponse(BaseModel):
    """Result of marking a payment seen / clearing the acknowledgment."""

    payment_id: str
    seen_at: datetime | None = None


class AdminZeffyPendingClaimItem(BaseModel):
    """One active unpaid cash claim in the match-modal payload."""

    claim_id: int
    family: FamilyInfo
    includes_groceries: bool
    line_total_usd: int
    payment_expires_at: datetime | None = None


class AdminZeffyPendingDonorGroup(BaseModel):
    """Unpaid cash claims grouped by donor (match-modal: per-donor
    checkboxes + expected amount)."""

    donor_id: int
    donor_email: str
    donor_display_name: str | None = None
    item_count: int
    total_usd: int
    claims: list[AdminZeffyPendingClaimItem]


class AdminZeffyPendingClaimsResponse(BaseModel):
    """GET /api/admin/zeffy/pending-claims — grouped modal data (no
    columns/pagination, the admin_deadlines precedent)."""

    donors: list[AdminZeffyPendingDonorGroup]


class AdminZeffyMatchRequest(BaseModel):
    """Body for the admin manual match: the claims the payment covers.

    A subset of a donor's cart is fine (a $600 payment covering one $500
    claim — the admin's judgment)."""

    claim_ids: list[int]


class AdminZeffyMatchResponse(BaseModel):
    payment_id: str
    claims: list[FamilyClaimSummary]


class AdminZeffyUnmatchResponse(BaseModel):
    payment_id: str
    claim_ids: list[int]


# Admin thank-you emails (fulfilled sponsors + general-donation donors)


class ThankYouDonor(BaseModel):
    """One donor on the thank-you list.

    ``source`` is ``claims`` (at least one fulfilled sponsorship),
    ``general`` (one or more general-donation payments), or ``both`` —
    the opposite side's fields stay zero/null. Names: the donor account's
    display name (claim donors) or the newest general-donation buyer name.

    A sponsored family's thank-you note and photos are not carried here —
    they forward to the sponsor as their own email, per family, from the
    family thank-you section.
    """

    email: str
    display_name: str | None = None
    source: Literal["claims", "general", "both"]
    # Fulfilled-sponsorship side.
    claim_count: int = 0
    # Sponsored family names, in fulfillment order.
    claim_family_names: list[str] = []
    latest_fulfilled_at: datetime | None = None
    # General-donation side (campaign payments stored on no sponsorship).
    general_payment_count: int = 0
    general_total_cents: int = 0
    latest_donation_at: datetime | None = None
    # Newest of the two side dates — non-null for every listable row.
    latest_activity_at: datetime | None = None
    # Thanked state — null until the admin marks it (manual or via send).
    thanked_at: datetime | None = None
    thanked_by_name: str | None = None


class ThankYouDonorsResponse(BaseModel):
    donors: list[ThankYouDonor]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class ThankYouMarkRequest(BaseModel):
    """Body for mark/unmark-thanked.

    The email rides in the body, not the path: the request middleware logs
    every path (PII minimization — no donor emails in logs), mirroring the
    resubscribe endpoint's body-carrying precedent."""

    email: str = Field(..., min_length=1, max_length=120)


class ThankYouThankedResponse(BaseModel):
    """Result of marking a donor thanked / clearing the mark."""

    email: str
    thanked_at: datetime | None = None


# Admin family thank-you forwarding (families that shared a note or photos)


class FamilyThanksPhotoRef(BaseModel):
    """A family thank-you upload riding on a family-thanks row: the marker
    token the forward inserts, plus its upload time."""

    id: int
    url_token: str
    created_at: datetime


class FamilyThanksSponsor(BaseModel):
    """The family's current sponsor, for the forward's pre-filled recipient.

    Absent when the family has no active claim — its gifts were covered by
    general donations, or the claim was since deleted. Those families still
    list and still forward; the admin supplies the address.
    """

    email: str
    display_name: str | None = None


class FamilyThanksItem(BaseModel):
    """One family that has shared a thank-you (a photo upload or a note).

    ``pending`` is the actionable state: never forwarded, or material newer
    than the forward. It is derived server-side so the rule lives in one
    place — the row's freshness compares upload times against
    ``forwarded_at`` rather than being reset in code.
    """

    id: int
    # The family's public display ID ("From Family #3-2"), "0" when the
    # family is not in the active enumeration.
    display_id: str
    family_name: str
    photos: list[FamilyThanksPhotoRef] = []
    note: str | None = None
    # Newest upload, or the note's last edit — the list's default sort input.
    latest_material_at: datetime | None = None
    sponsor: FamilyThanksSponsor | None = None
    forwarded_at: datetime | None = None
    pending: bool = True


class FamilyThanksListResponse(BaseModel):
    families: list[FamilyThanksItem]
    total: int = 0
    page: int = 1
    page_size: int = 50
    total_pages: int = 0


class FamilyThanksForwardedResponse(BaseModel):
    """Result of marking a family's thank-you forwarded / clearing the mark."""

    family_id: int
    forwarded_at: datetime | None = None


class FamilyThanksUnforwardedSummary(BaseModel):
    """The admin dashboard banner: how many families have thank-you material
    still pending a forward, plus the newest material."""

    count: int = 0
    newest_material_at: datetime | None = None
