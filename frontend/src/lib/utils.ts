import type { EmailKind, EmailStatus, WishApprovalStatus } from "../types";

/**
 * Safe Web Storage access — wrappers that never throw.
 *
 * Some browsers deny storage access outright (e.g. the user has blocked
 * site data for this origin, `SecurityError`), and writes can exceed the
 * storage quota (`QuotaExceededError`). Everything we persist is a
 * best-effort preference or draft, so a failure should degrade gracefully
 * (the feature keeps working, the value just won't stick) rather than
 * crash the page.
 *
 * `storage` defaults to localStorage; pass sessionStorage for per-tab state.
 * The default is resolved inside the try block because merely touching
 * `localStorage` can throw when site data is blocked.
 */
export function safeGetItem(key: string, storage?: Storage): string | null {
  try {
    return (storage ?? localStorage).getItem(key);
  } catch (err) {
    // Storage unavailable (e.g. site data blocked) — behave as if empty
    console.warn(`Could not read "${key}" from storage:`, err);
    return null;
  }
}

export function safeSetItem(key: string, value: string, storage?: Storage): void {
  try {
    (storage ?? localStorage).setItem(key, value);
  } catch (err) {
    // Storage full/unavailable — the value simply won't persist
    console.warn(`Could not persist "${key}" to storage:`, err);
  }
}

export function safeRemoveItem(key: string, storage?: Storage): void {
  try {
    (storage ?? localStorage).removeItem(key);
  } catch (err) {
    console.warn(`Could not remove "${key}" from storage:`, err);
  }
}

/**
 * Sanitize a stored non-negative integer filter value (min/max counts/ages).
 *
 * Returns the value only when it is a plain digit string — the format the
 * type=number inputs produce (including "0") — and it is at least `min`
 * (default 0). Anything else (below the minimum, negative, decimal, or
 * garbage from a hand-edited localStorage) is dropped so a stale stored
 * value can never reach the API as a 422. Pass the endpoint's lower bound as
 * `min` (e.g. 1 for the public browse's member counts, which the API
 * requires to be ≥ 1; the admin min/max filters accept 0).
 */
export function sanitizeNonNegativeInt(value: unknown, min = 0): string | undefined {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined;
  return Number(value) >= min ? value : undefined;
}

/**
 * Parsed form of {@link sanitizeNonNegativeInt} for API params: a plain
 * non-negative digit string (>= `min`) becomes its number; anything else
 * (below the minimum, negative, decimal, non-string, or garbage) becomes
 * `undefined` — so a live-typed value can never reach the endpoint as a 422.
 */
export function parseNonNegativeInt(value: unknown, min = 0): number | undefined {
  const clean = sanitizeNonNegativeInt(value, min);
  return clean === undefined ? undefined : Number(clean);
}

/**
 * Normalize a stored user-defined key order against a registry.
 *
 * Keeps only keys present in the registry (in stored order), drops
 * duplicates, and appends any missing keys at the end in registry order.
 * Non-array input (malformed JSON, etc.) yields the default registry order.
 * Shared by the column-order and dashboard-tile-order hooks.
 */
export function normalizeKeyOrder(stored: unknown, defs: Array<{ key: string }>): string[] {
  const valid = new Set(defs.map((d) => d.key));
  const result: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(stored)) {
    for (const key of stored) {
      if (typeof key === "string" && valid.has(key) && !seen.has(key)) {
        result.push(key);
        seen.add(key);
      }
    }
  }
  for (const def of defs) {
    if (!seen.has(def.key)) result.push(def.key);
  }
  return result;
}

/**
 * NULLABLE_FIELDS — fields that the backend stores as `NULL` when empty.
 * Used by `normalizePayload` (create operations) to convert `""` → `null`.
 */
const NULLABLE_FIELDS = new Set(["bio", "note", "pickup_window", "referrer_notes", "delivery_method", "due_date"]);

/** Datetime fields that need canonical comparison in `normalizeUpdatePayload`. */
const DATETIME_FIELDS = new Set(["pickup_window", "scheduled_for"]);

/**
 * normalizePayload — convert empty strings to `null` on known nullable fields.
 *
 * Used for **create** operations where there is no original record to compare
 * against. Keeps DB values semantically clean (`null` = no value) and matches
 * the TypeScript `string | null` types on the payload interfaces.
 */
export function normalizePayload<T>(data: T): T {
  const copy = { ...(data as Record<string, unknown>) } as Record<string, unknown>;
  for (const key of NULLABLE_FIELDS) {
    if (key in copy && copy[key] === "") {
      copy[key] = null;
    }
  }
  return copy as T;
}

/**
 * normalizeUpdatePayload — build a patch payload from form data compared to
 * the original record.
 *
 * - Cleared field (original had data, form is `""`)  → send `""` (backend clears to NULL)
 * - Unchanged field                                  → omit from payload (backend skips)
 * - Changed field                                    → send new value
 *
 * Arrays are compared by content (stable JSON), not by reference — a fresh
 * array with the same elements is unchanged and omitted.
 *
 * Treats `null` and `""` as equivalent for comparison since forms always
 * render nullable fields as controlled inputs with `""` defaults.
 *
 * The `original` parameter accepts a separate type parameter so it works when
 * the response shape differs from the request shape (e.g. WishSummary[] vs
 * WishCreate[] on the `wishes` field).
 */
export function normalizeUpdatePayload<T, O>(formData: T, original: O | null): Partial<T> {
  const result: Record<string, unknown> = {};
  const formRecord = formData as Record<string, unknown>;
  const origRecord = (original ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(formRecord)) {
    const formValue = formRecord[key];
    const originalValue = origRecord[key];

    // Datetime fields: normalize to UTC for comparison so that
    // "2025-02-15T14:30:00+00:00" ≡ "2025-02-15T14:30:00Z" (same instant).
    if (DATETIME_FIELDS.has(key)) {
      const formDt = typeof formValue === "string" && formValue ? new Date(formValue).toISOString() : "";
      const origDt = typeof originalValue === "string" && originalValue ? new Date(originalValue).toISOString() : "";
      if (formDt === origDt) {
        continue; // unchanged — omit
      }
      result[key] = formValue;
      continue;
    }

    // Arrays: content compare (stable JSON) — `===` would compare by
    // reference and flag every fresh array as changed.
    if (Array.isArray(formValue) || Array.isArray(originalValue)) {
      if (Array.isArray(formValue) && Array.isArray(originalValue) && JSON.stringify(formValue) === JSON.stringify(originalValue)) {
        continue; // unchanged — omit
      }
      result[key] = formValue;
      continue;
    }

    // Treat null ≡ "" for comparison (forms render null as "" and retain
    // null for untouched nullable fields initialized from the detail record)
    const originalStr = originalValue ?? "";
    if (originalStr === (formValue ?? "")) {
      continue; // unchanged — omit
    }
    result[key] = formValue;
  }
  return result as Partial<T>;
}

/**
 * humanize — capitalise first letter of a string.
 */
export function humanize(str: string | null | undefined): string {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * getApprovalStatusRowClass — row highlight class for a family by wish approval status.
 *
 * Fully approved rows get a green tint, waiting-admin rows an amber tint.
 * Soft-deleted rows are never highlighted. Accepts any object with the two
 * relevant fields (FamilyDetail, FamilySummary, …).
 */
export function getApprovalStatusRowClass(family: { deleted_at: string | null; wish_approval_status: string }): string {
  if (family.deleted_at != null) return "";
  if (family.wish_approval_status === "fully_approved") return "bg-emerald-50";
  if (family.wish_approval_status === "waiting_admin") return "bg-amber-50";
  return "";
}

/**
 * filterControlClasses — border/fill/focus classes for list-view filter controls
 * (FilterInput, FilterSelect). `isActive` — the control is set to something other
 * than its default — gets the violet tint so active filters stand out at a glance;
 * neutral otherwise.
 */
export function filterControlClasses(isActive: boolean): string {
  return isActive
    ? "border-violet-400 bg-violet-50 text-violet-900 focus:border-violet-500 focus:ring-violet-500/25"
    : "border-gray-300 focus:border-btn-start focus:ring-btn-start/20";
}

/**
 * formatDateTime — format an ISO datetime string for display.
 *
 * Used in list/detail views to show timestamps in a readable format.
 */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "\u2014";
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * formatDay — format a plain date (date-only ISO, "YYYY-MM-DD") for display.
 *
 * Parses the date's components directly and builds a *local* Date — never
 * `new Date(str)`, which parses a bare date as UTC midnight and renders the
 * previous day in western timezones.
 */
export function formatDay(date: string | null | undefined): string {
  if (!date) return "\u2014";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return date;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * formatUsd — format whole-dollar cents for display.
 *
 * Whole dollars (with a thousands separator) when there are no cents, two
 * decimals otherwise ("$75", "$1,250", "$99.50"). Shared by list pages and
 * email drafts so the same amount renders identically everywhere.
 */
export function formatUsd(cents: number): string {
  const hasCents = cents % 100 !== 0;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

/** kind → display label. Shared by the sent-email table cells, the filter
 * dropdown, and the history view dialog. */
export const KIND_LABELS: Record<EmailKind, string> = {
  family_invite: "Family Invite",
  referrer_invite: "Referrer Invite",
  referrer_invite_reminder: "Referrer Invite Reminder",
  password_reset: "Password Reset",
  family_pending: "Family Pending Verification",
  family_verified: "Family Verified",
  family_rejected: "Family Rejected",
  referrer_approved: "Referrer Approved",
  referrer_rejected: "Referrer Rejected",
  claim_confirmation: "Sponsorship Confirmation",
  admin_failure_notice: "Admin Failure Notice",
  payment_request: "Payment Request",
  payment_confirmed: "Payment Confirmation",
  payment_expired: "Payment Expired",
  large_cash_claim_notice: "Large Cash Order Notice",
  claim_cancellation_notice: "Sponsorship Cancelled",
  custom_message: "Custom Message",
  campaign: "Email Campaign",
};

/**
 * formatEmailStatus — format an email send status for display.
 *
 * Failed sends show the backend failure reason when available; reset rows
 * are the ones an admin cleared via reset-sent-emails (no longer counted
 * toward rate limits).
 */
export function formatEmailStatus(status: EmailStatus, failureReason: string | null | undefined): string {
  if (status === "failed") {
    return failureReason ? `Failed — ${failureReason}` : "Failed";
  }
  if (status === "reset") return "Reset (not counted)";
  return "Sent";
}

/**
 * toDatetimeLocalValue — convert an ISO datetime string to the format
 * expected by `<input type="datetime-local">` (YYYY-MM-DDTHH:MM).
 *
 * Converts to the browser's local timezone so the picker shows the correct
 * time for the user. Use `fromDatetimeLocalValue` to convert back to ISO
 * and preserve the original instant.
 *
 * Returns empty string if input is null/undefined.
 */
export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/**
 * fromDatetimeLocalValue — convert a `datetime-local` input value back to
 * an ISO 8601 UTC string.
 *
 * The input value represents local time. `new Date()` interprets it as local,
 * and `.toISOString()` converts back to UTC — preserving the original instant
 * that the backend sent.
 *
 * Milliseconds are truncated (`.slice(0, -4)`) so the output matches the
 * backend's `YYYY-MM-DDTHH:MM:SSZ` shape. This prevents `normalizeUpdatePayload`
 * from treating an untouched field as "changed" (no milliseconds → `.000Z` →
 * false diff).
 *
 * Returns empty string if input is empty.
 */
export function fromDatetimeLocalValue(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  // toISOString() returns "2025-01-15T14:30:00.000Z" — strip ".000Z" → "2025-01-15T14:30:00Z"
  return `${date.toISOString().slice(0, -5)}Z`;
}

/**
 * nowDate — today as a date-only ISO string (``YYYY-MM-DD``).
 *
 * Uses the app's Pacific-day convention (fixed UTC-8, no DST — the
 * backend's ``PACIFIC_UTC_OFFSET_HOURS`` in config.py) so a default
 * "today" for a pure-date field like ``purchased_at`` matches the day the
 * backend would stamp.
 */
export function nowDate(): string {
  return new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * isFamilyLocked — determine whether a family's wishes are locked for editing.
 *
 * A family is locked unless it is still entering wishes — i.e. locked for
 * editing once it is waiting on the referrer, waiting on the admin, or fully
 * approved.
 */
export interface FamilyLockFields {
  wish_approval_status: string;
}

export function isFamilyLocked(family: FamilyLockFields | null | undefined): boolean {
  if (family == null) return false;
  return family.wish_approval_status !== "entering_wishes";
}

/**
 * isFamilyAdminApproved — whether an admin has fully approved a family's wishes.
 *
 * The backend's `admin` wish lock level, sent as `fully_approved`. From there
 * only an admin can change anything, so referrer screens drop their
 * edit/delete controls — the API answers those with 403 (`check_wish_edit_lock`
 * in `permissions.py`). Narrower than `isFamilyLocked`, the family's own lock,
 * which already trips at the referrer level.
 */
export interface FamilyApprovalFields {
  wish_approval_status: string;
}

export function isFamilyAdminApproved(family: FamilyApprovalFields | null | undefined): boolean {
  if (family == null) return false;
  return family.wish_approval_status === "fully_approved";
}

/**
 * isExpiredInvite — whether an invite code reads as "expired".
 *
 * Single source of truth for the badge in the admin invite views, mirroring the
 * backend's `?expired=` filter (`list_invites()`): only a code that lapsed
 * *unused* counts. A redeemed token's expiry is inert — the code is spent — so
 * redeemed rows never read as expired.
 */
export interface InviteExpiryFields {
  redeemed: boolean;
  expires_at: string;
}

export function isExpiredInvite(invite: InviteExpiryFields): boolean {
  return !invite.redeemed && new Date(invite.expires_at).getTime() < Date.now();
}

/**
 * getWishSubmitAction — which "submit for admin review" action a referrer can
 * take on a family. Single source of truth shared by the referrer families
 * list and detail pages:
 *
 * - `"submit"` — family is still at the family lock (entering_wishes or
 *   waiting_referrer, regardless of whether the family itself requested
 *   review): locking submits it to the admin review queue.
 * - `"resubmit"` — admin rejected the wishes (waiting_admin + rejection
 *   reason): re-submits after the referrer fixes them.
 * - `null` — no action (fully approved, or already awaiting admin review).
 */
export interface WishSubmitFields {
  wish_approval_status: WishApprovalStatus;
  wish_rejection_reason: string | null;
}

export type WishSubmitAction = "submit" | "resubmit" | null;

export function getWishSubmitAction(family: WishSubmitFields | null | undefined): WishSubmitAction {
  if (family == null) return null;
  if (family.wish_approval_status === "entering_wishes" || family.wish_approval_status === "waiting_referrer") return "submit";
  if (family.wish_approval_status === "waiting_admin" && family.wish_rejection_reason != null) return "resubmit";
  return null;
}

/**
 * Pending claim — remember which family a guest clicked to claim before
 * signing up, so donor self-registration can take them straight back to the
 * claim flow for that family.
 *
 * Entries expire after `PENDING_CLAIM_FAMILY_TTL_MS` so an old click doesn't
 * surprise the user on a later, unrelated signup.
 */
const PENDING_CLAIM_FAMILY_KEY = "kim:pending-claim-family-id";
const PENDING_CLAIM_FAMILY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

interface PendingClaimFamilyEntry {
  id: number;
  setAt: number;
}

export function setPendingClaimFamilyId(familyId: number): void {
  const entry: PendingClaimFamilyEntry = { id: familyId, setAt: Date.now() };
  safeSetItem(PENDING_CLAIM_FAMILY_KEY, JSON.stringify(entry));
}

export function getPendingClaimFamilyId(): number | null {
  const raw = safeGetItem(PENDING_CLAIM_FAMILY_KEY);
  if (raw == null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const entry = parsed as Partial<PendingClaimFamilyEntry>;
  const id = entry?.id;
  const setAt = entry?.setAt;
  const valid =
    typeof id === "number" &&
    Number.isInteger(id) &&
    id > 0 &&
    typeof setAt === "number" &&
    Date.now() - setAt <= PENDING_CLAIM_FAMILY_TTL_MS;
  if (!valid) clearPendingClaimFamilyId();
  return valid ? id : null;
}

export function clearPendingClaimFamilyId(): void {
  safeRemoveItem(PENDING_CLAIM_FAMILY_KEY);
}

/**
 * parseCheckoutConflictFamilyId — extract the family id from a cart-checkout
 * 409 detail. The backend names the family in a fixed, parseable phrasing
 * ("Family 3-2-1 (id 42) was just sponsored — …" / "… is already in your cart")
 * so the frontend can drop exactly that local cart item by id. Returns null
 * for the rare race-fallback 409 that carries no id.
 */
export function parseCheckoutConflictFamilyId(detail: string): number | null {
  const match = /\(id (\d+)\)/.exec(detail);
  return match ? Number(match[1]) : null;
}

/**
 * formatApiError — extract a user-facing error string from an axios error.
 *
 * Tries these sources in order:
 *  1. error.response.data.detail  (string)
 *  2. error.response.data.msg     (string)
 *  3. JSON.stringify of the full response data
 *  4. error.message               (network / transport errors)
 *  5. fallback message
 */
export function formatApiError(error: unknown, fallback = "An error occurred"): string {
  if (!error) return fallback;

  const obj = error as Record<string, unknown>;
  const response = obj.response as { data?: Record<string, unknown> } | undefined;
  const data = response?.data;
  if (data) {
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail)) {
      // Pydantic validation errors are arrays of objects with a `msg` field
      return data.detail.map((item) => (typeof item === "string" ? item : (item.msg ?? String(item)))).join("; ");
    }
    if (typeof data.msg === "string") return data.msg;
    try {
      return JSON.stringify(data);
    } catch {
      // ignore
    }
  }

  if (typeof obj.message === "string") return obj.message;
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Delivery slip print layout                                          */
/* ------------------------------------------------------------------ */

/**
 * Printable content width in px for portrait paper with the 8mm `@page`
 * margin that DeliverySlipsView uses. Sized for A4 (the narrower of
 * A4/Letter at 96dpi) — anything that fits here also fits Letter.
 */
export const SLIP_PRINT_CONTENT_WIDTH_PX = 733;
/**
 * Column gap for the delivery-slip grid. Keep in sync with the view's
 * `gap-x-4` class (1rem = 16px).
 */
export const SLIP_COLUMN_GAP_PX = 16;
/** Maximum number of slip columns on a page. */
export const SLIP_MAX_COLUMNS = 3;

/**
 * Pick the delivery-slip column count for a print page.
 *
 * *longestCardWidth* is the intrinsic width of the widest slip card (its
 * longest text line, unwrapped). Returns the largest column count up to
 * *maxColumns* for which `n * card + (n - 1) * gap <= pageWidth`, so no
 * column is narrower than its content — no wrapping, no overflow. Falls
 * back to a single column when even one card doesn't fit; the card then
 * shrinks and wraps instead of running off the page.
 */
export function chooseSlipColumns(
  longestCardWidth: number,
  pageWidth: number = SLIP_PRINT_CONTENT_WIDTH_PX,
  gap: number = SLIP_COLUMN_GAP_PX,
  maxColumns: number = SLIP_MAX_COLUMNS
): number {
  if (longestCardWidth <= 0) return maxColumns;
  for (let n = maxColumns; n >= 1; n--) {
    if (n * longestCardWidth + (n - 1) * gap <= pageWidth) return n;
  }
  return 1;
}

/**
 * Human-readable file size for the picture library ("2 KB", "1.4 MB").
 *
 * Library pictures are shown next to their name, where an exact byte count
 * reads as noise — this rounds to what an admin would say out loud.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
