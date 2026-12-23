import type { DeliveryMethod, DeliveryTime, EmailKind, EmailStatus, WishApprovalStatus } from "../types";

/**
 * Safe Web Storage access — never throw. Storage can be blocked or full, and
 * everything persisted here is a best-effort preference, so failures degrade
 * gracefully instead of crashing the page.
 *
 * The default `storage` is resolved inside the try block because merely
 * touching `localStorage` can throw when site data is blocked.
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
 * Returns the value only when it is a plain digit string ≥ `min`; anything
 * else is dropped so a stale/hand-edited stored value can't reach the API as a 422.
 */
export function sanitizeNonNegativeInt(value: unknown, min = 0): string | undefined {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined;
  return Number(value) >= min ? value : undefined;
}

/** Parsed form of {@link sanitizeNonNegativeInt} for API params (`undefined` when invalid). */
export function parseNonNegativeInt(value: unknown, min = 0): number | undefined {
  const clean = sanitizeNonNegativeInt(value, min);
  return clean === undefined ? undefined : Number(clean);
}

/**
 * Keeps registry keys in stored order, drops duplicates, appends missing keys
 * in registry order. Non-array input yields the default order. Shared by the
 * column-order and dashboard-tile-order hooks.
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

/** Fields the backend stores as NULL when empty; `normalizePayload` converts "" → null on create. */
const NULLABLE_FIELDS = new Set([
  "bio",
  "note",
  "pickup_window",
  "referrer_notes",
  "delivery_method",
  "delivery_date",
  "delivery_time",
  "handed_off_at",
  "due_date",
]);

/** Datetime fields that need canonical comparison in `normalizeUpdatePayload`. */
const DATETIME_FIELDS = new Set(["pickup_window", "scheduled_for", "handed_off_at"]);

/** Convert empty strings to `null` on known nullable fields — for **create** (no original to diff against). */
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
 * Build a patch payload by diffing form data against the original record:
 * cleared field → `""` (backend clears to NULL); unchanged → omit; changed → new value.
 * Arrays compare by content; `null` ≡ `""` (forms render nullables with `""` defaults).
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

export function humanize(str: string | null | undefined): string {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/** Display label for a stored (lowercase) delivery method. */
export function deliveryMethodLabel(method: DeliveryMethod): string {
  return humanize(method);
}

/** Display label for a stored (lowercase) delivery time. */
export function deliveryTimeLabel(time: DeliveryTime): string {
  return humanize(time);
}

/** Soft-deleted rows are never highlighted. */
export function getApprovalStatusRowClass(family: { deleted_at: string | null; wish_approval_status: string }): string {
  if (family.deleted_at != null) return "";
  if (family.wish_approval_status === "fully_approved") return "bg-emerald-50";
  if (family.wish_approval_status === "waiting_admin") return "bg-amber-50";
  return "";
}

/** `isActive` (set to something other than the default) gets the violet tint. */
export function filterControlClasses(isActive: boolean): string {
  return isActive
    ? "border-violet-400 bg-violet-50 text-violet-900 focus:border-violet-500 focus:ring-violet-500/25"
    : "border-gray-300 focus:border-btn-start focus:ring-btn-start/20";
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "\u2014";
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * Builds a *local* Date from the components — never `new Date(str)`, which
 * parses a bare date as UTC midnight and renders the previous day west of UTC.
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

export function formatUsd(cents: number): string {
  const hasCents = cents % 100 !== 0;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

/** kind → display label. */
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

/** Failed sends show the backend failure reason; reset rows were cleared via
 * reset-sent-emails (no longer counted toward rate limits). */
export function formatEmailStatus(status: EmailStatus, failureReason: string | null | undefined): string {
  if (status === "failed") {
    return failureReason ? `Failed — ${failureReason}` : "Failed";
  }
  if (status === "reset") return "Reset (not counted)";
  return "Sent";
}

/** ISO → `datetime-local` format in the browser's local timezone; "" for null. */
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
 * `datetime-local` value → ISO 8601 UTC. Milliseconds are truncated so the
 * output matches the backend's `...SSZ` shape — otherwise
 * `normalizeUpdatePayload` would see untouched fields as changed.
 */
export function fromDatetimeLocalValue(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  // toISOString() returns "2025-01-15T14:30:00.000Z" — strip ".000Z" → "2025-01-15T14:30:00Z"
  return `${date.toISOString().slice(0, -5)}Z`;
}

/** Today using the app's Pacific-day convention (fixed UTC-8, matching the backend). */
export function nowDate(): string {
  return new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export interface FamilyLockFields {
  wish_approval_status: string;
}

export function isFamilyLocked(family: FamilyLockFields | null | undefined): boolean {
  if (family == null) return false;
  return family.wish_approval_status !== "entering_wishes";
}

/** Narrower than `isFamilyLocked` (the family's own lock, which trips at the referrer
 * level): referrer screens drop edit controls once an admin has fully approved. */
export interface FamilyApprovalFields {
  wish_approval_status: string;
}

export function isFamilyAdminApproved(family: FamilyApprovalFields | null | undefined): boolean {
  if (family == null) return false;
  return family.wish_approval_status === "fully_approved";
}

/** Mirrors the backend's `?expired=` filter: only a code that lapsed *unused*
 * counts — a redeemed token's expiry is inert. */
export interface InviteExpiryFields {
  redeemed: boolean;
  expires_at: string;
}

export function isExpiredInvite(invite: InviteExpiryFields): boolean {
  return !invite.redeemed && new Date(invite.expires_at).getTime() < Date.now();
}

/** Shared by the referrer families list and detail pages:
 * `"submit"` (still at the family lock — locking submits to the review queue),
 * `"resubmit"` (admin rejected — re-submits after fixes), or `null` (no action).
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

/** Remembers which family a guest clicked to claim before signing up, so
 * registration returns to that claim flow. Entries expire after a TTL. */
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

/** Extract the family id from a cart-checkout 409 (fixed backend phrasing);
 * null for the rare race-fallback 409 that carries no id. */
export function parseCheckoutConflictFamilyId(detail: string): number | null {
  const match = /\(id (\d+)\)/.exec(detail);
  return match ? Number(match[1]) : null;
}

/** Sources in order: detail → msg → stringified data → error.message → fallback. */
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

/** Portrait content width with the 8mm `@page` margin, sized for A4 (anything
 * that fits also fits Letter). */
export const SLIP_PRINT_CONTENT_WIDTH_PX = 733;
/** Keep in sync with the view's `gap-x-4` class (16px). */
export const SLIP_COLUMN_GAP_PX = 16;
/** Maximum number of slip columns on a page. */
export const SLIP_MAX_COLUMNS = 3;

/** Largest column count (up to *maxColumns*) with `n * card + (n - 1) * gap <=
 * pageWidth`; falls back to one column, which wraps instead of overflowing. */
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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
