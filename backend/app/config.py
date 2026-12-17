"""Business logic constants.

Centralises limits and thresholds so they are defined in one place and
imported wherever needed.
"""

import os
from datetime import datetime, timedelta, timezone

# Base URL for the application (used in emails, CORS, redirect links).
# Trailing slash is stripped: CORSMiddleware compares origins by exact string
# match and browsers send Origin without a slash, and all usages append
# "/path" directly, so a leftover slash would break CORS and yield "//" links.
APP_BASE_URL = os.environ.get("APP_BASE_URL", "http://localhost").rstrip("/")

# Maximum number of active persons a family can have (non-admin creation)
MAX_FAMILY_PERSONS = 10

# Maximum active gift-claims per user
GIFT_CLAIM_CAP = 5

# Largest page a paginated list endpoint will serve — the ceiling on the
# ``page_size`` query param. Mirrors the biggest tier in the frontend's
# per-page selector (``PAGE_SIZE_OPTIONS`` in
# ``src/hooks/usePagination.ts``); change the two together. Endpoints that
# aren't driven by that selector (e.g. the public family browse grid) keep
# their own, lower ceiling.
MAX_PAGE_SIZE = 1000

# After a refresh token is rotated, how long (seconds) the pre-rotation token
# is still accepted. The browser cookie jar is shared across tabs, so two tabs
# can legitimately present the same refresh token at the same moment; the
# window lets the slower of the two complete its rotation instead of being
# logged out. Presentations outside the window are treated as replays (401).
REFRESH_ROTATION_GRACE_SECONDS = 60

# ---------------------------------------------------------------------------
# Cash sponsorship (Zeffy) pricing and payment window
#
# A cash sponsorship covers a family at a flat amount; the groceries add-on is
# an optional per-family boolean. All prices are USD — the org's Zeffy account
# is expected to charge USD (non-USD payments are never auto-applied).
# Prices are env-overridable (defaults below) — e.g. CASH_CLAIM_AMOUNT_USD=1
# for a live $1 test donation; the cart total (and thus the required payment
# amount) always derives from these.
# ---------------------------------------------------------------------------
CASH_CLAIM_AMOUNT_USD = int(os.environ.get("CASH_CLAIM_AMOUNT_USD", "500"))
CASH_CLAIM_GROCERIES_AMOUNT_USD = int(os.environ.get("CASH_CLAIM_GROCERIES_AMOUNT_USD", "100"))
# A pending cash claim expires (soft-deleted by the hourly sweep) this many
# hours after created_at. Expiry is derived, not stored.
CASH_CLAIM_PAYMENT_HOURS = 48
# Large-order notice: when a donor's pending cash cart exceeds this many
# families at checkout, a notice email goes to OPS_NOTIFICATION_EMAIL.
# Cash claims are intentionally uncapped (a big sponsorship is a good thing)
# — the notice is the tripwire so an unusually large cart is seen quickly:
# cancel it if it's abuse, thank the donor if it's generosity.
LARGE_CASH_CLAIM_NOTIFY_THRESHOLD = 5
# The app's own donor-facing "payment confirmed" email, OFF by default:
# Zeffy already emails the donor a receipt/confirmation for the same payment,
# and a second "we received your payment" email tends to confuse (which one
# is the real one? was it double-charged?). Set to true to send it on top
# of Zeffy's receipt.
SEND_PAYMENT_CONFIRMED_EMAIL = os.environ.get("SEND_PAYMENT_CONFIRMED_EMAIL", "false").lower() in ("1", "true")

# ---------------------------------------------------------------------------
# Staff notices
#
# Where the app's "something happened in the program" emails go — the ops
# contact, not whoever happens to hold the admin account (ADMIN_EMAIL
# bootstraps that account and still receives send-failure notices). Current
# senders, both in mail.py: the large-cash-order tripwire above, and
# sponsorship cancellations (send_claim_cancellation_notice). An empty value
# silences them; each sender skips quietly rather than failing.
# ---------------------------------------------------------------------------
OPS_NOTIFICATION_EMAIL = os.environ.get("OPS_NOTIFICATION_EMAIL", "jenn@kindnessismagic.love")

# ---------------------------------------------------------------------------
# Zeffy (https://zeffy.com) — cash sponsorship payments
#
# The shipped .env.example carries mock values pointing at the bundled
# `zeffy-mock` compose service (e2e/mock/zeffy_mock.py) so the full checkout
# flow works in local dev/e2e without touching the real API. For live use,
# replace them with real values from the Zeffy dashboard (Settings →
# Integrations) and remove ZEFFY_API_BASE — `run-compose.sh prod setup`
# refuses the committed mock values. With no key set, checkout/confirm/
# admin-page 503 (the "unconfigured" behavior) and the webhook 503s.
# ---------------------------------------------------------------------------
# Base URL of the Zeffy API. Defaults to the real API; the dev/e2e stack
# points it at the bundled `zeffy-mock` compose service so the full checkout
# flow is testable without ever touching the real (rate-limited) Zeffy API.
ZEFFY_API_BASE = os.environ.get("ZEFFY_API_BASE", "https://api.zeffy.com")
ZEFFY_API_KEY = os.environ.get("ZEFFY_API_KEY", "")
# Public URL of the org's dedicated sponsorship donation form (checkout
# redirect target). Donors enter the cart total manually — Zeffy forms
# don't accept an amount pre-fill parameter, so the exact amount is
# carried by the cart page and the "please pay" email instead. The URL
# only pre-fills the donor's email.
ZEFFY_FORM_URL = os.environ.get("ZEFFY_FORM_URL", "")
# UUID of the dedicated campaign the form belongs to — stable, no runtime
# lookup. Validated once per process via GET /campaigns/{id}.
ZEFFY_CAMPAIGN_ID = os.environ.get("ZEFFY_CAMPAIGN_ID", "")
# UUID of the org's separate general-donation campaign (the general
# donation link's form), when it exists. Its payments are mirrored for the
# admin thank-you list but never reconciled to carts. Empty = the classic
# single-campaign setup (every mirrored payment is a sponsorship candidate
# or a wrong-form general donation).
ZEFFY_GENERAL_CAMPAIGN_ID = os.environ.get("ZEFFY_GENERAL_CAMPAIGN_ID", "")
# whsec_... webhook secret (Settings → Integrations → Webhook) used to verify
# the Zeffy-Signature header on POST /api/zeffy/webhook.
ZEFFY_WEBHOOK_SECRET = os.environ.get("ZEFFY_WEBHOOK_SECRET", "")

# ---------------------------------------------------------------------------
# Pacific-day convention
#
# The app's notion of a "day" is a Pacific calendar day at *fixed* UTC-8
# (no DST handling) — up to an hour of drift during PDT is explicitly
# accepted. Every consumer that buckets moments into days must use it: the
# deadline cutoffs (deadlines.py) and the wish-list date-range filters
# (search_sort.py — the lists render timestamps in the viewer's local zone,
# so the filters bucket by the same day the rows display in).
# ---------------------------------------------------------------------------
PACIFIC_UTC_OFFSET_HOURS = -8

# ---------------------------------------------------------------------------
# Thank-you list cutoff
#
# The admin thank-you-emails section only considers donations made on or
# after this day (inclusive) — claims by ``fulfilled_at``, general-donation
# payments by the Zeffy mirror's ``created_at``. The start of that Pacific
# calendar day, per the day convention above. Applied per-donation in
# admin_thank_you.py: a donor's aggregates count only in-window donations,
# and a donor whose every donation predates the cutoff is not a candidate.
# ---------------------------------------------------------------------------
THANK_YOU_DONATION_CUTOFF = datetime(2026, 11, 1, tzinfo=timezone(timedelta(hours=PACIFIC_UTC_OFFSET_HOURS)))

# ---------------------------------------------------------------------------
# Event deadline enforcement timing
#
# An enforced deadline takes effect at 01:00 Pacific on the day AFTER the
# announced due date — an hour of deliberate slack past midnight for
# last-minute people (the announced deadline remains midnight). In code the
# cutoff is due_date + 1 day at 09:00 UTC, i.e. 01:00 at fixed UTC-8.
# ---------------------------------------------------------------------------
DEADLINE_ENFORCEMENT_HOUR_PACIFIC = 1

# ---------------------------------------------------------------------------
# Email campaigns (admin batch email)
#
# A campaign is delivered one recipient per worker cycle so a bulk send
# trickles out over time instead of bursting the SMTP account into a
# throttling block. The interval is deliberately env-overridable so local
# dev/e2e can run a campaign to completion in seconds.
# ---------------------------------------------------------------------------
EMAIL_CAMPAIGN_INTERVAL_SECONDS = int(os.environ.get("EMAIL_CAMPAIGN_INTERVAL_SECONDS", "30"))
# How often the worker checks for campaigns when nothing is due. Also the
# chunk size of the send interval (the worker paces an ongoing campaign in
# idle-poll chunks so a cancel ends the trickle early) and the minimum gap
# between two campaigns' sends (a settled campaign hands the floor to the
# next one after one poll, so a queue of campaigns can't burst the SMTP
# account) — see email_campaigns.py.
EMAIL_CAMPAIGN_IDLE_POLL_SECONDS = int(os.environ.get("EMAIL_CAMPAIGN_IDLE_POLL_SECONDS", "10"))
# Fat-finger guard: refuse to create a campaign whose resolved recipient set
# exceeds this many addresses (the SMTP account's daily quota is the hard
# ceiling the admin must still watch).
EMAIL_CAMPAIGN_MAX_RECIPIENTS = int(os.environ.get("EMAIL_CAMPAIGN_MAX_RECIPIENTS", "1000"))

# ---------------------------------------------------------------------------
# Email images (the admin picture library)
#
# Largest accepted upload. This is a fetch-cost guard, not a mail-size guard:
# images are hosted on our own domain and linked from the email, so the bytes
# never travel in the message — provider message limits (25 MB for personal
# Gmail) and Gmail's ~102 KB HTML-clipping threshold bind attachments, CID
# parts, and base64 data URIs, none of which we use. What a big file costs is
# the recipient (their client downloads it on open) and us (we serve it out of
# Postgres on every fetch); the browser downscales before upload (see
# frontend/src/lib/imageUpload.ts), so the cap only stops a huge original from
# landing in the table.
# ---------------------------------------------------------------------------
EMAIL_IMAGE_MAX_BYTES = int(os.environ.get("EMAIL_IMAGE_MAX_BYTES", str(5 * 1024 * 1024)))
