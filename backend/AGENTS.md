# Backend - Agent Instructions

## Stack

- **FastAPI** + **SQLAlchemy 2.1** (declarative models) + **Alembic** for migrations
- **PyJWT** for auth (access tokens + refresh tokens), **bcrypt** for password hashing
- **psycopg** (v3) for Postgres
- **slowapi** for rate limiting
- **httpx** for the Zeffy API client

## Runtime

- **Python 3.14** (Docker image `python:3.14-slim`).
- Do not upgrade dependencies unless requested.

## Logging

Structured JSON via `JsonFormatter` (`main.py`) to stdout, and — when `LOG_DIR` is set (both compose files set it to `/logs`, bind-mounted to `./logs/backend` in prod, `./logs/dev` in dev) — also to a persistent `app.jsonl` via `concurrent-log-handler` (multiprocess-safe, gzip rotations; the leader worker prunes rotated files older than `LOG_RETENTION_DAYS`, default 60, at startup). Any attribute passed via `extra=` becomes a top-level JSON key; mutation endpoints use it for audit events — e.g. every change to `wish.assigned_to_id` logs `event="wish_assigned"` with `wish_id`/`from_assignee`/`to_assignee` (one line per wish; no-op sends of the current value log nothing; bulk clears log `event="wishes_unassigned"` with the `wish_ids`), so a wish's assignment history is reconstructable from the persisted logs. A family's delivery assignment follows the same shape — `event="family_delivery_assigned"` with `family_id`/`from_delivery_user`/`to_delivery_user`, one line per family whose assignee actually changed; a cascade that clears assignments tags its lines with its own `reason`. A family's delivery method follows the same shape — `event="family_delivery_method_changed"` with `family_id`/`from_delivery_method`/`to_delivery_method` (enum values, or `null` when unset), one line per family whose method actually changed, from both the single-family PATCH and the batch set; no-op sends log nothing. A family's delivery schedule follows the same shape — `event="family_delivery_schedule_changed"` with `family_id`/`from_delivery_date`/`to_delivery_date` (ISO date strings, or `null` when unset) and `from_delivery_time`/`to_delivery_time` (enum values, or `null` when unset), one line per family whose schedule actually changed, from both the single-family PATCH and the batch set; no-op sends log nothing. A family's hand-off follows the same shape — `event="family_handed_off_changed"` with `family_id`/`from_handed_off_at`/`to_handed_off_at` (ISO datetime strings, or `null` when unset), one line per family whose hand-off actually changed, from the admin PATCH, the delivery endpoint, and the batch set; no-op sends log nothing. An admin reassigning a sponsorship's donor logs `event="claim_donor_changed"` with `claim_id`/`from_donor`/`to_donor` (user IDs), once per actual change; same-donor re-sends log nothing. A request middleware logs every HTTP request with `request_id`, `user_id`, `user_role`, `method`, `path`, `status_code`, `duration_ms` and adds `X-Request-ID` to responses. A `_RequestContextFilter` auto-injects `request_id`/`user_id` into all log records during request handling. Set `LOG_LEVEL` env var to control verbosity (default `INFO`).

**No emails in logs (PII minimization).** The actor is always the `user_id` (auto-injected for authenticated requests; unauthenticated flows such as login/self-register include `user_id=` in the message). Look up the email from the DB if it ever matters. The single exception is the unsubscribe endpoint, where the address may belong to no user.

## Key Patterns

- **Soft deletes:** All normal queries must exclude soft-deleted records (`Model.deleted_at.is_(None)`) unless the endpoint explicitly needs deleted data. Deletion sets `deleted_at` to the current timestamp (`datetime.now(timezone.utc)`) rather than removing the row. For plain Python checks (e.g. in conditionals on already-loaded objects), use `is None` / `is not None`.
- **Family verification:** Invite-registered families start as `pending`; direct creation is `verified`. Referrer queries filter by `verified` status. Admin sees all.
- **Referrer approval:** Unlocked invite codes start as `pending`; email-locked codes and admin-created referrers are auto-`approved`. Rejected referrers cannot log in. Pending referrers are blocked from `send-family-invite`.
- **Invite codes:** Referrer tokens use `KRI-` prefix, family tokens use `KFI-` prefix (10 chars each). Use `generate_invite_code(prefix=...)` from `auth.py`.
- **Role-based access:** Six roles — `admin`, `referrer`, `family`, `purchaser`, `delivery`, `donor`. Auth dependencies (`auth.py`) validate JWTs (from HttpOnly cookies) and attach the current user to the request. `permissions.py` provides role-check, ownership-check, and capability-check dependencies (e.g. `require_claim_capable`).
- **Response builders:** `response_builders.py` constructs API response dicts. Route handlers delegate to these rather than building responses inline. List endpoints build items with the list-item builders there and return via `column_filtered_page()` (`column_filter.py`).
- **Partial-update sentinel convention:** `partial_update()` (`response_builders.py`) uses `exclude_unset=True`; `None` means no-op. To clear nullable columns: send `0` for FKs, `""` for any other nullable field. For typed fields where `""` wouldn't parse (e.g. `datetime`), add a `mode="before"` validator coercing `""` → `_CLEAR`. See `AdminReferrerUpdate.pickup_window`.
- **Referrer notes bypass wish lock:** `referrer_notes` is always editable regardless of lock level; standard fields are still blocked when locked. Standard family/person edits go through `check_wish_edit_lock(user, family)` (`permissions.py`) — admin is never blocked, referrer is blocked at `admin` lock, family is blocked at `referrer`/`admin` lock.
- **Display IDs:** List endpoints return `id` (DB key for mutations) and `display_id` (presentational hierarchical position, e.g. `3-2-1`). Always use `compute_display_ids()` from `display_ids.py` — see its docstring for format and enumeration rules (multi-scope endpoints such as packing slips batch via `compute_position_maps()`). **Admin routes never scope:** every admin surface shows the full `{ref}-{family}-{person}` form, including lists filtered by `referrer_id` / `family_id`. The scoped short form (`scope=<id>`, or a builder's default) is for referrer and family self-service only — those viewers are easily confused by extra numbers, so their views stay short. The shared `/api/people/{id}` handler branches on the caller's role. Print artifacts are the exception in the other direction: a packing slip's gift IDs are deliberately bare positions (`1A`, family wish `F`) because the slip belongs to one family. `build_person_detail()` therefore takes `flat_display_id` with no default — every caller names the shape, so a new admin route can't fall back to the scoped form by accident.
- **Cash-claim payment lifecycle:** Cash claims carry a payment window (`CASH_CLAIM_PAYMENT_HOURS`) and a `ClaimPaymentStatus`. Every payment — however recorded — flows through the single idempotent apply path in `payments.py` (Zeffy webhook is the primary auto-apply; manual confirm and admin manual match reuse it), so a payment yields at most one confirmation email. An hourly `claim_expiry_loop` soft-deletes lapsed pending cash claims (no lazy sweep). Donor confirmation email is off by default (`SEND_PAYMENT_CONFIRMED_EMAIL`) since Zeffy emails its own receipt.
- **Fulfilling a gift claim receives the family's wishes:** `POST /api/donor/claims/{id}/fulfill` is the only fulfillment path, and for a `gifts` claim it stamps `received_at` (today, Pacific) on the family's active wishes that have no received date yet, in the same transaction — recorded dates are never overwritten and nothing but `received_at` changes. Cash claims touch no wishes. Any new fulfillment path has to reproduce all of that.
- **Images in composed emails:** a message may carry `{{image:<token>}}` on its own line; `email_images.assert_message_images_exist(db, message)` checks the tokens at the write boundary (freeform send, reply, campaign create/update — 422 on an unknown one) *and* returns the resolved refs, so a caller renders without a second query; `image_refs_for_message` is the same resolution without the check, for the campaign worker, which must not raise on content. The shared renderer swaps each marker for an `<img>` at the public URL. Deleting a library picture is a **hard delete**: its URL switches to a friendly cached placeholder (live pictures serve `no-cache`, so a deletion takes effect on the next refetch; copies a mail client already cached can't be retracted), and a message still carrying the marker renders without it. The message itself stays plain text everywhere it is stored. Family thank-you photos are rows in the same table with `family_id` set (`strip_image_metadata` removes EXIF GPS and friends at upload); they surface on the family thank-you list (`admin_family_thanks`) and ride into that family's forward as markers, and the admin library page is where an admin renames or removes one. Thank-you sharing unlocks once the family has been handed off (`Family.handed_off_at` set — the gifts are in their hands; the stamp is admin- or delivery-set, involves no sponsorship or claim, and survives claim cancellation); every `/api/family/thank-you-*` endpoint enforces that gate, and `handed_off_at` (on every family self-service detail response — `GET`/`PATCH /me` and the review request/cancel endpoints) drives the dashboard card. The thank-you note is one value per family on `Family.thank_you_note` (editable via `PATCH /api/family/thank-you-note`, multiline-sanitized), not per photo, and it appears exactly once on the family's forward. Uploads require `donor_consent` (private forwarding to the sponsor; recorded on the row, enforced at upload) and separately record optional `public_consent` (website/social/fundraising), which families can toggle per photo afterwards via `PATCH /api/family/thank-you-photos/{id}`.

- **Family thank-you forwarding is one email per family, keyed by family:** `admin_family_thanks` lists families that have shared a note or photos and forwards each to its own sponsor — a donor who sponsored several families gets one email per family, never one email with several sections, because `uq_family_claims_family_active` allows one active claim per family. The forward's subject names the family by display ID; its name never reaches the donor. **Pending is derived, never stored:** a family owes a forward when `thank_you_forwarded_at` is null *or* any photo's `created_at` / `thank_you_note_updated_at` is newer than it, so material landing after a forward re-surfaces on its own with no reset logic. **Resolve the sponsor with a dict lookup, never an inner join** — the family's upload gate is claim-independent (it keys off the hand-off stamp), so a family can hold material with no active claim; those rows are the point of the page and an inner join would silently drop them. There is no actor column: "who forwarded it" is a log lookup.

## Project Structure

All app code lives under `app/` (flat, no subdirectories):

| File | Purpose |
|------|---------|
| `main.py` | FastAPI app creation, middleware, route mounting |
| `models.py` | SQLAlchemy declarative models |
| `schemas.py` | Pydantic request/response models |
| `database.py` | Engine and session setup |
| `auth.py` | JWT creation/validation, password hashing, current-user dependencies |
| `auth_routes.py` | Login, register, password reset, token refresh, referrer/family self-registration via invites |
| `permissions.py` | Role-check, ownership-check, and capability-check dependencies |
| `response_builders.py` | Response dict construction |
| `column_filter.py` | Column filtering for admin list endpoints (`columns` param parsing, `needs()` checks, page envelope) |
| `display_ids.py` | Display ID computation (hierarchical positions, wish display IDs) |
| `search_sort.py` | Sort/search infrastructure (sort-clause parsing, LIKE escaping, sort/search field registries) |
| `user_validation.py` | Shared user registration validation logic |
| `mail.py` | Email sending (SMTP via fastapi-mail), templates, unsubscribe helpers |
| `email_examples.py` | Example data + rendered HTML for every email template (the admin Templates gallery; `generate_email_examples.py` writes the same registry to files) |
| `received_emails.py` | Received-email ingestion (IMAP poll worker mirroring the org mailbox into `received_emails`) |
| `admin_referrers.py` | Admin CRUD for referrers + approve/reject |
| `admin_invites.py` | Admin CRUD for referrer invite tokens (list/get/revoke/extend) |
| `admin_families.py` | Admin CRUD for families |
| `admin_people.py` | Admin CRUD for people |
| `admin_users.py` | Admin CRUD for users + CSV import |
| `admin_wishes.py` | Admin CRUD for wishes (list/detail/update/mark-purchased/batch-assign) |
| `admin_emails.py` | Admin email surface: sent-email log (list/filter), received inbox (list/detail/read-toggle/reply + banner summary), freeform send, unsubscribe blocklist, template gallery |
| `email_images.py` | Admin picture library (upload/list/relabel/delete) + the public serving route a mail client fetches, and the `{{image:<token>}}` marker contract `mail.render_custom_message_html` renders |
| `admin_campaigns.py` | Admin email campaigns (batch email: create/preview/list/detail/cancel) |
| `admin_deadlines.py` | Admin CRUD for event deadlines (no `columns`/pagination, hard delete) |
| `admin_zeffy.py` | Admin Zeffy payment reconciliation (list payments, manual match/unmatch) |
| `admin_thank_you.py` | Admin thank-you emails (donors owed a thank-you: fulfilled sponsors + general donors, mark/unmark thanked) |
| `admin_family_thanks.py` | Admin family thank-you forwarding (families that shared a note/photos, resolved sponsor, forwarded mark, banner summary) |
| `config.py` | Business logic constants (e.g. `MAX_FAMILY_PERSONS`, `GIFT_CLAIM_CAP`) |
| `deadlines.py` | Deadline enforcement (armed checks, batch actions, daily background task) |
| `payments.py` | Cash-claim payment lifecycle (shared idempotent apply path, hourly expiry sweep) |
| `email_campaigns.py` | Email campaign delivery (recipient snapshot, paced background worker) |
| `delivery_routes.py` | Delivery-capable self-service (assigned families — admin, purchaser, delivery) |
| `donor_routes.py` | Donor / claim-capable self-service (family claims — available to admin, referrer, purchaser, donor) |
| `purchaser_routes.py` | Purchaser self-service (assigned wishes, mark purchased) |
| `referrer_routes.py` | Referrer-managed families and people |
| `family_routes.py` | Family self-service endpoints |
| `families_routes.py` | Public family list/wish-list + authenticated `claim` endpoint |
| `deadlines_routes.py` | Public read-only deadline endpoints (banner data, no auth) |
| `zeffy.py` | Read-only Zeffy API client (payment reconciliation to donor carts) |
| `zeffy_routes.py` | Public Zeffy payment webhook (primary automatic apply path) |
| `people_routes.py` | Shared person endpoints |
| `csv_import.py` | Bulk CSV import (referrers/families/people/users) |
| `rate_limit.py` | Rate limiter configuration (`slowapi`) |

Migrations live in `alembic/versions/`. Tests live in `tests/` (root-level, sibling to `app/`).

## Database Rules

- Use the existing `get_db` dependency from `database.py`. Never create new engines or sessions inside route handlers.
- Commit mutations explicitly in the route handler (e.g. `db.commit()`).
- Do not call `commit()` in helper functions unless they own the transaction.

## Authorization Rules

- Never trust role or ownership information from request bodies. Always use the authenticated user from JWT dependencies.
- Admins access most resources via `admin_*_routes.py` modules and are explicitly excluded from ownership guards (`require_family`, `require_referrer`) — e.g. `require_family` rejects admins because they have their own routes. Capability guards (`require_claim_capable`, `require_delivery_capable`) include admins.
- Self-service roles are scoped to their assignments — referrers to families, families to themselves, purchasers and delivery-capable users to admin-assigned resources.

## API Conventions

- Keep route handlers thin. Reuse existing helpers and response builders.
- Match existing HTTP status codes and response formats. Do not introduce new ones without discussion.
- Do not suppress Ruff errors unless there is a documented reason.
- Admin list endpoints support a `columns` query param for field selection. Self-service endpoints don't.

## Config

See `.env` at the project root for runtime config: JWT secrets, token lifetimes, bootstrap admin credentials, `DEBUG`, invite expiry, SMTP mail settings, `APP_BASE_URL`, and Zeffy integration settings (`ZEFFY_*`). Cash-claim amounts are env-overridable in `config.py` (`CASH_CLAIM_AMOUNT_USD`, `CASH_CLAIM_GROCERIES_AMOUNT_USD`); the payment window (`CASH_CLAIM_PAYMENT_HOURS`) is a plain code constant. Received-email ingestion (`received_emails.py`) reads `MAIL_IMAP_HOST`/`MAIL_IMAP_PORT` (default `imap.gmail.com:993`), `MAIL_IMAP_SSL` (default on; `false` = plaintext, only for the bundled e2e mock), and `RECEIVED_EMAIL_POLL_SECONDS` (default 60). IMAP logins reuse the SMTP `MAIL_USERNAME`/`MAIL_PASSWORD`, and the mirrored mailbox is always `INBOX`.

## Running Tests

Run tests only via `backend/run_tests.sh` (parallel, checks the test DB is up). Extra pytest args pass through (`./run_tests.sh tests/test_purchaser_routes.py`). If the DB check fails, ask the user to start it.

Save output to a temp file, then inspect with `tail -5` (more for tracebacks):
```bash
cd /dockerx/backend && ./run_tests.sh > /tmp/test-output.txt 2>&1
```

**When running tests after changes:** iterate until tests pass. Avoid pasting full test output unless a failure needs user input. Report: final test status, pass/fail count, and a brief summary of any fixes made. If a failure requires a design decision, ask the user.

## Validation Workflow

After making code changes:
1. Run `../.venv/bin/ruff check .` and `../.venv/bin/ruff format --check .` first (instant).
2. If the change could affect behaviour, run the test suite (see "Running Tests").
3. For trivial changes (typos, formatting, renames), skip tests unless asked.

## Validation

- Tests in `tests/` use **pytest** + **httpx** + **pytest-xdist**. See "Running Tests" above.

- Validate code quality with `../.venv/bin/ruff check .` and `../.venv/bin/ruff format --check .` — ruff is pinned in `requirements-test.txt`; a newer ruff from PATH has different default rules and reports phantom errors. You can also use `../.venv/bin/python -c "import ..."` to verify imports and basic logic (system Python lacks the project deps).

## Definition of Done

- `../.venv/bin/ruff check .` and `../.venv/bin/ruff format --check .` clean
- `./run_tests.sh` green
- When `requirements*.txt` change: `../.venv/bin/pip-audit --strict --ignore-vuln CVE-2026-137940 -r requirements.txt -r requirements-test.txt` clean (CI enforces this on every PR; the ignore covers pillow until a fixed release ships — see the comment in `.github/workflows/ci.yml`)


