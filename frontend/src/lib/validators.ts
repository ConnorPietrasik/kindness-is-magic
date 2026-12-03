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
