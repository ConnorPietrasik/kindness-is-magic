"""Shared user validation helpers.

Used by both :mod:`app.auth_routes` (raises ``HTTPException``) and
:mod:`app.csv_import` (appends errors to the import summary).
"""

import re

from app.models import UserRole

# Plain-text sanitization

_HTML_TAG_RE = re.compile(r"<[^>]+>")


def sanitize_plain_text(value: str) -> str:
    """Reject any HTML-like content and normalize whitespace.

    Raises ``ValueError`` if angle-bracket tag patterns are detected,
    preventing XSS payloads from entering the database.
    """
    if _HTML_TAG_RE.search(value):
        raise ValueError("HTML tags are not allowed")
    # Collapse runs of whitespace (newlines, tabs, multiple spaces)
    return re.sub(r"\s+", " ", value).strip()


def sanitize_multiline_text(value: str) -> str:
    """Like :func:`sanitize_plain_text` but line breaks survive.

    Normalizes CRLF/CR to LF, collapses horizontal whitespace within each
    line, and caps runs of blank lines at one. Raises ``ValueError`` on
    HTML-like content.
    """
    if _HTML_TAG_RE.search(value):
        raise ValueError("HTML tags are not allowed")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in value.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    out: list[str] = []
    blank = False
    for line in lines:
        if not line:
            if not blank:
                out.append("")
                blank = True
        else:
            out.append(line)
            blank = False
    return "\n".join(out).strip()


# Phone number


def validate_phone_number(value: str) -> str:
    """Validate that a phone number contains at least 10 digits.

    Raises ``ValueError`` if the digit count is too low.
    Returns the value unchanged (sanitization is handled by ``sanitize_plain_text``).
    """
    digits = re.sub(r"\D", "", value)
    if len(digits) < 10:
        raise ValueError("phone_number must contain 10 digits")
    return value


# Email

_EMAIL_RE = re.compile(r"^[\w.+-]+@[\w-]+\.[\w.-]+$")

# Must match the String(120) email column widths in models.py.
MAX_EMAIL_LENGTH = 120


def validate_email(email: str) -> str:
    """Normalize an email address.

    Raises ``ValueError`` if the address does not match the basic pattern
    or exceeds ``MAX_EMAIL_LENGTH`` characters.
    """
    normalized = email.strip().lower()
    if len(normalized) > MAX_EMAIL_LENGTH:
        raise ValueError(f"Email address too long (max {MAX_EMAIL_LENGTH} characters)")
    if not _EMAIL_RE.match(normalized):
        raise ValueError(f"Invalid email address: {email}")
    return normalized


# Role-consistency checks


def validate_user_role_consistency(
    role: UserRole,
    referrer_id: int | None,
    family_id: int | None,
) -> list[str]:
    """Return a list of error strings (empty when valid).

    Rules::

        admin     → must NOT have referrer_id or family_id
        referrer  → MUST  have referrer_id, must NOT have family_id
        family    → MUST  have family_id, must NOT have referrer_id
        purchaser → must NOT have referrer_id or family_id
    """
    errors: list[str] = []

    if role == UserRole.admin:
        if referrer_id is not None:
            errors.append("Admin users must not have referrer_id")
        if family_id is not None:
            errors.append("Admin users must not have family_id")

    elif role == UserRole.referrer:
        if referrer_id is None:
            errors.append("Referrer users must have a referrer_id")
        if family_id is not None:
            errors.append("Referrer users must not have a family_id")

    elif role == UserRole.family:
        if family_id is None:
            errors.append("Family users must have a family_id")
        if referrer_id is not None:
            errors.append("Family users must not have a referrer_id")

    elif role == UserRole.purchaser:
        if referrer_id is not None:
            errors.append("Purchaser users must not have referrer_id")
        if family_id is not None:
            errors.append("Purchaser users must not have family_id")

    elif role == UserRole.delivery:
        if referrer_id is not None:
            errors.append("Delivery users must not have referrer_id")
        if family_id is not None:
            errors.append("Delivery users must not have family_id")

    elif role == UserRole.donor:
        if referrer_id is not None:
            errors.append("Donor users must not have referrer_id")
        if family_id is not None:
            errors.append("Donor users must not have family_id")

    return errors
