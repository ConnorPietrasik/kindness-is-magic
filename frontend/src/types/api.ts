/** API request/response wrapper shapes derived from backend/app/schemas.py */

import type {
  CommitmentType,
  Deadline,
  EmailKind,
  EmailStatus,
  FamilyDetail,
  PersonDetail,
  PurchaserWishSummary,
  ReceivedEmailSummary,
  ReferrerDetail,
  ReferrerInviteSummary,
  SentEmailSummary,
  UserDetail,
  WishListSummary,
} from "./domain";

// Pagination

/** Query params sent to paginated list endpoints. */
export interface PaginationParams {
  page: number;
  page_size: number;
}

/** Query params for admin list endpoints that support column visibility. */
export interface AdminListParams extends PaginationParams {
  columns?: string[]; // resolved backend field names (sent as comma-separated)
  sort?: string;
}

/** Query params for the admin users list endpoint. */
export interface AdminUsersListParams extends AdminListParams {
  roles?: string; // comma-separated role names, e.g. "admin,purchaser"
  search?: string;
}

/** Query params for the admin referrers list endpoint. */
export interface AdminReferrersListParams extends AdminListParams {
  search?: string;
  approval_status?: string;
}

/** Query params for the admin families list endpoint. */
export interface AdminFamiliesListParams extends AdminListParams {
  /** Display-ID prefix filter, matched on segment boundaries. */
  display_id?: string;
  search?: string;
  search_name?: string;
  search_contact?: string;
  search_phone?: string;
  search_address?: string;
  search_wish?: string;
  verification_status?: string;
  wish_approval_status?: string;
  min_person_count?: number;
  max_person_count?: number;
  cash_only?: boolean;
  /** Enum value, or "unset" for families with no delivery method. */
  delivery_method?: string;
  /** Inclusive delivery-date range bounds. */
  delivery_date_from?: string;
  delivery_date_to?: string;
  /** Enum value, or "unset" for families with no delivery time. */
  delivery_time?: string;
  /** User id, or "assigned" / "unassigned" for any / no delivery person. */
  delivery_person?: string;
  /** Whether the family has a handed-off timestamp. */
  handed_off?: boolean;
  /** Inclusive handed-off date range bounds (Pacific days). */
  handed_off_at_from?: string;
  handed_off_at_to?: string;
}

/** Query params for the admin people list endpoint. */
export interface AdminPeopleListParams extends AdminListParams {
  /** Display-ID prefix filter, matched on segment boundaries. */
  display_id?: string;
  family_id?: number;
  search?: string;
  search_name?: string;
  search_role?: string;
  search_note?: string;
  search_wish?: string;
  min_age?: number;
  max_age?: number;
}

/** Query params for the admin invites list endpoint (updated with search + sort). */
export interface InviteListParams extends AdminListParams {
  redeemed?: boolean;
  /** Unredeemed-and-lapsed only; a redeemed code's expiry is inert. */
  expired?: boolean;
  search?: string;
}

/** Query params for the admin wishes list endpoint (updated with wish_type + sort).
 *
 * Per-column search params are named after the list item field (text fields,
 * plus `<field>_from` / `<field>_to` for the date columns); they AND together
 * and with the global `search` box. Free-text fields match as substrings;
 * closed-vocabulary fields (person_role, person_age, family_verification_status)
 * match as whole values (case-insensitive).
 */
export interface AdminWishesListParams extends AdminListParams {
  family_id?: number;
  person_id?: number;
  assigned_to_id?: number;
  purchased?: string;
  /** "true" = printed, "false" = not printed; omitted/"all" = no filter. */
  printed?: string;
  /** "true" = received, "false" = not received; omitted/"all" = no filter. */
  received?: string;
  search?: string;
  wish_type?: string;
  /** Owner-family state filters (omitted = all). */
  family_cash_only?: boolean;
  family_sponsored?: boolean;
  /** Donor user id — keep only wishes whose owner family holds an active claim by that donor (implies sponsored). */
  family_sponsored_by?: number;
  /** The owner family's active claim must have this commitment type (implies sponsored). */
  family_sponsorship_type?: CommitmentType;
  /** false = no active gifts commitment (unsponsored or cash-sponsored) — the work-queue filter. */
  family_gift_sponsored?: boolean;
  family_wish_approval_status?: string;
  /** Display-ID prefix, matched on segment boundaries — unlike the substring column params below. */
  display_id?: string;
  // Per-column text search
  description?: string;
  size?: string;
  color?: string;
  person_given_name?: string;
  person_role?: string;
  person_age?: string;
  person_note?: string;
  family_name?: string;
  family_contact_name?: string;
  family_phone_number?: string;
  family_address?: string;
  family_verification_status?: string;
  family_bio?: string;
  family_referrer_notes?: string;
  referrer_name?: string;
  referrer_phone_number?: string;
  assigned_to_name?: string;
  purchased_where?: string;
  purchaser_note?: string;
  // Per-column date ranges (YYYY-MM-DD). purchased_at / received_at are
  // pure dates — inclusive calendar-day comparison; the datetime columns use
  // inclusive Pacific-day boundaries (fixed UTC-8).
  purchased_at_from?: string;
  purchased_at_to?: string;
  received_at_from?: string;
  received_at_to?: string;
  printed_at_from?: string;
  printed_at_to?: string;
  created_at_from?: string;
  created_at_to?: string;
  referrer_pickup_window_from?: string;
  referrer_pickup_window_to?: string;
}

/** Query params for the admin sent-email log endpoint. */
export interface AdminEmailsListParams extends AdminListParams {
  search?: string;
  kind?: EmailKind;
  status?: EmailStatus;
}

/** Query params for the admin received-email inbox endpoint. */
export interface AdminReceivedEmailsListParams extends AdminListParams {
  /** Matches the sender address or the subject. */
  search?: string;
  /** Only unread / only read (default: both). */
  unread?: boolean;
}

/** Query params for the admin unsubscribe-blocklist endpoint. */
export interface EmailUnsubscribesListParams extends AdminListParams {
  search?: string;
}

/** Query params for the recipient list inside an email-campaign detail. */
export interface AdminCampaignRecipientsListParams extends AdminListParams {
  search?: string;
}

/** Query params for the admin Zeffy payment list (the local mirror table — standard pagination). */
export interface AdminZeffyPaymentsParams extends AdminListParams {
  /** Include matched and seen payments (default: unmatched only — the banner's population). */
  show_matched?: boolean;
}

/** Query params for the admin thank-you donor list. */
export interface AdminThankYouDonorsListParams extends AdminListParams {
  /** Email, display name, or a sponsored family name. */
  search?: string;
  /** Narrow to a candidate kind (both = has both sides). */
  source?: "claims" | "general" | "both";
  /** Filter by the thanked state (omitted = all). */
  thanked?: boolean;
}

export interface FamilyThanksListParams extends AdminListParams {
  /** Family name, display ID, or the sponsor's email or name. */
  search?: string;
  /** Narrow to rows that still owe a forward (omitted = all). */
  pending?: boolean;
}

// Paginated list responses

export interface ReferrerListResponse {
  referrers: ReferrerDetail[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface FamilyListResponse {
  families: FamilyDetail[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface PersonListResponse {
  people: PersonDetail[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface UserListResponse {
  users: UserDetail[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface InviteListResponse {
  invites: ReferrerInviteSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface WishListResponse {
  wishes: WishListSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** Mirrors DeadlineListResponse — all deadline rows (no pagination; a handful-of-rows settings list). */
export interface DeadlineListResponse {
  deadlines: Deadline[];
}

export interface EmailListResponse {
  emails: SentEmailSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** Mirrors ReceivedEmailListResponse — paginated admin received-email inbox. */
export interface ReceivedEmailListResponse {
  emails: ReceivedEmailSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** Mirrors ReceivedUnreadSummary — the admin dashboard banner payload. */
export interface ReceivedUnreadSummary {
  count: number;
  newest: ReceivedEmailSummary | null;
}

/** Mirrors ReceivedReadResponse — mark-read / clear-acknowledgment result. */
export interface ReceivedReadResponse {
  id: number;
  read_at: string | null;
}

/** Mirrors PurchaserWishListResponse — paginated purchaser wish list. */
export interface PurchaserWishListResponse {
  wishes: PurchaserWishSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

// Dropdown items — minimal payloads for select/option lists

/** Minimal user entry for dropdown selects. */
export interface UserDropdownItem {
  id: number;
  display_name: string;
}

/** Minimal referrer entry for dropdown selects. */
export interface ReferrerDropdownItem {
  id: number;
  name: string;
}

/** Minimal family entry for dropdown selects. */
export interface FamilyDropdownItem {
  id: number;
  family_name: string;
}
