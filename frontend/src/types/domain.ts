/** Domain entities derived from backend/app/schemas.py */

import type { AdminListParams } from "./api";

// ---------------------------------------------------------------------------
// User / Auth
// ---------------------------------------------------------------------------

/** Mirrors backend UserRole enum. */
export type UserRole = "admin" | "referrer" | "family" | "purchaser" | "delivery" | "donor";

/** Mirrors UserResponse — the shape returned by /api/auth/me. */
export interface User {
  id: number;
  email: string;
  role: UserRole;
  display_name: string;
  referrer_id: number | null;
  family_id: number | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Admin — Users
// ---------------------------------------------------------------------------

/** Payload for admin creating a new user. */
export interface AdminUserCreate {
  email: string;
  password: string;
  role: UserRole;
  display_name?: string | null;
  referrer_id?: number | null;
  family_id?: number | null;
}

/** Payload for admin updating an existing user. No password — use reset endpoint. */
export interface AdminUserUpdate {
  display_name?: string | null;
  role?: UserRole;
  referrer_id?: number | null;
  family_id?: number | null;
}

/** Payload for admin resetting a user's password. */
export interface UserPasswordReset {
  password: string;
}

/** Mirrors UserDetail — full user with joined names. */
export interface UserDetail {
  id: number;
  email: string;
  display_name: string;
  role: UserRole;
  referrer_id: number | null;
  family_id: number | null;
  deleted_at: string | null;
  created_at: string;
  referrer_name: string | null;
  family_name: string | null;
}

// ---------------------------------------------------------------------------
// Referrer
// ---------------------------------------------------------------------------

/** Mirrors backend ReferrerApprovalStatus enum. */
export type ReferrerApprovalStatus = "pending" | "approved" | "rejected";

/** Mirrors ReferrerSummary. */
export interface ReferrerSummary {
  id: number;
  name: string;
  family_limit: number;
  family_count: number;
  family_invite_code: string;
  approval_status: ReferrerApprovalStatus;
  approved_by_admin_name: string | null;
  approved_at: string | null;
  deleted_at: string | null;
}

/** Mirrors ReferrerDetail (includes computed family_count). */
export interface ReferrerDetail {
  id: number;
  name: string;
  family_limit: number;
  phone_number: string;
  pickup_window: string | null;
  family_invite_code: string;
  family_count: number;
  approval_status: ReferrerApprovalStatus;
  approved_by_admin_name: string | null;
  approved_at: string | null;
  created_at: string;
  deleted_at: string | null;
  /** Sent invite email count; only /api/referrer/me populates it (null elsewhere). */
  invite_count: number | null;
  /** Admin-only recipient prefill: the referrer user's email. Populated only by
   * admin endpoints (null elsewhere, incl. referrer self-service). */
  email: string | null;
}

/** Mirrors ReferrerInviteSummary. */
export interface ReferrerInviteSummary {
  id: number;
  code: string;
  family_limit: number;
  locked_email: string | null;
  expires_at: string;
  created_at: string;
  created_by_admin_name: string | null;
  redeemed: boolean;
  redeemed_by_referrer_name: string | null;
  referrer_approval_status: ReferrerApprovalStatus | null;
}

/** Mirrors ReferrerInviteRemindResponse: the remind action's updated summary
 * plus the soft send-failure note (null when the reminder went out — a blocked
 * send still applied the re-arm, so the expiry may have moved). */
export interface ReferrerInviteRemindResponse extends ReferrerInviteSummary {
  email_error: string | null;
}

// ---------------------------------------------------------------------------
// Family
// ---------------------------------------------------------------------------

/** Family verification status — mirrors backend FamilyVerificationStatus enum. */
export type FamilyVerificationStatus = "pending" | "verified" | "rejected";

/** Derived wish approval status — mirrors backend WishApprovalStatus.
 * Sent in place of the raw lock level; the backend derives it from the
 * lock + pending review request. */
export type WishApprovalStatus = "entering_wishes" | "waiting_referrer" | "waiting_admin" | "fully_approved";

/** Mirrors FamilySummary. */
export interface FamilySummary {
  id: number;
  display_id: string;
  family_name: string;
  family_wish: string;
  contact_name: string;
  referrer_id: number | null;
  delivery_user_id: number | null;
  delivery_user_name: string | null;
  deleted_at: string | null;
  person_count: number;
  verification_status: FamilyVerificationStatus;
  wish_approval_status: WishApprovalStatus;
  wish_review_requested_at: string | null;
  wish_rejection_reason: string | null;
  has_notes: boolean;
}

/** Mirrors FamilyDetail (includes computed person_count, display_id, referrer_name).
 *
 * `family_wish` and `person_count` are omitted in column-filtered list
 * responses when the client doesn't request them — always present in
 * detail responses. */
export interface FamilyDetail {
  id: number;
  referrer_id: number | null;
  referrer_name: string | null;
  delivery_user_id: number | null;
  delivery_user_name: string | null;
  display_id: string | null;
  family_name: string;
  bio: string | null;
  address: string;
  phone_number: string;
  family_wish?: string;
  contact_name: string;
  deleted_at: string | null;
  person_count?: number;
  verification_status: FamilyVerificationStatus;
  wish_approval_status: WishApprovalStatus;
  wish_review_requested_at: string | null;
  wish_rejection_reason: string | null;
  /** Admin-set cash-only lock ("already shopping"); omitted in column-filtered
   * list responses when the column is hidden, always present in detail. */
  cash_only?: boolean;
  referrer_notes: string | null;
  /** Free-text way the family's gifts reach them ("Pick-up"/"Delivery" are the common
   * values). Admin-set; null when unset. Omitted in column-filtered list responses
   * when the column is hidden, and never populated on referrer responses. */
  delivery_method?: string | null;
  /** Admin-only recipient prefill: the family contact user's email. Populated only
   * by admin endpoints (null elsewhere, incl. referrer self-service). */
  contact_email: string | null;
  // Claim info for admin families table
  claim_status: string | null;
  claim_commitment_type: string | null;
  claim_donor_name: string | null;
  claim_id: number | null;
}

/** Payload for assigning one delivery person to many families at once. */
export interface FamilyBatchAssignDelivery {
  family_ids: number[];
  /** The delivery person to assign to, or `0` to unassign (the backend's clear-FK sentinel). */
  delivery_user_id: number;
}

/** Family detail returned to family self-service endpoints (no referrer_notes). */
export interface FamilySelfServiceDetail {
  id: number;
  referrer_id: number | null;
  referrer_name: string | null;
  display_id: string;
  family_name: string;
  bio: string | null;
  address: string;
  phone_number: string;
  family_wish: string;
  contact_name: string;
  deleted_at: string | null;
  person_count: number;
  verification_status: FamilyVerificationStatus;
  wish_approval_status: WishApprovalStatus;
  wish_review_requested_at: string | null;
  wish_rejection_reason: string | null;
}

// ---------------------------------------------------------------------------
// Payload types — all fields optional (create = all present, update = partial)
// ---------------------------------------------------------------------------

/** Payload for creating or updating a referrer. `family_limit` and `deleted_at` are admin-only. */
export interface ReferrerPayload {
  name?: string;
  phone_number?: string;
  family_limit?: number;
  /** Admin-only: referrers see their pickup window but can't change it. */
  pickup_window?: string | null;
  deleted_at?: string | null;
}

/** Payload for creating or updating a family. `referrer_id` and `deleted_at` are admin-only. */
export interface FamilyPayload {
  referrer_id?: number | null;
  delivery_user_id?: number | null;
  family_name?: string;
  bio?: string | null;
  address?: string;
  phone_number?: string;
  family_wish?: string;
  contact_name?: string;
  deleted_at?: string | null;
  referrer_notes?: string | null;
  /** Admin-only: lock the family to cash sponsorships ("already shopping"). */
  cash_only?: boolean;
  /** Admin-only: free-text way the family's gifts reach them ("Pick-up"/"Delivery"
   * are the common values, but any short string is accepted). */
  delivery_method?: string | null;
}

/** Payload for family self-service update — no referrer_notes. */
export interface FamilySelfPayload {
  family_name?: string;
  bio?: string | null;
  address?: string;
  phone_number?: string;
  family_wish?: string;
  contact_name?: string;
}

/** Wish type — mirrors backend WishType enum. `family` has no person. */
export type WishType = "adult" | "practical" | "fun" | "family";

/** Literal wish-type values — typed so `as WishType` casts are unnecessary. */
export const WISH_TYPE = {
  adult: "adult" as const,
  practical: "practical" as const,
  fun: "fun" as const,
  family: "family" as const,
};

/** Capitalized wish type ("Practical") — the display form of `WishType`. */
export function wishTypeLabel(type: WishType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/** Mirrors WishSummary — compact wish embedded in person responses. */
export interface WishSummary {
  id: number;
  /** Presentational id: owner display_id + type suffix (e.g. "1-1-1A", "1-1-F"); null on public/donor views. */
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  assigned_to_id: number | null;
  /** Date-only ISO ("YYYY-MM-DD") — a Pacific calendar day, no time. */
  purchased_at: string | null;
  purchased_where: string | null;
  /** Date-only ISO ("YYYY-MM-DD"). */
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
}

/** Mirrors DonorWishSummary — donor-facing wish shape, content only (claim detail + public wish list).
 *
 * Carries no purchase-tracking fields: the purchased state is set by org roles (purchaser/admin)
 * and is not exposed to donors.
 */
export interface DonorWishSummary {
  id: number;
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
}

/** Mirrors WishCardWish — wish on the purchaser/admin wish-card sheets.
 *
 * Adds the purchase-tracking fields the cards can optionally print (purchased
 * location + purchaser note) — the sheets are org-role only.
 */
export interface WishCardWish extends DonorWishSummary {
  purchased_where: string | null;
  purchaser_note: string | null;
  /** When the card was last marked printed (sheet-page print tracking; not printed on the card). */
  printed_at: string | null;
}

/** The owner family's active sponsorship (claim), as carried on a wish-list row. */
export interface WishSponsorship {
  claim_id: number;
  commitment_type: CommitmentType;
}

/** Mirrors WishListSummary — wish with person/family/assignee context for admin list.
 *
 * Person-wish rows resolve their family/referrer through the person; family-wish
 * rows resolve them directly. Person fields are null on family-wish rows;
 * family/referrer fields are null when the owner family (or its referrer) doesn't
 * exist (or the referrer is soft-deleted).
 */
export interface WishListSummary {
  id: number;
  /** Presentational id (flat form, e.g. "1-1-1A", "1-1-F"); null when column filtering omits it. */
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  /** Null for family wishes (no person). */
  person_id: number | null;
  /** Null for family wishes (no person). */
  person_given_name: string | null;
  /** Null for family wishes (no person). */
  person_role: PersonRole | null;
  /** Null for family wishes (no person). */
  person_age: number | null;
  /** Null for family wishes (no person). */
  person_note: string | null;
  family_id: number;
  /** Null when the owner family doesn't exist (or the column is filtered out). */
  family_name: string | null;
  /** Null when the owner family doesn't exist (or the column is filtered out). */
  family_contact_name: string | null;
  family_phone_number: string | null;
  family_address: string | null;
  family_verification_status: FamilyVerificationStatus | null;
  family_bio: string | null;
  /** Null when the owner family has no referrer notes (or the column is filtered out). */
  family_referrer_notes: string | null;
  /** Null when the owner family doesn't exist (or the column is filtered out). */
  family_cash_only: boolean | null;
  /** The owner family's active sponsorship (claim) — id + commitment type; null when unsponsored (or the column is filtered out). */
  family_sponsored: WishSponsorship | null;
  /** Null when the owner family doesn't exist (or the column is filtered out). */
  family_wish_approval_status: WishApprovalStatus | null;
  /** Null when the owner family has no referrer (or it is soft-deleted). */
  referrer_name: string | null;
  referrer_phone_number: string | null;
  referrer_pickup_window: string | null;
  assigned_to_id: number | null;
  assigned_to_name: string | null;
  /** Date-only ISO ("YYYY-MM-DD") — a Pacific calendar day, no time. */
  purchased_at: string | null;
  purchased_where: string | null;
  /** Date-only ISO ("YYYY-MM-DD"). */
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
  created_at: string | null;
}

/** Payload for marking a wish as purchased. */
export interface WishPurchaseMark {
  /** Date-only ISO ("YYYY-MM-DD"). Omitted or null → server defaults to today. "" clears. */
  purchased_at?: string | null;
  purchased_where?: string | null;
  purchaser_note?: string | null;
  received_at?: string | null;
}

/** Payload for batch-assigning wishes to a user. */
export interface WishBatchAssign {
  wish_ids: number[];
  /** The user to assign to, or `0` to unassign (the backend's clear-FK sentinel). */
  assigned_to_id: number;
}

/** Payload for batch-marking wishes as purchased. No purchaser note — notes are per-item. */
export interface WishBatchMarkPurchased {
  wish_ids: number[];
  /** Date-only ISO ("YYYY-MM-DD"). Omitted or null → server defaults to today. "" clears. */
  purchased_at?: string | null;
  purchased_where?: string | null;
  received_at?: string | null;
}

/**
 * Payload for batch-marking wishes as received. Received date only — the
 * purchase fields are left alone, since a gift can arrive without a recorded
 * purchase (donated, or bought somewhere other than the purchaser's trip).
 */
export interface WishBatchReceivedMark {
  wish_ids: number[];
  /** Date-only ISO ("YYYY-MM-DD"). Omitted or null → server defaults to today. "" clears. */
  received_at?: string | null;
}

/** Payload for the batch-mark-printed / batch-unmark-printed endpoints (both take the same shape). */
export interface WishBatchPrintMark {
  wish_ids: number[];
}

/** Admin-only wish update schema (includes purchase-tracking fields). */
export interface AdminWishUpdate {
  type?: WishType;
  description?: string;
  size?: string | null;
  color?: string | null;
  assigned_to_id?: number | null;
  purchased_at?: string | null;
  purchased_where?: string | null;
  received_at?: string | null;
  purchaser_note?: string | null;
}

/** Mirrors WishDetail — full wish with person context (returned by detail endpoint).
 *  Person fields are null for family wishes. */
export interface WishDetail extends WishSummary {
  person_id: number | null;
  person_given_name: string | null;
  person_family_name: string | null;
}

/** Payload for creating a single wish (person_id inferred from route). */
export interface WishCreate {
  type: WishType;
  description: string;
  size?: string | null;
  color?: string | null;
}

/** Literal person-role values in display order — drives the `PersonRole` type
 *  and the role select options. Stored lowercase (mirrors backend).
 */
export const PERSON_ROLES = [
  "son",
  "daughter",
  "grandson",
  "granddaughter",
  "mother",
  "father",
  "grandfather",
  "grandmother",
  "aunt",
  "uncle",
  "cousin",
  "nephew",
  "niece",
  "cat",
  "dog",
] as const;

/** Person's family role — mirrors backend PersonRole enum. */
export type PersonRole = (typeof PERSON_ROLES)[number];

/** Display label for a person role — capitalizes the stored value ("mother" → "Mother"). */
export function personRoleLabel(role: PersonRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** Payload for creating or updating a person. `family_id` and `deleted_at` are admin-only.

    All fields are optional so the same type works for both create (all present) and
    update (partial) operations. The backend enforces required fields on create.
 */
export interface PersonPayload {
  family_id?: number;
  given_name?: string;
  role?: PersonRole;
  age?: number;
  wishes?: WishCreate[];
  note?: string | null;
  deleted_at?: string | null;
}

// ---------------------------------------------------------------------------
// Referrer Invite
// ---------------------------------------------------------------------------

/** Payload for admin creating an invite token. */
export interface ReferrerInviteCreatePayload {
  family_limit: number;
  email?: string | null;
  email_message?: string | null;
}

/** Response when admin creates an invite. */
export interface ReferrerInviteResponse {
  code: string;
  family_limit: number;
  locked_email: string | null;
  expires_at: string;
  created_at: string;
  email_error: string | null;
}

/** Payload for public referrer self-registration via invite. */
export interface ReferrerSelfRegisterPayload {
  code: string;
  name: string;
  email: string;
  phone_number: string;
  password: string;
}

/** Response when a referrer self-registers via invite. */
export interface ReferrerSelfRegisterResponse {
  user: User;
  referrer: ReferrerSummary;
}

// ---------------------------------------------------------------------------
// Family Invite / Self-Registration
// ---------------------------------------------------------------------------

/** Payload for public family self-registration via invite. */
export interface FamilySelfRegisterPayload {
  code: string;
  family_name: string;
  family_wish: string;
  contact_name: string;
  email: string;
  password: string;
  bio?: string | null;
  address: string;
  phone_number?: string;
}
export interface FamilySelfRegisterResponse {
  user: User;
  family: FamilySummary;
}

/** Response from the send-family-invite endpoint (200 = sent, 429/500 = error). */
export interface ReferrerFamilyInviteResponse {
  message: string;
}

/** Summary for pending families awaiting referrer verification. */
export interface PendingFamilySummary {
  id: number;
  display_id: string;
  family_name: string;
  family_wish: string;
  contact_name: string;
  verification_status: FamilyVerificationStatus;
  person_count: number;
  created_at: string | null;
}

/** Item in the review queue list (referrer and admin queues). Mirrors backend FamilyReviewList. */
export interface FamilyReviewQueueItem {
  id: number;
  display_id: string;
  family_name: string;
  contact_name: string;
  referrer_id: number | null;
  referrer_name: string | null;
  person_count: number;
  wish_review_requested_at: string;
  wish_rejection_reason: string | null;
}

// ---------------------------------------------------------------------------
// Sent Emails
// ---------------------------------------------------------------------------

/** Mirrors backend EmailKind enum. */
export type EmailKind =
  | "family_invite"
  | "referrer_invite"
  | "referrer_invite_reminder"
  | "password_reset"
  | "family_pending"
  | "family_verified"
  | "family_rejected"
  | "referrer_approved"
  | "referrer_rejected"
  | "claim_confirmation"
  | "admin_failure_notice"
  | "payment_request"
  | "payment_confirmed"
  | "payment_expired"
  | "large_cash_claim_notice"
  | "claim_cancellation_notice"
  | "custom_message"
  | "campaign";

/** Mirrors backend EmailStatus enum. */
export type EmailStatus = "sent" | "failed" | "reset";

/**
 * Who receives an email template — the gallery's grouping. Mirrors the
 * backend `TemplateAudience` enum (not a logged email kind).
 */
export type EmailTemplateAudience = "referrer" | "family" | "donor" | "account" | "staff";

// ---------------------------------------------------------------------------
// Email Campaigns (admin batch email)
// ---------------------------------------------------------------------------

/** Mirrors backend EmailCampaignStatus enum. */
export type EmailCampaignStatus = "draft" | "pending" | "sending" | "completed" | "canceled";

/** Mirrors backend EmailCampaignRecipientSource enum. */
export type CampaignRecipientSource = "role" | "segment" | "manual";

/** Mirrors backend EmailCampaignRecipientStatus enum. */
export type CampaignRecipientStatus = "pending" | "sent" | "failed" | "canceled";

/**
 * State-aware recipient audiences a campaign can target. Mirrors backend
 * RecipientSegment enum (closed set — admins select from it).
 */
export type RecipientSegment = "families_not_submitted_for_review" | "referrers_families_not_submitted" | "donors_unfulfilled_gift_claims";

/** One row of the admin campaign list. Mirrors EmailCampaignSummary. */
export interface EmailCampaignSummary {
  id: number;
  subject: string;
  roles: UserRole[];
  segments: RecipientSegment[];
  status: EmailCampaignStatus;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  /** Derived from the recipient rows (total - sent - failed - canceled). 0 for drafts. */
  pending_count: number;
  canceled_count: number;
  created_at: string;
  completed_at: string | null;
  /**
   * Earliest send time (ISO 8601). Null = send as soon as the worker can
   * reach the campaign; on a draft it is the intended send time.
   */
  scheduled_for: string | null;
  sender_name: string | null;
}

/**
 * Full campaign view (detail page) — the summary plus the stored message
 * body and, for drafts (and edit prefill), the stored manual addresses.
 */
export interface EmailCampaignDetail extends EmailCampaignSummary {
  message: string;
  extra_emails: string[];
}

/** One recipient row of a campaign (the delivery progress audit). Mirrors EmailCampaignRecipientSummary. */
export interface EmailCampaignRecipientSummary {
  id: number;
  email: string;
  source: CampaignRecipientSource;
  status: CampaignRecipientStatus;
  failure_reason: string | null;
  sent_at: string | null;
  /** Account display name when the address belongs to a user — null for manual-only addresses. */
  user_display_name: string | null;
}

/** Campaign detail + its recipients as a paginated page. Mirrors EmailCampaignDetailResponse. */
export interface EmailCampaignDetailResponse {
  campaign: EmailCampaignDetail;
  recipients: EmailCampaignRecipientSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** Payload for creating an email campaign. Mirrors AdminCampaignCreateRequest. */
export interface AdminCampaignCreatePayload {
  roles: UserRole[];
  segments: RecipientSegment[];
  extra_emails: string[];
  /** Blank ("") subjects are sent as null — the server applies its default subject. */
  subject: string | null;
  /** Plain text, never HTML. */
  message: string;
  /** Store without resolving or sending — the draft can be edited and sent later. */
  save_as_draft?: boolean;
  /** Earliest send time (ISO 8601) — must be in the future; null/omitted = send ASAP. */
  scheduled_for?: string | null;
}

/**
 * Payload for editing a not-yet-delivering campaign. Mirrors
 * AdminCampaignUpdateRequest — partial update: only the provided fields
 * change ("" clears scheduled_for to send ASAP).
 */
export interface AdminCampaignUpdatePayload {
  subject?: string | null;
  message?: string | null;
  roles?: UserRole[];
  segments?: RecipientSegment[];
  extra_emails?: string[];
  scheduled_for?: string | null;
}

/** Resolved recipient counts for a campaign selection (no campaign created). Mirrors EmailCampaignPreviewResponse. */
export interface EmailCampaignPreview {
  total: number;
  by_role: Partial<Record<UserRole, number>>;
  by_segment: Partial<Record<RecipientSegment, number>>;
  manual: number;
}

/** One row of the referrer's family invite email history. Mirrors ReferrerInviteEmailItem. */
export interface ReferrerInviteEmailItem {
  id: number;
  recipient_email: string;
  status: EmailStatus;
  failure_reason: string | null;
  sent_at: string;
}

/** One row of the admin sent-email log. Mirrors SentEmailSummary. */
export interface SentEmailSummary {
  id: number;
  recipient_email: string;
  /**
   * The sent subject — only custom-message rows carry one. Optional: the
   * list endpoint omits the key entirely when the Subject column isn't
   * requested (column filter), so `undefined` as well as `null` occur.
   */
  subject?: string | null;
  kind: EmailKind;
  status: EmailStatus;
  failure_reason: string | null;
  sent_at: string;
  sender_name: string | null;
}

/**
 * One sent-email log row in full — the admin history drill-in. Mirrors
 * SentEmailDetail: the summary plus the saved envelope and body (body is
 * the rendered HTML pre brand-chrome; null/empty for non-custom rows and
 * for rows logged before recording began).
 */
export interface SentEmailDetail extends SentEmailSummary {
  body_html: string | null;
  cc_emails: string[];
  bcc_emails: string[];
  /** Whether the actual send carried the unsubscribe footer (replies and internal notices omit it). */
  include_unsubscribe_link: boolean;
  /**
   * Gallery keys this row's kind maps to, in gallery order — what a row with no
   * saved body links to. Empty for the freeform kinds (custom messages, campaigns).
   */
  template_keys: string[];
}

/** The configured sending identity (the From line of every app email). Mirrors EmailSenderInfo. */
export interface SenderInfo {
  from_name: string;
  from_email: string;
}

/**
 * One app email template rendered with example data. Mirrors EmailTemplateExample.
 *
 * `html` is the finished email document (brand header, body, and the
 * unsubscribe footer a real send would carry), not a body to be re-chromed in
 * the UI — the gallery shows it as the recipient would see it.
 */
export interface EmailTemplateExample {
  key: string;
  label: string;
  kind: EmailKind;
  /** Who receives it — the gallery's grouping. */
  audience: EmailTemplateAudience;
  /** When the app sends it. */
  trigger: string;
  subject: string;
  include_unsubscribe_link: boolean;
  html: string;
  notes: string | null;
}

/** Mirrors EmailTemplateListResponse. */
export interface EmailTemplateListResponse {
  /** Pre-sorted into audience groups — render in payload order. */
  templates: EmailTemplateExample[];
}

/** One row of the admin received-email inbox. Mirrors ReceivedEmailSummary. */
export interface ReceivedEmailSummary {
  id: number;
  from_email: string;
  /** The From cell always shows it (the list endpoint forces it into the payload). */
  from_name: string | null;
  /** Optional: the list endpoint omits the key when the column isn't requested. */
  subject?: string | null;
  received_at: string;
  /** null = unread — the dashboard banner's population. */
  read_at: string | null;
  replied_at: string | null;
}

/** One received email in full — the inbox drill-in. Mirrors ReceivedEmailDetail. */
export interface ReceivedEmailDetail extends ReceivedEmailSummary {
  to_email: string;
  text_body: string | null;
  /** The reply's sent-email log row, once replied. */
  replied_sent_email_id: number | null;
}

/** Payload for an admin reply to a received email. Mirrors AdminReplyEmailRequest. */
export interface AdminReplyEmailPayload {
  /** Blank ("") subjects are sent as null — the server applies "Re: <original>". */
  subject: string | null;
  /** Plain text, never HTML. */
  message: string;
}

/** Payload for an admin custom-email send. Mirrors AdminSendEmailRequest. */
export interface AdminSendEmailPayload {
  recipient_email: string;
  /** Blank ("") subjects are sent as null — the server applies its default subject. */
  subject: string | null;
  /** Plain text, never HTML. */
  message: string;
  /** Extra CC envelope addresses (blank → []). */
  cc_emails: string[];
  /** Extra BCC envelope addresses (blank → []). */
  bcc_emails: string[];
}

/** Outcome of an admin custom-email send attempt. Mirrors AdminSendEmailResult. */
export interface AdminSendEmailResult {
  sent: boolean;
  /** "unsubscribed", "invalid_address", or "smtp_error" when `sent` is false. */
  reason: "unsubscribed" | "invalid_address" | "smtp_error" | null;
  /** Non-empty only for an "unsubscribed" block — exactly which To/Cc/Bcc
      addresses matched, so the admin can fix them and retry. */
  unsubscribed_emails: string[];
  /** Non-empty only for an "invalid_address" failure — exactly which
      envelope field (`part`) and address the mail layer rejected, so the
      admin can fix it and retry. */
  invalid_emails: { part: "to" | "cc" | "bcc"; address: string }[];
}

/** One row of the unsubscribe blocklist. Mirrors EmailPreferenceSummary. */
export interface EmailPreferenceSummary {
  email: string;
  unsubscribed_at: string;
}

// ---------------------------------------------------------------------------
// Email images (the admin picture library)
// ---------------------------------------------------------------------------

/**
 * One picture in the admin library. Mirrors EmailImageItem — the image bytes
 * never travel in an API response, only the URL a message marker resolves to.
 */
export interface EmailImage {
  id: number;
  /** The unguessable key in the public URL — not the id. */
  url_token: string;
  /** Admin-facing name; also the email's alt text. */
  label: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  /** Display name of the uploader; null when that account is gone. */
  created_by_name: string | null;
}

/** Response envelope for the library list. Mirrors EmailImageListResponse. */
export interface EmailImageListResponse {
  images: EmailImage[];
}

/** Payload for a library upload. Mirrors EmailImageCreate. */
export interface EmailImageCreatePayload {
  label: string;
  /** Base64 (no data-URI prefix) — the app has no multipart support. */
  data_base64: string;
}

/** Payload for relabeling a library picture. Mirrors EmailImageUpdate. */
export interface EmailImageUpdatePayload {
  label?: string;
}

/** Response envelope for the unsubscribe-blocklist list. Mirrors EmailPreferenceListResponse. */
export interface EmailPreferenceListResponse {
  preferences: EmailPreferenceSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

// ---------------------------------------------------------------------------
// Public Families (donor browse)
// ---------------------------------------------------------------------------

/** Mirrors backend PublicFamilySummary — compact family card for the browse page. */
export interface PublicFamilySummary {
  id: number;
  display_id: string;
  bio: string | null;
  person_count: number;
  min_age: number | null;
  max_age: number | null;
  /** Drives the gift-vs-cash indicator on available families. */
  cash_only: boolean;
  /**
   * Set on sponsored families: "active" / "pending" / "fulfilled"
   * ("pending" = cash, unpaid, not expired, owner-only visibility — other
   * visitors see "active"). Available families have it null.
   */
  claim_status: string | null;
}

/** Mirrors backend PublicFamilyListResponse — paginated public families list. */
export interface PublicFamilyListResponse {
  families: PublicFamilySummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  /** Number of families whose sponsorship is fulfilled (global, filter-independent). */
  fulfilled_count: number;
  /** Every in-scope family, sponsored or not — zero means nothing has been reviewed yet (the season hasn't started). */
  in_scope_count: number;
  /** Families with no live claim (global, filter-independent) — zero with a nonzero in_scope_count means every family has a sponsor. */
  available_count: number;
  /** The available families still open to gift sponsorship, i.e. not locked to cash (global, filter-independent). */
  open_gift_count: number;
}

// ---------------------------------------------------------------------------
// Family Wish List (public page)
// ---------------------------------------------------------------------------

/** Mirrors PersonWishItem on the backend wish-list response. */
export interface PersonWishItem {
  /** Flat display ID (e.g. "3-2-1") — the person's hierarchical position. */
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  note: string | null;
  wishes: DonorWishSummary[];
}

/** Mirrors FamilyWishListResponse (family_name excluded for privacy). */
export interface FamilyWishListResponse {
  display_id: string;
  bio: string | null;
  /** Active family wish (size/color for the wish card); null when the family has none. */
  family_wish: DonorWishSummary | null;
  people: PersonWishItem[];
  claimed_by_current_user: boolean;
  claim_status: string | null;
  claim_id: number | null;
  /** Admin-set lock: shopping has started — cash sponsorships only. */
  cash_only: boolean;
}

// ---------------------------------------------------------------------------
// Packing Slips
// ---------------------------------------------------------------------------

/** Mirrors backend PackingSlipPersonItem (no family/contact/bio — volunteer-safe). */
export interface PackingSlipPersonItem {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  note: string | null;
  wishes: WishSummary[];
}

/** Mirrors backend PackingSlipItem. */
export interface PackingSlipItem {
  id: number;
  display_id: string;
  family_wish: string;
  people: PackingSlipPersonItem[];
}

// ---------------------------------------------------------------------------
// Person (detail)
// ---------------------------------------------------------------------------

/** Mirrors PersonDetail. */
export interface PersonDetail {
  id: number;
  family_id: number;
  display_id: string | null;
  given_name: string;
  role: PersonRole;
  age: number;
  note: string | null;
  created_at: string;
  deleted_at: string | null;
  wishes: WishSummary[];
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/**
 * Mirrors backend DeliverySlipItem. Unlike packing slips, this deliberately
 * carries family PII — the driver needs it to identify the household and
 * call if lost.
 */
export interface DeliverySlipItem {
  id: number;
  display_id: string;
  family_name: string;
  address: string;
  contact_name: string;
  phone_number: string;
  /** Free-text handoff method ("Pick-up"/"Delivery" are the common values); null when unset. */
  delivery_method: string | null;
}

/** Summary of a family assigned to a delivery person (returned by /api/delivery/families). */
export interface DeliveryFamilySummary {
  id: number;
  display_id: string;
  family_name: string;
  address: string;
  phone_number: string;
  contact_name: string;
  /** Free-text handoff method ("Pick-up"/"Delivery" are the common values); null when unset. */
  delivery_method: string | null;
  person_count: number;
}

// ---------------------------------------------------------------------------
// Purchaser
// ---------------------------------------------------------------------------

/** Mirrors PurchaserWishSummary — wish with person/family context for purchaser views. */
export interface PurchaserWishSummary {
  id: number;
  /** Presentational id (flat form, e.g. "3-2-1A", "2-3-F"); null when not enumerated. */
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  /** Null for family wishes (no person). */
  person_id: number | null;
  /** Null for family wishes (no person). */
  person_given_name: string | null;
  /** Null for family wishes (no person). */
  person_role: PersonRole | null;
  /** Null for family wishes (no person). */
  person_age: number | null;
  /** Null for family wishes (no person). */
  person_note: string | null;
  family_id: number;
  /** Presentational hierarchical position (e.g. "3-2-1"-style, family form "2-3"); "0" when not enumerated. */
  family_display_id: string;
  /** Null when the owner family has no bio (or doesn't exist). */
  family_bio: string | null;
  /** Null when the owner family doesn't exist. */
  family_cash_only: boolean | null;
  /** Gates the public wishlist link — only fully approved families are publicly viewable. */
  wish_approval_status: WishApprovalStatus | null;
  /** Null when the owner family has no referrer (or it is soft-deleted). */
  referrer_pickup_window: string | null;
  assigned_to_id: number | null;
  /** Date-only ISO ("YYYY-MM-DD") — a Pacific calendar day, no time. */
  purchased_at: string | null;
  purchased_where: string | null;
  /** Date-only ISO ("YYYY-MM-DD"). */
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
  created_at: string | null;
}

/** Partial update for a wish by a purchaser — only purchaser_note and received_at. */
export interface PurchaserWishUpdate {
  purchaser_note?: string | null;
  received_at?: string | null;
}

/** Mirrors WishCardPerson (no family PII). */
export interface WishCardPerson {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  wishes: WishCardWish[];
}

/**
 * Mirrors WishCardFamily — one family block on a wish-card sheet (no
 * family PII). A family appears iff ≥1 of its wishes is assigned; the
 * ``family_wish`` is set iff the family wish itself is.
 */
export interface WishCardFamily {
  display_id: string;
  family_wish: WishCardWish | null;
  people: WishCardPerson[];
}

// ---------------------------------------------------------------------------
// Donor / Claims
// ---------------------------------------------------------------------------

/** Payload for open donor self-registration. */
export interface DonorSelfRegisterPayload {
  display_name: string;
  email: string;
  password: string;
}

/** Response when a donor self-registers. */
export interface DonorSelfRegisterResponse {
  user: User;
}

/** Claim status — derived from fulfilled_at. */
export type ClaimStatus = "active" | "fulfilled";

/** Derive claim status from fulfilled_at timestamp. */
export function getClaimStatus(fulfilled_at: string | null): ClaimStatus {
  return fulfilled_at != null ? "fulfilled" : "active";
}

/** What the donor is committing to. */
export type CommitmentType = "gifts" | "cash";

/** Payment status of a claim — mirrors backend ClaimPaymentStatus enum. */
export type ClaimPaymentStatus = "pending" | "paid";

/** Minimal family info embedded in claim/cart responses (deliberately PII-free). */
export interface ClaimFamilyInfo {
  id: number;
  display_id: string;
  bio: string | null;
  person_count: number;
  min_age: number | null;
  max_age: number | null;
  /** True when the family has been soft-deleted — the claim stays readable for audit. */
  deleted: boolean;
}

/**
 * A claim in the cash payment flow: a cash commitment that hasn't been
 * marked paid yet (the "Awaiting payment" state).
 */
export function isPendingCash(claim: { commitment_type: CommitmentType; payment_status: ClaimPaymentStatus }): boolean {
  return claim.commitment_type === "cash" && claim.payment_status === "pending";
}

/**
 * Whether a sponsorship may be offered for fulfillment — the two surfaces
 * that fulfill (the admin sponsorships list and the claim page's actions
 * menu) share this so they can't drift.
 *
 * Both disqualifiers are server-side: `POST /api/donor/claims/{id}/fulfill`
 * 400s an already-fulfilled claim, and 404s a claim whose family was deleted
 * out from under it (the family lookup is its last step). A cancelled row
 * isn't a caller's concern — those surfaces render their own action instead.
 *
 * Ownership is irrelevant: the endpoint is admin-only and owner-blind.
 */
export function isFulfillable(claim: { fulfilled_at: string | null; family: ClaimFamilyInfo }): boolean {
  return claim.fulfilled_at == null && !claim.family.deleted;
}

/**
 * Why a sponsorship can't be fulfilled *yet* (`undefined` = it can be).
 *
 * The server rejects an unpaid cash fulfillment ("Cash sponsorships must be
 * paid before fulfillment"), so the caller blocks the action with this reason
 * instead of letting the request round-trip to a 400. Mirrors
 * {@link isFulfillable}: that one decides whether the action exists at all.
 */
export function fulfillBlockedReason(claim: { commitment_type: CommitmentType; paid_at: string | null }): string | undefined {
  return claim.commitment_type === "cash" && claim.paid_at == null ? "Record the payment before fulfilling a cash sponsorship" : undefined;
}

/** Compact claim for list views. */
export interface FamilyClaimSummary {
  id: number;
  family: ClaimFamilyInfo;
  commitment_type: CommitmentType;
  payment_status: ClaimPaymentStatus;
  notes: string | null;
  created_at: string;
  fulfilled_at: string | null;
  paid_at: string | null;
  /** Derived: created_at + 48h for pending cash claims; null otherwise. May be in the past while the claim is still pending (hourly-sweep lag) — render such items as expired. */
  payment_expires_at: string | null;
  zeffy_payment_id: string | null;
  includes_groceries: boolean;
  email_error?: string;
}

/** Full claim detail with wish list. */
export interface FamilyClaimDetail {
  id: number;
  family: ClaimFamilyInfo;
  commitment_type: CommitmentType;
  payment_status: ClaimPaymentStatus;
  notes: string | null;
  created_at: string;
  fulfilled_at: string | null;
  paid_at: string | null;
  /** Derived: created_at + 48h for pending cash claims; null otherwise. */
  payment_expires_at: string | null;
  zeffy_payment_id: string | null;
  includes_groceries: boolean;
  donor_user_id: number;
  donor_display_name: string;
  /** The family's family wish — part of the claim. Null if none exists. */
  family_wish: DonorWishSummary | null;
  people: PersonWishItem[];
}

/** Claim row for the admin sponsorships view (active or cancelled). */
export interface AdminClaim extends FamilyClaimSummary {
  /** Donor's display name — the primary identifier in the admin list. */
  donor_display_name: string;
  donor_email: string;
  /** Family name — admin-only field; the claim's FamilyInfo is deliberately PII-free. */
  family_name: string;
  /** Soft-delete timestamp; null while the sponsorship is active. */
  deleted_at: string | null;
}

/** Query params for the admin sponsorships list. */
export interface AdminClaimsListParams extends AdminListParams {
  /**
   * Lifecycle state to narrow to; omitted (the default) means all. The three
   * are mutually exclusive and follow the Status column's precedence, so a
   * sponsorship fulfilled and then cancelled is only "cancelled".
   *
   * "active" means committed and not yet done — an unpaid cash sponsorship
   * included, since the payment window is a refinement the Status cell renders
   * inside active rather than a state of its own. It is no longer
   * "not soft-deleted": fulfilled rows are their own state.
   */
  status?: "active" | "fulfilled" | "cancelled";
  /** Donor name, email or family name. */
  search?: string;
}

/** Envelope for the admin sponsorships list. */
export interface AdminClaimsResponse {
  claims: AdminClaim[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** A donor with at least one active (non-deleted) claim — dropdown option for sponsor filters. */
export interface AdminClaimSponsor {
  user_id: number;
  display_name: string;
  email: string;
}

/** Envelope for the admin claim-sponsors list. */
export interface AdminClaimSponsorListResponse {
  sponsors: AdminClaimSponsor[];
}

// ---------------------------------------------------------------------------
// Admin thank-you emails (fulfilled sponsors + general-donation donors)
// ---------------------------------------------------------------------------

/** One donor on the thank-you list (one row per donor email). */
export interface ThankYouDonor {
  email: string;
  /** The donor account's display name, or the newest general-donation buyer name. */
  display_name: string | null;
  /** claims = fulfilled sponsorships, general = general donations, both = has both sides. */
  source: "claims" | "general" | "both";
  // Fulfilled-sponsorship side (zeros while the donor has none).
  claim_count: number;
  /** Sponsored family names, in fulfillment order. */
  claim_family_names: string[];
  latest_fulfilled_at: string | null;
  // General-donation side (zeros while the donor has none).
  general_payment_count: number;
  general_total_cents: number;
  latest_donation_at: string | null;
  /** Newest of the two side dates — non-null for every listable donor. */
  latest_activity_at: string | null;
  /** Null until the admin marks the donor thanked (manual or via send). */
  thanked_at: string | null;
  thanked_by_name: string | null;
}

/** Envelope for the thank-you donor list. */
export interface ThankYouDonorsResponse {
  donors: ThankYouDonor[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** Result of marking a donor thanked / clearing the mark. */
export interface ThankYouThankedResponse {
  email: string;
  thanked_at: string | null;
}

// ---------------------------------------------------------------------------
// Donor cart (cash sponsorship checkout)
// ---------------------------------------------------------------------------

/** One committed (in-progress) pending cash claim in the donor's cart. */
export interface DonorCartItem {
  claim_id: number;
  family: ClaimFamilyInfo;
  includes_groceries: boolean;
  line_total_usd: number;
  /** Derived: created_at + 48h. May be in the past while the claim is still pending (hourly-sweep lag) — render as expired. */
  payment_expires_at: string | null;
}

/** The server half of the cart page — merged with the local uncommitted items. */
export interface DonorCart {
  items: DonorCartItem[];
  item_count: number;
  total_usd: number;
  /**
   * Live per-claim prices from the server (config, env-overridable). The cart
   * prices its local (uncommitted) lines from these — not from build-time
   * constants — so an overridden price (e.g. a live $1 test donation) shows
   * in the UI instead of the stale default.
   */
  cash_claim_amount_usd: number;
  cash_claim_groceries_amount_usd: number;
  /** Earliest expiry across committed items; null when there are none. */
  payment_expires_at: string | null;
  /** Set when the window's "please pay" nudge has a failed send and no successful one. */
  email_error: string | null;
}

/** One uncommitted cart item submitted at checkout. */
export interface CartCheckoutItem {
  family_id: number;
  includes_groceries: boolean;
}

/** POST /api/donor/cart/checkout result. */
export interface CartCheckoutResult {
  /** The Zeffy form URL with the donor email pre-filled (percent-encoded) — the amount can't be pre-filled (Zeffy forms don't accept an amount URL parameter); the donor enters the total by hand per the cart page's instructions. */
  zeffy_url: string;
  /** The claim ids just committed — their families drop out of the local cart. */
  claim_ids: number[];
}

/** POST /api/donor/cart/confirm result (dollars, int). */
export interface CartConfirmResult {
  status: "pending" | "mismatch" | "paid";
  expected_usd?: number;
  found_usd?: number;
  claims?: FamilyClaimSummary[];
}

// ---------------------------------------------------------------------------
// Admin — Zeffy payment reconciliation
// ---------------------------------------------------------------------------

/** One mirrored Zeffy payment on the dedicated campaign, enriched with local match state. */
export interface ZeffyPayment {
  id: string;
  created_at: string;
  amount_cents: number;
  currency: string;
  buyer_name: string | null;
  buyer_email: string | null;
  receipt_url: string | null;
  /** The live claims storing this payment id (matched payments list them). */
  claim_ids: number[];
  matched: boolean;
  /** The admin's "no action needed" acknowledgment (null = still waiting). */
  seen_at: string | null;
  /** "none" | "partial" | "full" (Zeffy's refund_status enum) — refreshed by the match endpoint and the sync walk's newest known row. */
  refund_status: string;
}

/** Standard admin page envelope — the local mirror table is the source (webhook, hourly sync, and Sync now keep it fresh). */
export interface ZeffyPaymentsResponse {
  payments: ZeffyPayment[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/** GET /api/admin/zeffy/unmatched-summary — the admin dashboard banner. */
export interface ZeffyUnmatchedSummary {
  count: number;
  oldest_created_at: string | null;
}

/** POST /api/admin/zeffy/sync result. */
export interface ZeffySyncResult {
  new_count: number;
  updated_count: number;
}

/** POST/DELETE /api/admin/zeffy/payments/{id}/seen result. */
export interface ZeffySeenResult {
  payment_id: string;
  seen_at: string | null;
}

/** One active unpaid cash claim in the match-modal payload. */
export interface ZeffyPendingClaimItem {
  claim_id: number;
  family: ClaimFamilyInfo;
  includes_groceries: boolean;
  line_total_usd: number;
  payment_expires_at: string | null;
}

/** Unpaid cash claims grouped by donor (match-modal data). */
export interface ZeffyPendingDonorGroup {
  donor_id: number;
  donor_email: string;
  donor_display_name: string | null;
  item_count: number;
  total_usd: number;
  claims: ZeffyPendingClaimItem[];
}

export interface ZeffyPendingClaimsResponse {
  donors: ZeffyPendingDonorGroup[];
}

/** POST /api/admin/zeffy/payments/{id}/match result. */
export interface ZeffyMatchResult {
  payment_id: string;
  claims: FamilyClaimSummary[];
}

/** POST /api/admin/zeffy/payments/{id}/unmatch result (the claims reverted to pending). */
export interface ZeffyUnmatchResult {
  payment_id: string;
  claim_ids: number[];
}

/** Body for creating a family claim. */
export interface FamilyClaimCreate {
  commitment_type: CommitmentType;
}

/** Non-admin partial update for a claim. */
export interface FamilyClaimUpdate {
  commitment_type?: CommitmentType | null;
  notes?: string | null;
}

// ---------------------------------------------------------------------------
// Deadlines
// ---------------------------------------------------------------------------

/** Mirrors backend DeadlineType enum. The set of types is defined in code; admins create rows, not types. */
export type DeadlineType = "family_info" | "referrer_review" | "gift_dropoff";

/** Mirrors backend DeadlineMode enum. */
export type DeadlineMode = "display" | "enforced";

/** Mirrors backend DeadlineItem — one deadline row (shared public/admin shape). */
export interface Deadline {
  id: number;
  type: DeadlineType;
  label: string;
  /** Date-only ISO (YYYY-MM-DD), or null for an inert undated row. */
  due_date: string | null;
  mode: DeadlineMode;
  created_at: string;
}

/** Payload for admin creating a deadline row. Due date may be omitted/null (undated rows are inert). */
export interface DeadlineCreate {
  type: DeadlineType;
  label: string;
  due_date?: string | null;
  mode: DeadlineMode;
}

/** Partial update for a deadline row. Omitted fields are no-ops; `""` clears `due_date`. */
export interface DeadlineUpdate {
  label?: string;
  due_date?: string | null;
  mode?: DeadlineMode;
}
