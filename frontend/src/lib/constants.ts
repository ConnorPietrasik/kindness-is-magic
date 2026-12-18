/** Shared frontend constants. */

/** Base price of a cash sponsorship per family (USD) — display copy only; the cart prices from the server. */
export const CASH_CLAIM_AMOUNT_USD = 500;

/** Price of the groceries add-on per family (USD) — display copy only; the cart prices from the server. */
export const CASH_CLAIM_GROCERIES_AMOUNT_USD = 100;

/** Pending cash claims expire this many hours after creation (backend sweeps them). */
export const CASH_CLAIM_PAYMENT_HOURS = 48;

/**
 * Settled donor reassurance copy — shown wherever a cash claim is unpaid
 * (cart waiting state incl. the mismatch banner, pending-claim views) so a
 * donor whose payment doesn't auto-match never thinks the money was lost.
 */
export const PAYMENT_REASSURANCE_COPY = "If your payment doesn't match automatically, an admin will review it within a day.";

/**
 * Family delivery method — free text on the backend (`Family.delivery_method`),
 * so these are suggestions offered to the admin, not an allowed-value list.
 * Mirrors the backend's 60-character column width.
 */
export const DELIVERY_METHOD_MAX_LENGTH = 60;
export const DELIVERY_METHOD_SUGGESTIONS = ["Pick-up", "Delivery"] as const;
