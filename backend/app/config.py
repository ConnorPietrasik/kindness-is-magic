"""Business logic constants (env-overridable where defaulted from the environment)."""

import os
from datetime import datetime, timedelta, timezone

# Trailing slash stripped: CORS compares origins exactly and usages append "/path".
APP_BASE_URL = os.environ.get("APP_BASE_URL", "http://localhost").rstrip("/")

MAX_FAMILY_PERSONS = 10

# Cap on a family's thank-you photo uploads; the admin picture library is the
# damage-control surface if one has to come down.
MAX_FAMILY_THANK_YOU_PHOTOS = 6

GIFT_CLAIM_CAP = 5

# Ceiling on the page_size query param; must match PAGE_SIZE_OPTIONS in
# frontend/src/hooks/usePagination.ts.
MAX_PAGE_SIZE = 1000

# Post-rotation grace: the cookie jar is shared across tabs, so two tabs can
# present the same refresh token at once. Later reuses are 401 replays.
REFRESH_ROTATION_GRACE_SECONDS = 60

# Cash sponsorship pricing, USD (non-USD payments are never auto-applied).
CASH_CLAIM_AMOUNT_USD = int(os.environ.get("CASH_CLAIM_AMOUNT_USD", "500"))
CASH_CLAIM_GROCERIES_AMOUNT_USD = int(os.environ.get("CASH_CLAIM_GROCERIES_AMOUNT_USD", "100"))
# Pending cash claims are soft-deleted after this many hours; expiry is derived, not stored.
CASH_CLAIM_PAYMENT_HOURS = 48
# Tripwire: a pending cart over this many families emails OPS_NOTIFICATION_EMAIL.
# Cash claims are intentionally uncapped.
LARGE_CASH_CLAIM_NOTIFY_THRESHOLD = 5
# Off by default: Zeffy already emails the donor its own receipt.
SEND_PAYMENT_CONFIRMED_EMAIL = os.environ.get("SEND_PAYMENT_CONFIRMED_EMAIL", "false").lower() in ("1", "true")

# Recipient for program-notice emails (large orders, cancellations); empty silences them.
OPS_NOTIFICATION_EMAIL = os.environ.get("OPS_NOTIFICATION_EMAIL", "jenn@kindnessismagic.love")

# Zeffy cash-sponsorship payments. Dev/e2e points ZEFFY_API_BASE at the bundled
# zeffy-mock compose service; with no API key the payment endpoints 503.
ZEFFY_API_BASE = os.environ.get("ZEFFY_API_BASE", "https://api.zeffy.com")
ZEFFY_API_KEY = os.environ.get("ZEFFY_API_KEY", "")
# Zeffy forms can't pre-fill an amount, so donors enter the cart total manually.
ZEFFY_FORM_URL = os.environ.get("ZEFFY_FORM_URL", "")
# Validated once per process via GET /campaigns/{id}.
ZEFFY_CAMPAIGN_ID = os.environ.get("ZEFFY_CAMPAIGN_ID", "")
# Separate general-donation campaign, if any: mirrored for the thank-you list,
# never reconciled to carts. Empty = single-campaign setup.
ZEFFY_GENERAL_CAMPAIGN_ID = os.environ.get("ZEFFY_GENERAL_CAMPAIGN_ID", "")
# Verifies the Zeffy-Signature header on POST /api/zeffy/webhook.
ZEFFY_WEBHOOK_SECRET = os.environ.get("ZEFFY_WEBHOOK_SECRET", "")

# The app's "day" is a Pacific day at fixed UTC-8 (no DST); all day bucketing must use this.
PACIFIC_UTC_OFFSET_HOURS = -8

# Donations before this Pacific day are excluded from the admin thank-you list.
THANK_YOU_DONATION_CUTOFF = datetime(2026, 11, 1, tzinfo=timezone(timedelta(hours=PACIFIC_UTC_OFFSET_HOURS)))

# Enforced deadlines take effect 01:00 Pacific the day after the announced due date.
DEADLINE_ENFORCEMENT_HOUR_PACIFIC = 1

# Campaigns are paced (one recipient per cycle) so bulk sends don't burst the
# SMTP account into a throttling block; short intervals make dev/e2e fast.
EMAIL_CAMPAIGN_INTERVAL_SECONDS = int(os.environ.get("EMAIL_CAMPAIGN_INTERVAL_SECONDS", "30"))
# Also the pacing chunk size and the minimum gap between campaigns; see email_campaigns.py.
EMAIL_CAMPAIGN_IDLE_POLL_SECONDS = int(os.environ.get("EMAIL_CAMPAIGN_IDLE_POLL_SECONDS", "10"))
# Fat-finger guard on campaign size.
EMAIL_CAMPAIGN_MAX_RECIPIENTS = int(os.environ.get("EMAIL_CAMPAIGN_MAX_RECIPIENTS", "1000"))

# Fetch-cost guard on uploads (the browser downscales before upload; see
# frontend/src/lib/imageUpload.ts).
EMAIL_IMAGE_MAX_BYTES = int(os.environ.get("EMAIL_IMAGE_MAX_BYTES", str(5 * 1024 * 1024)))
