"""CSV import logic for bulk-loading referrers, families, people, and users.

CSV Format
----------
The file is divided into *sections*, each introduced by a comment line
starting with ``#``.  Recognised section names (case-insensitive) are:

- **referrers**  — name, family_limit, phone_number
- **families**   — referrer_name, family_name, family_wish, contact_name, bio, address, phone_number, fully_approved
- **people**     — family_name, given_name, age, wish, size, color, fun_wish, role, note
- **users**      — email, password, role, referrer_name_or_id, family_name_or_id, display_name

Sections are processed in dependency order:
    referrers → families → people → users

Unrecognised section names are not imported, but are reported in the
import summary under ``unknown_sections`` so a typo'd header (e.g.
``# referrer``) never silently drops an entire section.

Within each section the first row is the *header* (column names).
Subsequent rows are data.

For ``families``, ``people``, and ``users`` the lookup column
(``referrer_name``, ``family_name``, etc.) matches against already-imported
records first, then falls back to existing DB records.  If nothing matches
the row is recorded as an error.

For ``families`` the optional ``fully_approved`` column marks a family as
fully approved (admin wish lock, donor-visible) at creation: ``yes``/``true``/``1``
(case-insensitive) approve it, ``no``/``false``/``0``/empty leave it at the
default ``family`` lock level, and any other value errors the row.  Existing
families are skipped and never modified by the import.

Blank lines and lines starting with ``#`` (outside of a section header) are
skipped.

Free-text values are length-checked against the database column widths
(the same bounds the JSON API enforces via pydantic ``max_length``).
An over-length cell errors that row instead of raising a varchar overflow
that would 500 and roll back the entire import.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone

import dataclasses

from sqlalchemy.orm import Session

from app.auth import get_password_hash, generate_unique_family_invite_code
from app.models import (
    ADDRESS_MAX_LENGTH,
    CONTACT_NAME_MAX_LENGTH,
    DISPLAY_NAME_MAX_LENGTH,
    FAMILY_BIO_MAX_LENGTH,
    FAMILY_NAME_MAX_LENGTH,
    GIVEN_NAME_MAX_LENGTH,
    PERSON_NOTE_MAX_LENGTH,
    PHONE_NUMBER_MAX_LENGTH,
    REFERRER_NAME_MAX_LENGTH,
    WISH_COLOR_MAX_LENGTH,
    WISH_DESCRIPTION_MAX_LENGTH,
    WISH_SIZE_MAX_LENGTH,
    Family,
    FamilyVerificationStatus,
    Person,
    PersonRole,
    Referrer,
    ReferrerApprovalStatus,
    User,
    UserRole,
    Wish,
    WishLockLevel,
    WishType,
    default_display_name_from_email,
)
from app.response_builders import attach_family_wish
from app.user_validation import (
    sanitize_plain_text,
    validate_email,
    validate_user_role_consistency,
)

# Case-insensitive lookup for the people section's required `role` column.
_PERSON_ROLE_BY_VALUE: dict[str, PersonRole] = {role.value.lower(): role for role in PersonRole}

# Accepted values for the families section's optional `fully_approved` column.
_FULLY_APPROVED_TRUE = {"yes", "true", "1"}
_FULLY_APPROVED_FALSE = {"no", "false", "0"}


# ---------------------------------------------------------------------------
# Result types
# ---------------------------------------------------------------------------


@dataclass
class RowResult:
    """Per-row outcome."""

    row_number: int  # 1-based line in the CSV file (last line for multi-line quoted values)
    entity_type: str  # "referrer" | "family" | "person" | "user"
    action: str  # "created" | "skipped" | "error"
    message: str = ""  # human-readable detail
    db_id: int | None = None  # primary key of the created/updated record


def _row_result_to_dict(r: RowResult) -> dict:
    return dataclasses.asdict(r)


@dataclass
class ImportSummary:
    """Top-level result returned to the API caller."""

    referrers_created: int = 0
    referrers_skipped: int = 0
    referrers_errors: int = 0
    families_created: int = 0
    families_skipped: int = 0
    families_errors: int = 0
    people_created: int = 0
    people_skipped: int = 0
    people_errors: int = 0
    users_created: int = 0
    users_skipped: int = 0
    users_errors: int = 0
    rows: list[RowResult] = field(default_factory=list)
    unknown_sections: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "summary": {
                "referrers": {
                    "created": self.referrers_created,
                    "skipped": self.referrers_skipped,
                    "errors": self.referrers_errors,
                },
                "families": {
                    "created": self.families_created,
                    "skipped": self.families_skipped,
                    "errors": self.families_errors,
                },
                "people": {
                    "created": self.people_created,
                    "skipped": self.people_skipped,
                    "errors": self.people_errors,
                },
                "users": {
                    "created": self.users_created,
                    "skipped": self.users_skipped,
                    "errors": self.users_errors,
                },
            },
            "rows": [_row_result_to_dict(r) for r in self.rows],
            "unknown_sections": list(self.unknown_sections),
        }


# ---------------------------------------------------------------------------
# CSV parsing helpers
# ---------------------------------------------------------------------------

_SECTION_RE = re.compile(r"^\s*#\s*(\w+)\s*$")

# Section names the importer understands; everything else is reported in
# ``ImportSummary.unknown_sections`` instead of being silently dropped.
_KNOWN_SECTIONS = ("referrers", "families", "people", "users")


def _parse_sections(csv_text: str) -> dict[str, list[tuple[int, list[str]]]]:
    """Split raw CSV text into named sections.

    Returns ``{section_name: [(line_number, [header]), (line_number, [row1]), ...]}``
    where ``line_number`` is the 1-based physical line of the row in the
    original file (its last line when a quoted value spans multiple lines).
    """
    sections: dict[str, list[tuple[int, list[str]]]] = {}
    current_section: str | None = None

    reader = csv.reader(io.StringIO(csv_text))
    for row in reader:
        if not row or all(c.strip() == "" for c in row):
            continue

        first = row[0].strip()

        # Detect section header
        m = _SECTION_RE.match(first)
        if m:
            current_section = m.group(1).lower()
            sections.setdefault(current_section, [])
            continue

        if current_section is not None:
            line_num = reader.line_num
            sections[current_section].append((line_num, [c.strip() for c in row]))

    return sections


def _rows_to_dicts(
    section_rows: list[tuple[int, list[str]]],
) -> tuple[list[str], list[tuple[int, dict[str, str]]]]:
    """Convert raw rows into dicts keyed by the header row.

    Returns ``(headers, [(line_number, record), ...])`` preserving each
    record's physical line number from the source file.
    """
    if not section_rows:
        return [], []
    headers = [h.lower().strip() for h in section_rows[0][1]]
    records = []
    for line_num, row in section_rows[1:]:
        d: dict[str, str] = {}
        for i, h in enumerate(headers):
            d[h] = row[i] if i < len(row) else ""
        records.append((line_num, d))
    return headers, records


def _length_error(value: str, field_name: str, max_length: int) -> str | None:
    """Row-error message if ``value`` exceeds the DB column width, else ``None``.

    Mirrors the pydantic ``max_length`` bounds on the JSON API paths so an
    over-length CSV cell becomes a per-row error instead of a varchar
    overflow that 500s the whole import at flush.
    """
    if len(value) > max_length:
        return f"{field_name} too long (max {max_length} characters)"
    return None


# ---------------------------------------------------------------------------
# Lookup helpers — match by name within a session
# ---------------------------------------------------------------------------


def _find_referrer(db: Session, name: str) -> Referrer | None:
    return db.query(Referrer).filter(Referrer.name == name, Referrer.deleted_at.is_(None)).first()


def _find_family(db: Session, name: str) -> Family | None:
    return db.query(Family).filter(Family.family_name == name, Family.deleted_at.is_(None)).first()


def _find_person(db: Session, family_id: int, given_name: str, age: int) -> Person | None:
    return (
        db.query(Person)
        .filter(
            Person.family_id == family_id,
            Person.given_name == given_name,
            Person.age == age,
            Person.deleted_at.is_(None),
        )
        .first()
    )


def _find_user_by_email(db: Session, email: str) -> User | None:
    return db.query(User).filter(User.email == email.lower()).first()


def _resolve_ref_id(name_or_id: str, db: Session) -> int | None:
    """Resolve a referrer reference: integer id first, then name lookup."""
    if not name_or_id:
        return None
    # Try integer ID
    try:
        ref_id = int(name_or_id)
        ref = db.get(Referrer, ref_id)
        if ref is not None and ref.deleted_at is None:
            return ref_id
    except ValueError:
        pass
    # Try name lookup
    ref = _find_referrer(db, name_or_id)
    if ref:
        return ref.id
    return None


def _resolve_family_id(name_or_id: str, db: Session) -> int | None:
    """Resolve a family reference: integer id first, then name lookup."""
    if not name_or_id:
        return None
    try:
        fid = int(name_or_id)
        fam = db.get(Family, fid)
        if fam is not None and fam.deleted_at is None:
            return fid
    except ValueError:
        pass
    fam = _find_family(db, name_or_id)
    if fam:
        return fam.id
    return None


# ---------------------------------------------------------------------------
# Per-entity processors
# ---------------------------------------------------------------------------


def _process_referrers(
    db: Session,
    records: list[tuple[int, dict[str, str]]],
    summary: ImportSummary,
    admin_id: int | None = None,
    dry_run: bool = False,
) -> None:
    """Create referrers from CSV records."""
    for row_num, rec in records:
        name = rec.get("name", "").strip()
        if not name:
            summary.rows.append(RowResult(row_num, "referrer", "error", "Missing 'name'"))
            summary.referrers_errors += 1
            continue

        try:
            name = sanitize_plain_text(name)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "referrer", "error", f"name: {exc}"))
            summary.referrers_errors += 1
            continue

        err = _length_error(name, "name", REFERRER_NAME_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "referrer", "error", err))
            summary.referrers_errors += 1
            continue

        family_limit_raw = rec.get("family_limit", "").strip()
        if not family_limit_raw:
            summary.rows.append(RowResult(row_num, "referrer", "error", "Missing 'family_limit'"))
            summary.referrers_errors += 1
            continue

        try:
            family_limit = int(family_limit_raw)
        except ValueError:
            summary.rows.append(RowResult(row_num, "referrer", "error", f"Invalid family_limit: {family_limit_raw}"))
            summary.referrers_errors += 1
            continue

        phone_number = rec.get("phone_number", "").strip() or ""
        err = _length_error(phone_number, "phone_number", PHONE_NUMBER_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "referrer", "error", err))
            summary.referrers_errors += 1
            continue

        # Skip if already exists
        existing = _find_referrer(db, name)
        if existing:
            summary.rows.append(
                RowResult(
                    row_num,
                    "referrer",
                    "skipped",
                    f"Referrer '{name}' already exists (id={existing.id})",
                )
            )
            summary.referrers_skipped += 1
            continue

        code = generate_unique_family_invite_code(db)
        referrer = Referrer(
            name=name,
            family_limit=family_limit,
            phone_number=phone_number,
            family_invite_code=code,
            approval_status=ReferrerApprovalStatus.approved,
            approved_by_admin_id=admin_id,
            approved_at=datetime.now(timezone.utc),
        )
        db.add(referrer)
        db.flush()
        db.refresh(referrer)
        summary.rows.append(
            RowResult(
                row_num,
                "referrer",
                "created" if not dry_run else "would_create",
                f"Referrer '{name}' {'created' if not dry_run else 'would be created'} (id={referrer.id})",
                referrer.id,
            )
        )
        summary.referrers_created += 1


def _process_families(
    db: Session,
    records: list[tuple[int, dict[str, str]]],
    summary: ImportSummary,
    dry_run: bool = False,
) -> None:
    """Create families from CSV records."""
    for row_num, rec in records:
        # Resolve referrer (optional)
        referrer_ref = rec.get("referrer_name", "").strip()
        referrer_id = None
        if referrer_ref:
            referrer_id = _resolve_ref_id(referrer_ref, db)
            if referrer_id is None:
                summary.rows.append(
                    RowResult(
                        row_num,
                        "family",
                        "error",
                        f"Referrer '{referrer_ref}' not found",
                    )
                )
                summary.families_errors += 1
                continue

        # family_name (required)
        family_name = rec.get("family_name", "").strip()
        if not family_name:
            summary.rows.append(RowResult(row_num, "family", "error", "Missing 'family_name'"))
            summary.families_errors += 1
            continue

        try:
            family_name = sanitize_plain_text(family_name)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "family", "error", f"family_name: {exc}"))
            summary.families_errors += 1
            continue

        err = _length_error(family_name, "family_name", FAMILY_NAME_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "family", "error", err))
            summary.families_errors += 1
            continue

        # family_wish (required)
        family_wish = rec.get("family_wish", "").strip()
        if not family_wish:
            summary.rows.append(RowResult(row_num, "family", "error", "Missing 'family_wish'"))
            summary.families_errors += 1
            continue

        try:
            family_wish = sanitize_plain_text(family_wish)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "family", "error", f"family_wish: {exc}"))
            summary.families_errors += 1
            continue

        err = _length_error(family_wish, "family_wish", WISH_DESCRIPTION_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "family", "error", err))
            summary.families_errors += 1
            continue

        # contact_name (required)
        contact_name = rec.get("contact_name", "").strip()
        if not contact_name:
            summary.rows.append(RowResult(row_num, "family", "error", "Missing 'contact_name'"))
            summary.families_errors += 1
            continue

        try:
            contact_name = sanitize_plain_text(contact_name)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "family", "error", f"contact_name: {exc}"))
            summary.families_errors += 1
            continue

        err = _length_error(contact_name, "contact_name", CONTACT_NAME_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "family", "error", err))
            summary.families_errors += 1
            continue

        # Optional fields
        bio_raw = rec.get("bio", "").strip()
        bio: str | None = None
        if bio_raw:
            try:
                bio = sanitize_plain_text(bio_raw)
            except ValueError:
                pass  # silently drop invalid optional bio
            else:
                err = _length_error(bio, "bio", FAMILY_BIO_MAX_LENGTH)
                if err:
                    summary.rows.append(RowResult(row_num, "family", "error", err))
                    summary.families_errors += 1
                    continue

        # address (required)
        address = rec.get("address", "").strip()
        if not address:
            summary.rows.append(RowResult(row_num, "family", "error", "Missing 'address'"))
            summary.families_errors += 1
            continue

        try:
            address = sanitize_plain_text(address)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "family", "error", f"address: {exc}"))
            summary.families_errors += 1
            continue

        err = _length_error(address, "address", ADDRESS_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "family", "error", err))
            summary.families_errors += 1
            continue

        # phone_number (required)
        phone_number = rec.get("phone_number", "").strip()
        if not phone_number:
            summary.rows.append(RowResult(row_num, "family", "error", "Missing 'phone_number'"))
            summary.families_errors += 1
            continue

        err = _length_error(phone_number, "phone_number", PHONE_NUMBER_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "family", "error", err))
            summary.families_errors += 1
            continue

        # fully_approved (optional — yes/true/1 → admin lock, no/false/0/empty → family lock)
        fully_approved_raw = rec.get("fully_approved", "").strip()
        fully_approved = False
        if fully_approved_raw:
            value = fully_approved_raw.lower()
            if value in _FULLY_APPROVED_TRUE:
                fully_approved = True
            elif value not in _FULLY_APPROVED_FALSE:
                summary.rows.append(
                    RowResult(
                        row_num,
                        "family",
                        "error",
                        f"Invalid fully_approved: {fully_approved_raw} (use yes/no, true/false, or 1/0)",
                    )
                )
                summary.families_errors += 1
                continue

        # Skip if already exists
        existing = _find_family(db, family_name)
        if existing:
            summary.rows.append(
                RowResult(
                    row_num,
                    "family",
                    "skipped",
                    f"Family '{family_name}' already exists (id={existing.id})",
                )
            )
            summary.families_skipped += 1
            continue

        family = Family(
            referrer_id=referrer_id,
            family_name=family_name,
            contact_name=contact_name,
            bio=bio,
            address=address,
            phone_number=phone_number,
            verification_status=FamilyVerificationStatus.verified,
            wish_lock_level=WishLockLevel.admin if fully_approved else WishLockLevel.family,
        )
        db.add(family)
        # Family wish is a wish row, created in the same transaction
        attach_family_wish(db, family, family_wish)
        db.flush()
        db.refresh(family)
        summary.rows.append(
            RowResult(
                row_num,
                "family",
                "created" if not dry_run else "would_create",
                f"Family '{family_name}' {'created' if not dry_run else 'would be created'} (id={family.id})"
                + (" — fully approved" if fully_approved else ""),
                family.id,
            )
        )
        summary.families_created += 1


def _process_people(
    db: Session,
    records: list[tuple[int, dict[str, str]]],
    summary: ImportSummary,
    dry_run: bool = False,
) -> None:
    """Create people from CSV records."""
    for row_num, rec in records:
        # Resolve family (required)
        family_ref = rec.get("family_name", "").strip()
        if not family_ref:
            summary.rows.append(RowResult(row_num, "person", "error", "Missing 'family_name'"))
            summary.people_errors += 1
            continue

        family_id = _resolve_family_id(family_ref, db)
        if family_id is None:
            summary.rows.append(
                RowResult(
                    row_num,
                    "person",
                    "error",
                    f"Family '{family_ref}' not found",
                )
            )
            summary.people_errors += 1
            continue

        # given_name (required)
        given_name = rec.get("given_name", "").strip()
        if not given_name:
            summary.rows.append(RowResult(row_num, "person", "error", "Missing 'given_name'"))
            summary.people_errors += 1
            continue

        try:
            given_name = sanitize_plain_text(given_name)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "person", "error", f"given_name: {exc}"))
            summary.people_errors += 1
            continue

        err = _length_error(given_name, "given_name", GIVEN_NAME_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "person", "error", err))
            summary.people_errors += 1
            continue

        # age (required, integer)
        age_raw = rec.get("age", "").strip()
        if not age_raw:
            summary.rows.append(RowResult(row_num, "person", "error", "Missing 'age'"))
            summary.people_errors += 1
            continue

        try:
            age = int(age_raw)
        except ValueError:
            summary.rows.append(RowResult(row_num, "person", "error", f"Invalid age: {age_raw}"))
            summary.people_errors += 1
            continue

        # wish (required for all ages)
        wish_desc = rec.get("wish", "").strip()
        if not wish_desc:
            summary.rows.append(RowResult(row_num, "person", "error", "Missing 'wish'"))
            summary.people_errors += 1
            continue

        try:
            wish_desc = sanitize_plain_text(wish_desc)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "person", "error", f"wish: {exc}"))
            summary.people_errors += 1
            continue

        err = _length_error(wish_desc, "wish", WISH_DESCRIPTION_MAX_LENGTH)
        if err:
            summary.rows.append(RowResult(row_num, "person", "error", err))
            summary.people_errors += 1
            continue

        # size (optional, empty/0 → NULL — "0" is the N/A marker)
        size_raw = rec.get("size", "").strip()
        size: str | None = None
        if size_raw and size_raw != "0":
            try:
                size = sanitize_plain_text(size_raw)
            except ValueError:
                size = None
            if size is not None:
                err = _length_error(size, "size", WISH_SIZE_MAX_LENGTH)
                if err:
                    summary.rows.append(RowResult(row_num, "person", "error", err))
                    summary.people_errors += 1
                    continue

        # color (optional, empty/0 → NULL — "0" is the N/A marker)
        color_raw = rec.get("color", "").strip()
        color: str | None = None
        if color_raw and color_raw != "0":
            try:
                color = sanitize_plain_text(color_raw)
            except ValueError:
                color = None
            if color is not None:
                err = _length_error(color, "color", WISH_COLOR_MAX_LENGTH)
                if err:
                    summary.rows.append(RowResult(row_num, "person", "error", err))
                    summary.people_errors += 1
                    continue

        # fun_wish (required for children, error if present for adults)
        fun_wish_raw = rec.get("fun_wish", "").strip()
        fun_wish: str | None = None
        if fun_wish_raw:
            try:
                fun_wish = sanitize_plain_text(fun_wish_raw)
            except ValueError as exc:
                summary.rows.append(RowResult(row_num, "person", "error", f"fun_wish: {exc}"))
                summary.people_errors += 1
                continue
            err = _length_error(fun_wish, "fun_wish", WISH_DESCRIPTION_MAX_LENGTH)
            if err:
                summary.rows.append(RowResult(row_num, "person", "error", err))
                summary.people_errors += 1
                continue

        # Validate age-based wish rules
        if age >= 18:
            # Adults: no fun_wish allowed
            if fun_wish:
                summary.rows.append(RowResult(row_num, "person", "error", "Adult (age >= 18) should not have fun_wish"))
                summary.people_errors += 1
                continue
        else:
            # Children: fun_wish is required
            if not fun_wish:
                summary.rows.append(RowResult(row_num, "person", "error", "Child (age < 18) must have fun_wish"))
                summary.people_errors += 1
                continue

        # role (required, matched case-insensitively against PersonRole)
        role_raw = rec.get("role", "").strip()
        role = _PERSON_ROLE_BY_VALUE.get(role_raw.lower()) if role_raw else None
        if not role_raw:
            summary.rows.append(RowResult(row_num, "person", "error", "Missing 'role'"))
            summary.people_errors += 1
            continue
        if role is None:
            summary.rows.append(RowResult(row_num, "person", "error", f"Invalid role: {role_raw}"))
            summary.people_errors += 1
            continue

        # Optional fields
        note = rec.get("note", "").strip() or None
        if note:
            try:
                note = sanitize_plain_text(note)
            except ValueError:
                note = None
            if note is not None:
                err = _length_error(note, "note", PERSON_NOTE_MAX_LENGTH)
                if err:
                    summary.rows.append(RowResult(row_num, "person", "error", err))
                    summary.people_errors += 1
                    continue

        # Skip if already exists (same family + given_name + age)
        existing = _find_person(db, family_id, given_name, age)
        if existing:
            summary.rows.append(
                RowResult(
                    row_num,
                    "person",
                    "skipped",
                    f"Person '{given_name}' already exists (id={existing.id})",
                )
            )
            summary.people_skipped += 1
            continue

        person = Person(
            family_id=family_id,
            given_name=given_name,
            role=role,
            age=age,
            note=note,
        )
        db.add(person)
        db.flush()

        # Creation rule: wishes born on a cash-only family are born shoppable
        # (the family was resolved above, so it is in the session).
        family = db.get(Family, family_id)
        shoppable = family.cash_only if family is not None else False

        # Create wish(es) based on age
        if age >= 18:
            # Adult: one 'adult' wish
            wish = Wish(
                person_id=person.id,
                type=WishType.adult,
                description=wish_desc,
                size=size,
                color=color,
                shoppable=shoppable,
            )
            db.add(wish)
        else:
            # Child: practical + fun wishes
            practical_wish = Wish(
                person_id=person.id,
                type=WishType.practical,
                description=wish_desc,
                size=size,
                color=color,
                shoppable=shoppable,
            )
            fun_wish_obj = Wish(
                person_id=person.id,
                type=WishType.fun,
                description=fun_wish,
                size=None,
                color=None,
                shoppable=shoppable,
            )
            db.add_all([practical_wish, fun_wish_obj])

        db.refresh(person)
        summary.rows.append(
            RowResult(
                row_num,
                "person",
                "created" if not dry_run else "would_create",
                f"Person '{given_name}' {'created' if not dry_run else 'would be created'} (id={person.id})",
                person.id,
            )
        )
        summary.people_created += 1


# ---------------------------------------------------------------------------
# User processor
# ---------------------------------------------------------------------------


def _process_users(
    db: Session,
    records: list[tuple[int, dict[str, str]]],
    summary: ImportSummary,
    dry_run: bool = False,
) -> None:
    """Create users from CSV records."""
    ROLE_MAP = {
        "admin": UserRole.admin,
        "referrer": UserRole.referrer,
        "family": UserRole.family,
        "purchaser": UserRole.purchaser,
        "delivery": UserRole.delivery,
        "donor": UserRole.donor,
    }

    for row_num, rec in records:
        email = rec.get("email", "").strip().lower()
        password = rec.get("password", "").strip()
        role_str = rec.get("role", "").strip().lower()
        referrer_ref = rec.get("referrer_name_or_id", "").strip()
        family_ref = rec.get("family_name_or_id", "").strip()

        if not email:
            summary.rows.append(RowResult(row_num, "user", "error", "Missing 'email'"))
            summary.users_errors += 1
            continue

        # Validate email format using shared helper
        try:
            email = validate_email(email)
        except ValueError:
            summary.rows.append(RowResult(row_num, "user", "error", "Invalid email format"))
            summary.users_errors += 1
            continue

        if not password:
            summary.rows.append(RowResult(row_num, "user", "error", "Missing 'password'"))
            summary.users_errors += 1
            continue
        if not role_str:
            summary.rows.append(RowResult(row_num, "user", "error", "Missing 'role'"))
            summary.users_errors += 1
            continue

        role = ROLE_MAP.get(role_str)
        if role is None:
            summary.rows.append(
                RowResult(
                    row_num,
                    "user",
                    "error",
                    f"Invalid role: {role_str} (must be admin, referrer, family, purchaser, delivery, or donor)",
                )
            )
            summary.users_errors += 1
            continue

        # Skip if email already exists
        existing = _find_user_by_email(db, email)
        if existing:
            summary.rows.append(
                RowResult(
                    row_num,
                    "user",
                    "skipped",
                    f"User '{email}' already exists (id={existing.id})",
                )
            )
            summary.users_skipped += 1
            continue

        # Resolve foreign keys (always — needed even to detect bad admin refs)
        referrer_id = _resolve_ref_id(referrer_ref, db) if referrer_ref else None
        family_id = _resolve_family_id(family_ref, db) if family_ref else None

        # Validate role constraints using shared helper
        role_errors = validate_user_role_consistency(role, referrer_id, family_id)
        if role_errors:
            # Translate generic messages to CSV-friendly wording
            friendly = {
                "Admin users must not have referrer_id": "Admin users cannot have referrer_id or family_id",
                "Admin users must not have family_id": "Admin users cannot have referrer_id or family_id",
                "Referrer users must have a referrer_id": "Referrer users must have a referrer_name_or_id",
                "Referrer users must not have a family_id": "Referrer users cannot have a family_name_or_id",
                "Family users must have a family_id": "Family users must have a family_name_or_id",
                "Family users must not have a referrer_id": "Family users cannot have referrer_name_or_id",
                "Purchaser users must not have referrer_id": "Purchaser users cannot have referrer_id or family_id",
                "Purchaser users must not have family_id": "Purchaser users cannot have referrer_id or family_id",
                "Delivery users must not have referrer_id": "Delivery users cannot have referrer_id or family_id",
                "Delivery users must not have family_id": "Delivery users cannot have referrer_id or family_id",
            }
            for err in role_errors:
                summary.rows.append(RowResult(row_num, "user", "error", friendly.get(err, err)))
                summary.users_errors += 1
            continue

        # Resolve display_name: CSV value takes precedence, then role-based default,
        # then email local-part as final fallback.
        display_name: str | None = None
        display_name_raw = rec.get("display_name", "").strip()
        if display_name_raw:
            try:
                display_name = sanitize_plain_text(display_name_raw)
            except ValueError as exc:
                summary.rows.append(RowResult(row_num, "user", "error", f"display_name: {exc}"))
                summary.users_errors += 1
                continue
            err = _length_error(display_name, "display_name", DISPLAY_NAME_MAX_LENGTH)
            if err:
                summary.rows.append(RowResult(row_num, "user", "error", err))
                summary.users_errors += 1
                continue
        if display_name is None:
            if role == UserRole.referrer and referrer_id:
                ref = db.get(Referrer, referrer_id)
                if ref:
                    display_name = ref.name
        if display_name is None:
            display_name = default_display_name_from_email(email)  # e.g. "Mike.torres"

        try:
            hashed_password = get_password_hash(password)
        except ValueError as exc:
            summary.rows.append(RowResult(row_num, "user", "error", f"password: {exc}"))
            summary.users_errors += 1
            continue

        user = User(
            email=email,
            hashed_password=hashed_password,
            role=role,
            display_name=display_name,
            referrer_id=referrer_id,
            family_id=family_id,
        )
        db.add(user)
        db.flush()
        db.refresh(user)
        summary.rows.append(
            RowResult(
                row_num,
                "user",
                "created",
                f"User '{email}' created (id={user.id})",
                user.id,
            )
        )
        summary.users_created += 1


# ---------------------------------------------------------------------------
# Public entry-point
# ---------------------------------------------------------------------------


def import_csv(
    db: Session,
    csv_text: str,
    admin_id: int | None = None,
    dry_run: bool = False,
) -> ImportSummary:
    """Parse and import a CSV string into the database.

    Returns an ``ImportSummary`` with counts and per-row results.

    If ``dry_run`` is True, no database writes are committed — entities are
    still flushed (to get surrogate keys) but the transaction is rolled back
    at the end.
    """
    sections = _parse_sections(csv_text)
    summary = ImportSummary()
    summary.unknown_sections = sorted(name for name in sections if name not in _KNOWN_SECTIONS)

    # Process in dependency order. Row numbers are the physical line numbers
    # captured during parsing, so section headers, blank lines, and unknown
    # sections in the file are accounted for automatically.
    for section_name in _KNOWN_SECTIONS:
        section_rows = sections.get(section_name)
        if not section_rows:
            continue

        _headers, records = _rows_to_dicts(section_rows)
        if not records:
            continue

        if section_name == "referrers":
            _process_referrers(db, records, summary, admin_id=admin_id, dry_run=dry_run)
        elif section_name == "families":
            _process_families(db, records, summary, dry_run=dry_run)
        elif section_name == "people":
            _process_people(db, records, summary, dry_run=dry_run)
        elif section_name == "users":
            _process_users(db, records, summary, dry_run=dry_run)

    if dry_run:
        db.rollback()
    else:
        db.commit()

    return summary
