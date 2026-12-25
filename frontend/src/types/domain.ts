/** Domain entities derived from backend/app/schemas.py. A name follows the consuming view, not
 * always the schema's (CartResponse → DonorCart, UserDetail → User, PersonCreate+Update → PersonPayload).
 *
 * Conventions: dates are date-only ISO ("YYYY-MM-DD", Pacific calendar day) unless they carry a
 * time; column-filtered list responses omit unrequested keys, so filtered fields can be undefined
 * as well as null; person fields on wish rows are null for family wishes.
 */

import type { AdminListParams } from "./api";

// User / Auth

export type UserRole = "admin" | "referrer" | "family" | "purchaser" | "delivery" | "donor";

export interface User {
  id: number;
  email: string;
  role: UserRole;
  display_name: string;
  referrer_id: number | null;
  family_id: number | null;
  created_at: string;
}

// Admin — Users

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

export interface UserPasswordReset {
  password: string;
}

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

// Referrer

export type ReferrerApprovalStatus = "pending" | "approved" | "rejected";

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
  /** Only /api/referrer/me populates it. */
  invite_count: number | null;
  /** Populated only by admin endpoints. */
  email: string | null;
}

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

/** Plus a soft send-failure note — a blocked send still re-armed the invite, so the expiry may have moved. */
export interface ReferrerInviteRemindResponse extends ReferrerInviteSummary {
  email_error: string | null;
}

// Family

export type FamilyVerificationStatus = "pending" | "verified" | "rejected";

export type DeliveryMethod = "pickup" | "delivery" | "other";

export type DeliveryTime = "morning" | "afternoon" | "evening";

/** Derived server-side from the lock + pending review request, in place of the raw lock level. */
export type WishApprovalStatus = "entering_wishes" | "waiting_referrer" | "waiting_admin" | "fully_approved";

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
  cash_only?: boolean;
  referrer_notes: string | null;
  /** Handoff method; admin-set. */
  delivery_method?: DeliveryMethod | null;
  /** Delivery schedule; admin-set, populated only by admin endpoints. */
  delivery_date?: string | null;
  delivery_time?: DeliveryTime | null;
  /** Hand-off timestamp; admin- and delivery-set, populated only by those endpoints. */
  handed_off_at?: string | null;
  /** Populated only by admin endpoints. */
  contact_email: string | null;
  // Claim info for admin families table
  claim_status: string | null;
  claim_commitment_type: string | null;
  claim_donor_name: string | null;
  claim_id: number | null;
}

export interface FamilyBatchAssignDelivery {
  family_ids: number[];
  /** 0 = unassign (backend clear-FK sentinel). */
  delivery_user_id: number;
}

export interface FamilyBatchSetDeliveryMethod {
  family_ids: number[];
  /** `null` clears the method on every selected family. */
  delivery_method: DeliveryMethod | null;
}

export interface FamilyBatchSetDeliverySchedule {
  family_ids: number[];
  /** `null` clears the date on every selected family. */
  delivery_date: string | null;
  /** `null` clears the time on every selected family. */
  delivery_time: DeliveryTime | null;
}

export interface FamilyBatchSetHandedOff {
  family_ids: number[];
  /** ISO datetime stamped on every selected family; `null` clears it. */
  handed_off_at: string | null;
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
  /** Hand-off timestamp — gates the thank-you photos card; null until the family's gifts have been handed off. */
  handed_off_at: string | null;
}

export interface ReferrerPayload {
  name?: string;
  phone_number?: string;
  family_limit?: number;
  /** Referrers can see but not change this. */
  pickup_window?: string | null;
  deleted_at?: string | null;
}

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
  /** Admin-only: handoff method. */
  delivery_method?: DeliveryMethod | null;
  /** Admin-only: delivery schedule. */
  delivery_date?: string | null;
  delivery_time?: DeliveryTime | null;
  /** Admin-only: hand-off timestamp. */
  handed_off_at?: string | null;
}

export interface FamilySelfPayload {
  family_name?: string;
  bio?: string | null;
  address?: string;
  phone_number?: string;
  family_wish?: string;
  contact_name?: string;
}

/** `family` has no person. */
export type WishType = "adult" | "practical" | "fun" | "family";

export const WISH_TYPE = {
  adult: "adult" as const,
  practical: "practical" as const,
  fun: "fun" as const,
  family: "family" as const,
};

export function wishTypeLabel(type: WishType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export interface WishSummary {
  id: number;
  /** Owner display_id + type suffix (e.g. "1-1-1A"); null on public/donor views. */
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  assigned_to_id: number | null;
  purchased_at: string | null;
  purchased_where: string | null;
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
}

export interface DonorWishSummary {
  id: number;
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
}

export interface WishCardWish extends DonorWishSummary {
  purchased_where: string | null;
  purchaser_note: string | null;
  /** When the card was last marked printed (sheet-page print tracking; not printed on the card). */
  printed_at: string | null;
}

export interface WishSponsorship {
  claim_id: number;
  commitment_type: CommitmentType;
}

/** Wish with person/family/assignee context for the admin list. */
export interface WishListSummary {
  id: number;
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  person_id: number | null;
  person_given_name: string | null;
  person_role: PersonRole | null;
  person_age: number | null;
  person_note: string | null;
  family_id: number;
  family_name: string | null;
  family_contact_name: string | null;
  family_phone_number: string | null;
  family_address: string | null;
  family_verification_status: FamilyVerificationStatus | null;
  family_bio: string | null;
  family_referrer_notes: string | null;
  family_cash_only: boolean | null;
  family_sponsored: WishSponsorship | null;
  family_wish_approval_status: WishApprovalStatus | null;
  referrer_name: string | null;
  referrer_phone_number: string | null;
  referrer_pickup_window: string | null;
  assigned_to_id: number | null;
  assigned_to_name: string | null;
  purchased_at: string | null;
  purchased_where: string | null;
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
  created_at: string | null;
}

export interface WishPurchaseMark {
  /** Omitted/null → server default; "" clears. */
  purchased_at?: string | null;
  purchased_where?: string | null;
  purchaser_note?: string | null;
  received_at?: string | null;
}

/** Admin mark-purchased — ``assign_to_self`` also hands the wish to the caller. */
export interface AdminWishPurchaseMark extends WishPurchaseMark {
  assign_to_self?: boolean;
}

export interface WishBatchAssign {
  wish_ids: number[];
  /** 0 = unassign (backend clear-FK sentinel). */
  assigned_to_id: number;
}

export interface WishBatchMarkPurchased {
  wish_ids: number[];
  /** Omitted/null → server default; "" clears. */
  purchased_at?: string | null;
  purchased_where?: string | null;
  received_at?: string | null;
}

/** Admin batch mark-purchased — ``assign_to_self`` also hands someone else's selected wishes to the caller. */
export interface AdminWishBatchMarkPurchased extends WishBatchMarkPurchased {
  assign_to_self?: boolean;
}

/** Received date only — a gift can arrive without a recorded purchase. */
export interface WishBatchReceivedMark {
  wish_ids: number[];
  /** Omitted/null → server default; "" clears. */
  received_at?: string | null;
}

export interface WishBatchPrintMark {
  wish_ids: number[];
}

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

export interface WishDetail extends WishSummary {
  person_id: number | null;
  person_given_name: string | null;
  person_family_name: string | null;
}

export interface WishCreate {
  type: WishType;
  description: string;
  size?: string | null;
  color?: string | null;
}

/** Display order; stored lowercase. */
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

export type PersonRole = (typeof PERSON_ROLES)[number];

export function personRoleLabel(role: PersonRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** All fields optional (create + update); the backend enforces required fields on create. */
export interface PersonPayload {
  family_id?: number;
  given_name?: string;
  role?: PersonRole;
  age?: number;
  wishes?: WishCreate[];
  note?: string | null;
  deleted_at?: string | null;
}

// Referrer Invite

export interface ReferrerInviteCreatePayload {
  family_limit: number;
  email?: string | null;
  email_message?: string | null;
}

export interface ReferrerInviteResponse {
  code: string;
  family_limit: number;
  locked_email: string | null;
  expires_at: string;
  created_at: string;
  email_error: string | null;
}

export interface ReferrerSelfRegisterPayload {
  code: string;
  name: string;
  email: string;
  phone_number: string;
  password: string;
}

export interface ReferrerSelfRegisterResponse {
  user: User;
  referrer: ReferrerSummary;
}

// Family Invite / Self-Registration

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

export interface ReferrerFamilyInviteResponse {
  message: string;
}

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

// Sent Emails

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

export type EmailStatus = "sent" | "failed" | "reset";

export type EmailTemplateAudience = "referrer" | "family" | "donor" | "account" | "staff";

// Email Campaigns (admin batch email)

export type EmailCampaignStatus = "draft" | "pending" | "sending" | "completed" | "canceled";

export type CampaignRecipientSource = "role" | "segment" | "manual";

export type CampaignRecipientStatus = "pending" | "sent" | "failed" | "canceled";

export type RecipientSegment = "families_not_submitted_for_review" | "referrers_families_not_submitted" | "donors_unfulfilled_gift_claims";

export interface EmailCampaignSummary {
  id: number;
  subject: string;
  roles: UserRole[];
  segments: RecipientSegment[];
  status: EmailCampaignStatus;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  pending_count: number;
  canceled_count: number;
  created_at: string;
  completed_at: string | null;
  /** Null = send ASAP; on a draft, the intended send time. */
  scheduled_for: string | null;
  sender_name: string | null;
}

export interface EmailCampaignDetail extends EmailCampaignSummary {
  message: string;
  extra_emails: string[];
}

export interface EmailCampaignRecipientSummary {
  id: number;
  email: string;
  source: CampaignRecipientSource;
  status: CampaignRecipientStatus;
  failure_reason: string | null;
  sent_at: string | null;
  user_display_name: string | null;
}

export interface EmailCampaignDetailResponse {
  campaign: EmailCampaignDetail;
  recipients: EmailCampaignRecipientSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface AdminCampaignCreatePayload {
  roles: UserRole[];
  segments: RecipientSegment[];
  extra_emails: string[];
  /** Blank ("") → server default subject. */
  subject: string | null;
  /** Plain text, never HTML. */
  message: string;
  save_as_draft?: boolean;
  /** Must be in the future; null = send ASAP. */
  scheduled_for?: string | null;
}

/** Partial update; "" clears scheduled_for (send ASAP). */
export interface AdminCampaignUpdatePayload {
  subject?: string | null;
  message?: string | null;
  roles?: UserRole[];
  segments?: RecipientSegment[];
  extra_emails?: string[];
  scheduled_for?: string | null;
}

export interface EmailCampaignPreview {
  total: number;
  by_role: Partial<Record<UserRole, number>>;
  by_segment: Partial<Record<RecipientSegment, number>>;
  manual: number;
}

export interface ReferrerInviteEmailItem {
  id: number;
  recipient_email: string;
  status: EmailStatus;
  failure_reason: string | null;
  sent_at: string;
}

export interface SentEmailSummary {
  id: number;
  recipient_email: string;
  /** Only custom-message rows carry a subject. */
  subject?: string | null;
  kind: EmailKind;
  status: EmailStatus;
  failure_reason: string | null;
  sent_at: string;
  sender_name: string | null;
}

/** Adds the saved envelope and body (body null for non-custom rows and rows logged before body recording). */
export interface SentEmailDetail extends SentEmailSummary {
  body_html: string | null;
  cc_emails: string[];
  bcc_emails: string[];
  include_unsubscribe_link: boolean;
  /** Gallery keys for rows with no saved body; empty for custom messages/campaigns. */
  template_keys: string[];
}

export interface SenderInfo {
  from_name: string;
  from_email: string;
}

/** `html` is the finished email document (header + footer included) — render it as-is. */
export interface EmailTemplateExample {
  key: string;
  label: string;
  kind: EmailKind;
  audience: EmailTemplateAudience;
  trigger: string;
  subject: string;
  include_unsubscribe_link: boolean;
  html: string;
  notes: string | null;
}

export interface EmailTemplateListResponse {
  /** Pre-sorted into audience groups — render in payload order. */
  templates: EmailTemplateExample[];
}

export interface ReceivedEmailSummary {
  id: number;
  from_email: string;
  from_name: string | null;
  subject?: string | null;
  received_at: string;
  read_at: string | null;
  replied_at: string | null;
}

export interface ReceivedEmailDetail extends ReceivedEmailSummary {
  to_email: string;
  text_body: string | null;
  replied_sent_email_id: number | null;
}

export interface AdminReplyEmailPayload {
  /** Blank ("") → server default "Re: <original>". */
  subject: string | null;
  message: string;
}

export interface AdminSendEmailPayload {
  recipient_email: string;
  /** Blank ("") → server default subject. */
  subject: string | null;
  message: string;
  cc_emails: string[];
  bcc_emails: string[];
}

export interface AdminSendEmailResult {
  sent: boolean;
  reason: "unsubscribed" | "invalid_address" | "smtp_error" | null;
  /** Which addresses matched, so the admin can fix them and retry. */
  unsubscribed_emails: string[];
  invalid_emails: { part: "to" | "cc" | "bcc"; address: string }[];
}

export interface EmailPreferenceSummary {
  email: string;
  unsubscribed_at: string;
}

// Email images (the admin picture library)

export interface EmailImage {
  id: number;
  /** The unguessable key in the public URL — not the id. */
  url_token: string;
  label: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  created_by_name: string | null;
  /** Set on family thank-you uploads (null for admin library pictures). */
  family_id: number | null;
  family_name: string | null;
  /** Family uploads only: consent to forward privately to the sponsor/donor. */
  donor_consent: boolean;
  /** Family uploads only: separate opt-in for public use. */
  public_consent: boolean;
}

export interface FamilyThankYouPhoto {
  id: number;
  url_token: string;
  label: string;
  donor_consent: boolean;
  public_consent: boolean;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

export interface FamilyThankYouPhotoListResponse {
  photos: FamilyThankYouPhoto[];
}

export interface FamilyThankYouPhotoCreatePayload {
  /** Required: permission to forward privately to the sponsor/donor. */
  donor_consent: boolean;
  /** Separate opt-in for public use (website, social media, fundraising). */
  public_consent?: boolean;
  /** Base64 (no data-URI prefix) — the app has no multipart support. */
  data_base64: string;
}

/** The family's one thank-you note for their sponsor/donor. */
export interface FamilyThankYouNoteResponse {
  note: string | null;
}

export interface EmailImageListResponse {
  images: EmailImage[];
}

export interface EmailImageCreatePayload {
  label: string;
  /** Base64 (no data-URI prefix) — the app has no multipart support. */
  data_base64: string;
}

export interface EmailImageUpdatePayload {
  label?: string;
}

export interface EmailPreferenceListResponse {
  preferences: EmailPreferenceSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

// Public Families (donor browse)

export interface PublicFamilySummary {
  id: number;
  display_id: string;
  bio: string | null;
  person_count: number;
  min_age: number | null;
  max_age: number | null;
  cash_only: boolean;
  /** Sponsored families: "active" / "pending" / "fulfilled"; null when available. */
  claim_status: string | null;
}

export interface PublicFamilyListResponse {
  families: PublicFamilySummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  /** End-of-season banner counts, global and filter-independent: `available_count` is the
   * in-scope families with no live claim; `open_gift_count` the available ones not cash-locked. */
  fulfilled_count: number;
  in_scope_count: number;
  available_count: number;
  open_gift_count: number;
}

// Family Wish List (public page)

export interface PersonWishItem {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  note: string | null;
  wishes: DonorWishSummary[];
}

export interface FamilyWishListResponse {
  display_id: string;
  bio: string | null;
  family_wish: DonorWishSummary | null;
  people: PersonWishItem[];
  claimed_by_current_user: boolean;
  claim_status: string | null;
  claim_id: number | null;
  cash_only: boolean;
}

// Packing Slips

/** Volunteer-safe: no family/contact/bio. */
export interface PackingSlipPersonItem {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  note: string | null;
  wishes: WishSummary[];
}

export interface PackingSlipItem {
  id: number;
  display_id: string;
  family_wish: string;
  people: PackingSlipPersonItem[];
}

// Person (detail)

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

// Delivery

/** Deliberately carries family PII — the driver needs it. */
export interface DeliverySlipItem {
  id: number;
  display_id: string;
  family_name: string;
  address: string;
  contact_name: string;
  phone_number: string;
  delivery_method: DeliveryMethod | null;
  delivery_date: string | null;
  delivery_time: DeliveryTime | null;
  gift_count: number;
}

export interface DeliveryFamilySummary {
  id: number;
  display_id: string;
  family_name: string;
  address: string;
  phone_number: string;
  contact_name: string;
  delivery_method: DeliveryMethod | null;
  delivery_date: string | null;
  delivery_time: DeliveryTime | null;
  handed_off_at: string | null;
  person_count: number;
  gift_count: number;
}

// Purchaser

export interface PurchaserWishSummary {
  id: number;
  display_id: string | null;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  person_id: number | null;
  person_given_name: string | null;
  person_role: PersonRole | null;
  person_age: number | null;
  person_note: string | null;
  family_id: number;
  family_display_id: string;
  family_bio: string | null;
  family_cash_only: boolean | null;
  /** Gates the public wishlist link — only fully approved families are viewable. */
  wish_approval_status: WishApprovalStatus | null;
  referrer_pickup_window: string | null;
  assigned_to_id: number | null;
  purchased_at: string | null;
  purchased_where: string | null;
  received_at: string | null;
  purchaser_note: string | null;
  printed_at: string | null;
  created_at: string | null;
}

export interface PurchaserWishUpdate {
  purchaser_note?: string | null;
  received_at?: string | null;
}

export interface WishCardPerson {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  wishes: WishCardWish[];
}

/** A family appears iff ≥1 of its wishes is in the sheet's set — by default the ones assigned to
 * the viewer; `family_wish` iff the family wish itself is. */
export interface WishCardFamily {
  display_id: string;
  family_wish: WishCardWish | null;
  people: WishCardPerson[];
}

// Donor / Claims

export interface DonorSelfRegisterPayload {
  display_name: string;
  email: string;
  password: string;
}

export interface DonorSelfRegisterResponse {
  user: User;
}

export type ClaimStatus = "active" | "fulfilled";

export function getClaimStatus(fulfilled_at: string | null): ClaimStatus {
  return fulfilled_at != null ? "fulfilled" : "active";
}

export type CommitmentType = "gifts" | "cash";

export type ClaimPaymentStatus = "pending" | "paid";

/** Deliberately PII-free. */
export interface ClaimFamilyInfo {
  id: number;
  display_id: string;
  bio: string | null;
  person_count: number;
  min_age: number | null;
  max_age: number | null;
  deleted: boolean;
}

export function isPendingCash(claim: { commitment_type: CommitmentType; payment_status: ClaimPaymentStatus }): boolean {
  return claim.commitment_type === "cash" && claim.payment_status === "pending";
}

/** Shared by both fulfillment surfaces so they can't drift. Server re-checks: fulfilled → 400, deleted family → 404. */
export function isFulfillable(claim: { fulfilled_at: string | null; family: ClaimFamilyInfo }): boolean {
  return claim.fulfilled_at == null && !claim.family.deleted;
}

/** Why fulfillment is blocked *yet* (`undefined` = it isn't) — the server 400s an unpaid cash fulfillment otherwise. */
export function fulfillBlockedReason(claim: { commitment_type: CommitmentType; paid_at: string | null }): string | undefined {
  return claim.commitment_type === "cash" && claim.paid_at == null ? "Record the payment before fulfilling a cash sponsorship" : undefined;
}

export interface FamilyClaimSummary {
  id: number;
  family: ClaimFamilyInfo;
  commitment_type: CommitmentType;
  payment_status: ClaimPaymentStatus;
  notes: string | null;
  created_at: string;
  fulfilled_at: string | null;
  paid_at: string | null;
  /** created_at + 48h for pending cash claims; may be in the past while still pending (sweep lag) — render as expired. */
  payment_expires_at: string | null;
  zeffy_payment_id: string | null;
  includes_groceries: boolean;
  email_error?: string;
}

export interface FamilyClaimDetail {
  id: number;
  family: ClaimFamilyInfo;
  commitment_type: CommitmentType;
  payment_status: ClaimPaymentStatus;
  notes: string | null;
  created_at: string;
  fulfilled_at: string | null;
  paid_at: string | null;
  payment_expires_at: string | null;
  zeffy_payment_id: string | null;
  includes_groceries: boolean;
  donor_user_id: number;
  donor_display_name: string;
  family_wish: DonorWishSummary | null;
  people: PersonWishItem[];
}

export interface AdminClaim extends FamilyClaimSummary {
  donor_user_id: number;
  donor_display_name: string;
  donor_email: string;
  family_name: string;
  deleted_at: string | null;
}

export interface AdminClaimsListParams extends AdminListParams {
  /** Display-ID prefix filter on the family's display ID, matched on segment boundaries. */
  display_id?: string;
  /** Substring filter on the family's name. */
  family_name?: string;
  /** Omitted = all. Mutually exclusive: a fulfilled-then-cancelled claim is "cancelled"; unpaid cash is still "active". */
  status?: "active" | "fulfilled" | "cancelled";
  search?: string;
}

export interface AdminClaimsResponse {
  claims: AdminClaim[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface AdminClaimSponsor {
  user_id: number;
  display_name: string;
  email: string;
}

export interface AdminClaimSponsorListResponse {
  sponsors: AdminClaimSponsor[];
}

// Admin thank-you emails (fulfilled sponsors + general-donation donors)

export interface ThankYouDonor {
  email: string;
  /** The account's display name, or the newest general-donation buyer name. */
  display_name: string | null;
  source: "claims" | "general" | "both";
  // Fulfilled-sponsorship side (zeros while the donor has none).
  claim_count: number;
  claim_family_names: string[];
  latest_fulfilled_at: string | null;
  // General-donation side (zeros while the donor has none).
  general_payment_count: number;
  general_total_cents: number;
  latest_donation_at: string | null;
  latest_activity_at: string | null;
  thanked_at: string | null;
  thanked_by_name: string | null;
}

// Admin family thank-you forwarding (families that shared a note or photos)

export interface FamilyThanksPhotoRef {
  id: number;
  url_token: string;
  created_at: string;
}

/** The family's current sponsor, for the forward's pre-filled recipient.
 *  Absent when the family has no active claim — those families still list and
 *  still forward; the admin supplies the address. */
export interface FamilyThanksSponsor {
  email: string;
  display_name: string | null;
}

export interface FamilyThanksItem {
  id: number;
  /** Public display ID — the forward's subject names the family with it. "0" when not enumerated. */
  display_id: string;
  family_name: string;
  /** The family's uploads, chronological — the forward inserts them in this order. */
  photos: FamilyThanksPhotoRef[];
  note: string | null;
  /** Newest upload, or the note's last edit. */
  latest_material_at: string | null;
  sponsor: FamilyThanksSponsor | null;
  forwarded_at: string | null;
  /** Never forwarded, or material newer than the forward. */
  pending: boolean;
}

export interface FamilyThanksListResponse {
  families: FamilyThanksItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface FamilyThanksForwardedResponse {
  family_id: number;
  forwarded_at: string | null;
}

/** The admin dashboard banner payload. */
export interface FamilyThanksUnforwardedSummary {
  count: number;
  newest_material_at: string | null;
}

export interface ThankYouDonorsResponse {
  donors: ThankYouDonor[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ThankYouThankedResponse {
  email: string;
  thanked_at: string | null;
}

// Donor cart (cash sponsorship checkout)

export interface DonorCartItem {
  claim_id: number;
  family: ClaimFamilyInfo;
  includes_groceries: boolean;
  line_total_usd: number;
  payment_expires_at: string | null;
}

/** The server half of the cart page — merged with the local uncommitted items. */
export interface DonorCart {
  items: DonorCartItem[];
  item_count: number;
  total_usd: number;
  /** Live server prices — price local cart lines from these, not build-time constants. */
  cash_claim_amount_usd: number;
  cash_claim_groceries_amount_usd: number;
  payment_expires_at: string | null;
  email_error: string | null;
}

export interface CartCheckoutItem {
  family_id: number;
  includes_groceries: boolean;
}

export interface CartCheckoutResult {
  /** Zeffy forms can't pre-fill an amount — the donor enters the total by hand. */
  zeffy_url: string;
  claim_ids: number[];
}

export interface CartConfirmResult {
  status: "pending" | "mismatch" | "paid";
  expected_usd?: number;
  found_usd?: number;
  claims?: FamilyClaimSummary[];
}

// Admin — Zeffy payment reconciliation

export interface ZeffyPayment {
  id: string;
  created_at: string;
  amount_cents: number;
  currency: string;
  buyer_name: string | null;
  buyer_email: string | null;
  receipt_url: string | null;
  claim_ids: number[];
  matched: boolean;
  seen_at: string | null;
  /** Zeffy's enum: "none" | "partial" | "full". */
  refund_status: string;
}

export interface ZeffyPaymentsResponse {
  payments: ZeffyPayment[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ZeffyUnmatchedSummary {
  count: number;
  oldest_created_at: string | null;
}

export interface ZeffySyncResult {
  new_count: number;
  updated_count: number;
}

export interface ZeffySeenResult {
  payment_id: string;
  seen_at: string | null;
}

export interface ZeffyPendingClaimItem {
  claim_id: number;
  family: ClaimFamilyInfo;
  includes_groceries: boolean;
  line_total_usd: number;
  payment_expires_at: string | null;
}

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

export interface ZeffyMatchResult {
  payment_id: string;
  claims: FamilyClaimSummary[];
}

export interface ZeffyUnmatchResult {
  payment_id: string;
  claim_ids: number[];
}

export interface FamilyClaimCreate {
  commitment_type: CommitmentType;
}

export interface FamilyClaimUpdate {
  commitment_type?: CommitmentType | null;
  notes?: string | null;
}

// Deadlines

export type DeadlineType = "family_info" | "referrer_review" | "gift_dropoff";

export type DeadlineMode = "display" | "enforced";

export interface Deadline {
  id: number;
  type: DeadlineType;
  label: string;
  /** Null = inert undated row. */
  due_date: string | null;
  mode: DeadlineMode;
  created_at: string;
}

export interface DeadlineCreate {
  type: DeadlineType;
  label: string;
  due_date?: string | null;
  mode: DeadlineMode;
}

/** `""` clears `due_date`. */
export interface DeadlineUpdate {
  label?: string;
  due_date?: string | null;
  mode?: DeadlineMode;
}
