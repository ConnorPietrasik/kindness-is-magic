/**
 * Shared validation helpers for form fields.
 */

/**
 * Validate a phone number string.
 * Returns `null` if valid, or a user-facing error message otherwise.
 *
 * Rules:
 * - Must not be empty (required check)
 * - Must contain at least 10 digits
 */
export function validatePhoneNumber(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (!value) return "Phone number is required";
  if (digits.length < 10) return "Phone number must contain 10 digits";
  return null;
}

/**
 * Family-limit bounds. Mirrors `family_limit` on `ReferrerCreate` /
 * `ReferrerInviteCreate` (backend/app/schemas.py) and the `min`/`max` attributes on
 * both family-limit inputs, so the range is stated once for the whole app.
 */
export const FAMILY_LIMIT_MIN = 1;
export const FAMILY_LIMIT_MAX = 999;

/**
 * Message for a family limit outside `FAMILY_LIMIT_MIN`..`FAMILY_LIMIT_MAX`, shared by the
 * referrer form (inline field error) and the invite generator (toast) so both word it the
 * same. Deliberately period-free — inline field errors don't carry one; callers that show
 * it in a toast append the period themselves.
 */
export const FAMILY_LIMIT_ERROR = `Family limit must be a whole number between ${FAMILY_LIMIT_MIN} and ${FAMILY_LIMIT_MAX}`;

/**
 * Parse a family-limit form value into a number, or `null` when it isn't a whole number in
 * range. Accepts the raw field text (controls that keep it in string state) or an
 * already-parsed number. Pair with `FAMILY_LIMIT_ERROR` for the user-facing message.
 */
export function parseFamilyLimit(value: number | string | null | undefined): number | null {
  // Digit strings only — `Number()` would also accept hex ("0x10"), signs, and padding.
  if (typeof value === "string" && !/^\d+$/.test(value)) return null;
  const limit = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(limit) || limit < FAMILY_LIMIT_MIN || limit > FAMILY_LIMIT_MAX) return null;
  return limit;
}

/**
 * Parse a free-text email field into a normalized, deduped email list.
 * Accepts comma, semicolon, or whitespace (incl. newlines) as separators;
 * trims, lowercases, and drops empties. Shared by the campaign dialog's
 * extra-addresses field and the compose drawer's Cc/Bcc fields.
 */
export function parseManualEmails(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const email = part.trim().toLowerCase();
    if (email) seen.add(email);
  }
  return [...seen];
}

/**
 * Basic email-address format check — the same basic pattern as the
 * backend's `validate_email` (app/user_validation.py). Used to flag typos in
 * the Cc/Bcc free-text fields before submit; the server stays the authority
 * (it also enforces the length limit and the mail layer's stricter rules,
 * e.g. special-use domains, which this intentionally does not check).
 */
export function isValidEmail(value: string): boolean {
  return /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(value);
}
