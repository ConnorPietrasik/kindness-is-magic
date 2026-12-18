/**
 * Axios instance configured for cookie-based auth.
 *
 * - `withCredentials: true` sends HttpOnly cookies with every request.
 * - On 401, attempts a silent refresh via POST /api/auth/refresh.
 * - If refresh succeeds, all pending 401 requests are retried.
 * - If refresh fails, the interceptor rejects — the caller (AuthContext)
 *   sets user=null and React Router navigates to /login (no hard redirect).
 */

import type { AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import axios from "axios";
import type {
  AdminCampaignCreatePayload,
  AdminCampaignRecipientsListParams,
  AdminCampaignUpdatePayload,
  AdminClaimSponsorListResponse,
  AdminClaimsListParams,
  AdminClaimsResponse,
  AdminEmailsListParams,
  AdminFamiliesListParams,
  AdminPeopleListParams,
  AdminReceivedEmailsListParams,
  AdminReferrersListParams,
  AdminReplyEmailPayload,
  AdminSendEmailPayload,
  AdminSendEmailResult,
  AdminThankYouDonorsListParams,
  AdminUserCreate,
  AdminUsersListParams,
  AdminUserUpdate,
  AdminWishesListParams,
  AdminWishUpdate,
  AdminZeffyPaymentsParams,
  CartCheckoutItem,
  CartCheckoutResult,
  CartConfirmResult,
  CommitmentType,
  Deadline,
  DeadlineCreate,
  DeadlineListResponse,
  DeadlineUpdate,
  DeliveryFamilySummary,
  DeliverySlipItem,
  DonorCart,
  DonorCartItem,
  DonorSelfRegisterPayload,
  DonorSelfRegisterResponse,
  EmailCampaignDetailResponse,
  EmailCampaignPreview,
  EmailCampaignSummary,
  EmailImage,
  EmailImageCreatePayload,
  EmailImageListResponse,
  EmailImageUpdatePayload,
  EmailListResponse,
  EmailPreferenceListResponse,
  EmailTemplateListResponse,
  EmailUnsubscribesListParams,
  FamilyBatchAssignDelivery,
  FamilyClaimDetail,
  FamilyClaimSummary,
  FamilyClaimUpdate,
  FamilyDetail,
  FamilyDropdownItem,
  FamilyListResponse,
  FamilyPayload,
  FamilyReviewQueueItem,
  FamilySelfPayload,
  FamilySelfRegisterPayload,
  FamilySelfRegisterResponse,
  FamilySelfServiceDetail,
  FamilyWishListResponse,
  InviteListParams,
  InviteListResponse,
  PackingSlipItem,
  PaginationParams,
  PendingFamilySummary,
  PersonDetail,
  PersonListResponse,
  PersonPayload,
  PublicFamilyListResponse,
  PurchaserWishListResponse,
  PurchaserWishUpdate,
  ReceivedEmailDetail,
  ReceivedEmailListResponse,
  ReceivedReadResponse,
  ReceivedUnreadSummary,
  ReferrerDetail,
  ReferrerDropdownItem,
  ReferrerFamilyInviteResponse,
  ReferrerInviteCreatePayload,
  ReferrerInviteEmailItem,
  ReferrerInviteRemindResponse,
  ReferrerInviteResponse,
  ReferrerInviteSummary,
  ReferrerListResponse,
  ReferrerPayload,
  ReferrerSelfRegisterPayload,
  ReferrerSelfRegisterResponse,
  SenderInfo,
  SentEmailDetail,
  ThankYouDonorsResponse,
  ThankYouThankedResponse,
  User,
  UserDetail,
  UserDropdownItem,
  UserListResponse,
  UserPasswordReset,
  WishBatchAssign,
  WishBatchMarkPurchased,
  WishBatchPrintMark,
  WishBatchReceivedMark,
  WishCardFamily,
  WishDetail,
  WishListResponse,
  WishPurchaseMark,
  ZeffyMatchResult,
  ZeffyPaymentsResponse,
  ZeffyPendingClaimsResponse,
  ZeffySeenResult,
  ZeffySyncResult,
  ZeffyUnmatchedSummary,
  ZeffyUnmatchResult,
} from "../types";
import { normalizePayload } from "./utils";

const api: AxiosInstance = axios.create({
  baseURL: "",
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});

// ---------------------------------------------------------------------------
// Typed request helpers — auto-extract `res.data`
// ---------------------------------------------------------------------------

function apiGet<T>(url: string, params?: unknown): Promise<T> {
  if (params) return api.get<T>(url, { params }).then((res) => res.data);
  return api.get<T>(url).then((res) => res.data);
}

function apiPost<T>(url: string, data?: unknown): Promise<T> {
  if (data !== undefined) return api.post<T>(url, data).then((res) => res.data);
  return api.post<T>(url).then((res) => res.data);
}

function apiPatch<T>(url: string, data: unknown): Promise<T> {
  return api.patch<T>(url, data).then((res) => res.data);
}

function apiPut<T>(url: string, data: unknown): Promise<T> {
  return api.put<T>(url, data).then((res) => res.data);
}

function apiDelete<T = void>(url: string): Promise<T> {
  return api.delete<T>(url).then((res) => res.data);
}

// ---------------------------------------------------------------------------
// Token-refresh coordination (avoids thundering herd)
// ---------------------------------------------------------------------------
let refreshPromise: Promise<{ user: User }> | null = null;

async function refreshToken(): Promise<{ user: User }> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = api
    .post("/api/auth/refresh")
    .then((res) => res.data as { user: User })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

// Extend InternalAxiosRequestConfig to carry our _retry flag
interface ExtendedRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

// ---------------------------------------------------------------------------
// Response interceptor — retry on 401 after token refresh
// ---------------------------------------------------------------------------
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as ExtendedRequestConfig | undefined;

    // Only attempt refresh on 401, skip the refresh endpoint, the auth check,
    // and login. /api/auth/me is excluded here (not in fetchCurrentUser)
    // because a refresh failure on it would dispatch onFailedRefresh,
    // redirecting anonymous visitors on public pages to /login. fetchCurrentUser
    // handles its own refresh-and-retry and reports "logged out" (null) instead.
    // A 401 from /api/auth/login means bad credentials, not an expired session —
    // attempting a refresh would waste a rate-limited round trip and, on refresh
    // failure, dispatch onFailedRefresh (a spurious "session ended" on the
    // login screen).
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      originalRequest.url !== "/api/auth/refresh" &&
      originalRequest.url !== "/api/auth/me" &&
      originalRequest.url !== "/api/auth/login"
    ) {
      originalRequest._retry = true;

      try {
        await refreshToken();
        // Refresh succeeded — retry the original request
        return api(originalRequest);
      } catch {
        // Refresh failed — clear auth state and notify listeners
        setAuthQueryData(null);
        window.dispatchEvent(FAILED_REFRESH_EVENT);
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

/**
 * Set the auth query data. Called by the 401 interceptor when refresh fails
 * so AuthContext can clear its cached user and navigate to /login.
 *
 * AuthProvider registers the actual implementation via a ref. Until then,
 * this is a no-op (page load before AuthProvider mounts is unlikely in SPA).
 */
let _setAuthQueryData: ((data: null) => void) | null = null;
export function setAuthQueryData(data: null): void {
  _setAuthQueryData?.(data);
}
export function _registerSetAuthQueryData(fn: (data: null) => void): void {
  _setAuthQueryData = fn;
}

/**
 * Dispatched when the refresh-token flow fails (both access + refresh expired).
 * AuthContext listens for this to clear user and navigate to /login.
 */
const FAILED_REFRESH_EVENT = new CustomEvent("onFailedRefresh");

export function fetchCurrentUser(): Promise<User | null> {
  return api
    .get("/api/auth/me")
    .then((res) => res.data as User)
    .catch((err) => {
      if (err?.response?.status !== 401) throw err;
      // A 401 here only means the access token is expired/invalid — a valid
      // refresh token may still exist. The response interceptor skips /me, so
      // attempt the silent refresh (deduped with in-flight refreshes) and
      // retry once. If the refresh also fails, the session is truly over.
      return refreshToken()
        .then(() => api.get("/api/auth/me").then((res) => res.data as User))
        .catch(() => null);
    });
}

/** Returns full AxiosResponse — caller destructures `{ data }`. */
export function loginRequest(email: string, password: string): Promise<AxiosResponse> {
  return api.post("/api/auth/login", { email, password });
}

export function logoutRequest(): Promise<void> {
  return api.post("/api/auth/logout").then(() => undefined);
}

export function forgotPasswordRequest(email: string): Promise<unknown> {
  return apiPost("/api/auth/forgot-password", { email });
}

export function resetPasswordRequest(token: string, new_password: string): Promise<unknown> {
  return apiPost("/api/auth/reset-password", { token, new_password });
}

export function changePasswordRequest(old_password: string, new_password: string): Promise<unknown> {
  return apiPut("/api/auth/me/password", { old_password, new_password });
}

/** Update the current user's display name. Send `""` to clear it. */
export function updateMyProfile(displayName: string): Promise<User> {
  return apiPatch("/api/auth/me", { display_name: displayName });
}

// ---------------------------------------------------------------------------
// Auth — Referrer Invite
// ---------------------------------------------------------------------------

/** Admin creates an invite token for a referrer to self-register. */
export function createReferrerInvite(data: ReferrerInviteCreatePayload): Promise<ReferrerInviteResponse> {
  return apiPost("/api/auth/invite-referrer", data);
}

/** Public: redeem an invite code to register as a referrer (auto-logs in). */
export function registerReferrerViaInvite(data: ReferrerSelfRegisterPayload): Promise<ReferrerSelfRegisterResponse> {
  return apiPost("/api/auth/register-referrer", data);
}

/** Public: redeem an invite code to register as a family (auto-logs in). */
export function registerFamilyViaInvite(data: FamilySelfRegisterPayload): Promise<FamilySelfRegisterResponse> {
  return apiPost("/api/auth/register-family", data);
}

// ---------------------------------------------------------------------------
// Admin — Referrers
// ---------------------------------------------------------------------------
export function adminListReferrers(params?: AdminReferrersListParams): Promise<ReferrerListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/referrers", p);
}

export function adminGetReferrer(id: number): Promise<ReferrerDetail> {
  return apiGet(`/api/admin/referrers/${id}`);
}

export function adminCreateReferrer(data: ReferrerPayload): Promise<ReferrerDetail> {
  return apiPost("/api/admin/referrers", normalizePayload(data));
}

export function adminUpdateReferrer(id: number, data: ReferrerPayload): Promise<ReferrerDetail> {
  return apiPatch(`/api/admin/referrers/${id}`, data);
}

export function adminDeleteReferrer(id: number): Promise<void> {
  return apiDelete(`/api/admin/referrers/${id}`);
}

export function adminRestoreReferrer(id: number): Promise<ReferrerDetail> {
  return apiPost(`/api/admin/referrers/${id}/restore`);
}

export function adminApproveReferrer(id: number): Promise<ReferrerDetail> {
  return apiPost(`/api/admin/referrers/${id}/approve`);
}

export function adminRejectReferrer(id: number): Promise<ReferrerDetail> {
  return apiPost(`/api/admin/referrers/${id}/reject`);
}

/** Admin resets the referrer's sent family invite emails (clears the invite cap + 7-day dedup; rows remain in the log as "reset"). */
export function adminResetReferrerSentEmails(id: number): Promise<ReferrerDetail> {
  return apiPost(`/api/admin/referrers/${id}/reset-sent-emails`);
}

/** Fetch soft-deleted referrers (separate /deleted endpoint). */
export function adminListDeletedReferrers(params?: AdminReferrersListParams): Promise<ReferrerListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/referrers/deleted", p);
}

/** Fetch minimal referrer list for dropdown selects (no pagination). */
export function adminGetReferrersDropdown(): Promise<ReferrerDropdownItem[]> {
  return apiGet("/api/admin/referrers/dropdown");
}

// ---------------------------------------------------------------------------
// Admin — Families
// ---------------------------------------------------------------------------
export function adminListFamilies(params?: AdminFamiliesListParams): Promise<FamilyListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/families", p);
}

export function adminGetFamily(id: number): Promise<FamilyDetail> {
  return apiGet(`/api/admin/families/${id}`);
}

export function adminCreateFamily(data: FamilyPayload): Promise<FamilyDetail> {
  return apiPost("/api/admin/families", normalizePayload(data));
}

export function adminUpdateFamily(id: number, data: FamilyPayload): Promise<FamilyDetail> {
  return apiPatch(`/api/admin/families/${id}`, data);
}

/** Assign one delivery person to many families at once (`delivery_user_id: 0` unassigns). */
export function adminBatchAssignFamilyDelivery(payload: FamilyBatchAssignDelivery): Promise<{ assigned_count: number }> {
  return apiPost("/api/admin/families/batch-assign-delivery", payload);
}

export function adminDeleteFamily(id: number): Promise<void> {
  return apiDelete(`/api/admin/families/${id}`);
}

export function adminRestoreFamily(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/admin/families/${id}/restore`);
}

export function adminListReferrerFamilies(rid: number, params?: Partial<AdminFamiliesListParams>): Promise<FamilyListResponse> {
  const p: Record<string, unknown> = { referrer_id: rid };
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined) p[k] = k === "columns" && Array.isArray(v) ? v.join(",") : v;
    });
  }
  return apiGet("/api/admin/families", p);
}

/** Fetch soft-deleted families (separate /deleted endpoint). */
export function adminListDeletedFamilies(params?: AdminFamiliesListParams & { referrer_id?: number | null }): Promise<FamilyListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/families/deleted", p);
}

/** Fetch minimal family list for dropdown selects (no pagination). */
export function adminGetFamiliesDropdown(): Promise<FamilyDropdownItem[]> {
  return apiGet("/api/admin/families/dropdown");
}

// ---------------------------------------------------------------------------
// Admin — Wish Review Queue
// ---------------------------------------------------------------------------
export function listAdminReviewQueue(): Promise<FamilyReviewQueueItem[]> {
  return apiGet("/api/admin/families/review-queue");
}

export function adminApproveWishes(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/admin/families/${id}/approve-wishes`);
}

export function adminRejectWishes(id: number, reason: string): Promise<FamilyDetail> {
  return apiPost(`/api/admin/families/${id}/reject-wishes`, { reason });
}

/** Reset a family's wish state back to family-editable (clears lock + review flags). */
export function adminResetWishState(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/admin/families/${id}/reset-wish-state`);
}

/** Fetch packing slips for admin-locked (fully approved) families. */
export function adminGetPackingSlips(familyIds?: number[]): Promise<PackingSlipItem[]> {
  const params = familyIds && familyIds.length > 0 ? { family_ids: familyIds.join(",") } : undefined;
  return apiGet("/api/admin/families/packing-slips", params);
}

/** Scope filter for the admin delivery-slips endpoint. */
export type DeliverySlipScope = "all" | "assigned" | "unassigned";

export interface AdminDeliverySlipsParams {
  /** DB IDs of specific families — takes precedence over scope when present. */
  familyIds?: number[];
  /** everyone | assigned | unassigned (default "all"); only applied without familyIds. */
  scope?: DeliverySlipScope;
  /** Equality filter on top of scope: only families assigned to this delivery person. */
  deliveryUserId?: number;
}

/** Fetch delivery slips (family PII) for verified families, with optional scope filters. */
export function adminGetDeliverySlips(params?: AdminDeliverySlipsParams): Promise<DeliverySlipItem[]> {
  const q: Record<string, string> = {};
  if (params?.familyIds && params.familyIds.length > 0) q.family_ids = params.familyIds.join(",");
  if (params?.scope) q.scope = params.scope;
  if (params?.deliveryUserId != null) q.delivery_user_id = String(params.deliveryUserId);
  return apiGet("/api/admin/families/delivery-slips", Object.keys(q).length > 0 ? q : undefined);
}

// ---------------------------------------------------------------------------
// Admin — People
// ---------------------------------------------------------------------------
export function adminListPeople(params?: AdminPeopleListParams): Promise<PersonListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/people", p);
}

export function adminGetPerson(id: number): Promise<PersonDetail> {
  return apiGet(`/api/admin/people/${id}`);
}

export function adminCreatePerson(data: PersonPayload): Promise<PersonDetail> {
  return apiPost("/api/admin/people", normalizePayload(data));
}

export function adminUpdatePerson(id: number, data: PersonPayload): Promise<PersonDetail> {
  return apiPatch(`/api/admin/people/${id}`, data);
}

export function adminDeletePerson(id: number): Promise<void> {
  return apiDelete(`/api/admin/people/${id}`);
}

export function adminRestorePerson(id: number): Promise<PersonDetail> {
  return apiPost(`/api/admin/people/${id}/restore`);
}

export function adminListFamilyPeople(fid: number, params?: Partial<AdminPeopleListParams>): Promise<PersonListResponse> {
  const p: Record<string, unknown> = { family_id: fid };
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined) p[k] = k === "columns" && Array.isArray(v) ? v.join(",") : v;
    });
  }
  return apiGet("/api/admin/people", p);
}

/** Fetch soft-deleted people (separate /deleted endpoint). */
export function adminListDeletedPeople(params?: AdminPeopleListParams & { family_id?: number | null }): Promise<PersonListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/people/deleted", p);
}

// ---------------------------------------------------------------------------
// Admin — Invite Tokens
// ---------------------------------------------------------------------------

export function adminListInvites(params?: InviteListParams): Promise<InviteListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/invites", p);
}

export function adminGetInvite(id: number): Promise<ReferrerInviteSummary> {
  return apiGet(`/api/admin/invites/${id}`);
}

export function adminRevokeInvite(id: number): Promise<ReferrerInviteSummary> {
  return apiPost(`/api/admin/invites/${id}/revoke`);
}

/**
 * Re-arm an unredeemed invite (lapsed or revoked) with a fresh expiry window.
 * The code is unchanged, so the invitee can still register with the code in
 * their original email. "Extend", not "refresh" — refresh is the session-token verb.
 */
export function adminExtendInvite(id: number): Promise<ReferrerInviteSummary> {
  return apiPost(`/api/admin/invites/${id}/extend`);
}

/**
 * Remind a pending email-locked invitee: re-arms a lapsed code (if needed)
 * and re-sends the invite email — code, Get Started link, expiry — to the
 * locked address. Soft-failure like invite creation: a blocked send (unsubscribed
 * / SMTP) resolves with `email_error` set; the re-arm still applied.
 */
export function adminRemindInvite(id: number): Promise<ReferrerInviteRemindResponse> {
  return apiPost(`/api/admin/invites/${id}/remind`);
}

// ---------------------------------------------------------------------------
// Admin — Sent Email Log
// ---------------------------------------------------------------------------

export function adminListSentEmails(params?: AdminEmailsListParams): Promise<EmailListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/emails", p);
}

/**
 * Admin sends a freeform ("custom") email to any recipient.
 *
 * A blank subject is sent as null (the server applies its default subject).
 * `normalizePayload` can't do this — `subject` isn't in its NULLABLE_FIELDS
 * whitelist — so it's handled explicitly here.
 */
export function adminSendCustomEmail(data: AdminSendEmailPayload): Promise<AdminSendEmailResult> {
  return apiPost("/api/admin/emails/send", { ...data, subject: data.subject ? data.subject : null });
}

/** The configured sending identity — the From line of every app email. */
export function adminGetEmailSender(): Promise<SenderInfo> {
  return apiGet("/api/admin/emails/sender");
}

/**
 * Every app email template, rendered with example data — the Templates tab.
 *
 * A static server registry: one payload, pre-sorted into its audience groups.
 */
export function adminListEmailTemplates(): Promise<EmailTemplateListResponse> {
  return apiGet("/api/admin/emails/templates");
}

/** One sent-email log row in full — the saved subject, body, and envelope. */
export function adminGetSentEmail(id: number): Promise<SentEmailDetail> {
  return apiGet(`/api/admin/emails/${id}`);
}

// ---------------------------------------------------------------------------
// Admin — Received Email Inbox
// ---------------------------------------------------------------------------

/** List the received-email inbox (mirrored from the org mailbox). */
export function adminListReceivedEmails(params?: AdminReceivedEmailsListParams): Promise<ReceivedEmailListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/emails/received", p);
}

/** The admin dashboard banner payload: unread count + the newest unread email. */
export function adminGetReceivedUnreadSummary(): Promise<ReceivedUnreadSummary> {
  return apiGet("/api/admin/emails/received/unread-summary");
}

/** One received email in full — subject, bodies, and reply state. */
export function adminGetReceivedEmail(id: number): Promise<ReceivedEmailDetail> {
  return apiGet(`/api/admin/emails/received/${id}`);
}

/** Mark a received email read — clears it from the dashboard banner. */
export function adminMarkReceivedEmailRead(id: number): Promise<ReceivedReadResponse> {
  return apiPost(`/api/admin/emails/received/${id}/read`);
}

/** Clear the read acknowledgment — the email re-enters the banner as unread. */
export function adminClearReceivedEmailRead(id: number): Promise<ReceivedReadResponse> {
  return apiDelete(`/api/admin/emails/received/${id}/read`);
}

/**
 * Admin replies to a received email.
 *
 * `subject` is passed through as-is: callers send `null` for a blank
 * subject (the server applies "Re: <original>"), the same explicit handling
 * `adminSendCustomEmail` does — `subject` isn't in `normalizePayload`'s
 * NULLABLE_FIELDS whitelist.
 */
export function adminReplyToReceivedEmail(id: number, data: AdminReplyEmailPayload): Promise<AdminSendEmailResult> {
  return apiPost(`/api/admin/emails/received/${id}/reply`, data);
}

/** List the unsubscribe blocklist (people who clicked an unsubscribe link). */
export function adminListEmailUnsubscribes(params?: EmailUnsubscribesListParams): Promise<EmailPreferenceListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/emails/unsubscribes", p);
}

/**
 * Admin re-subscribes a recipient — removes their unsubscribe record and
 * restores all app emails for that address. The endpoint returns 204 (no body).
 */
export function adminResubscribeEmail(email: string): Promise<void> {
  return apiPost("/api/admin/emails/unsubscribes/resubscribe", { email });
}

// ---------------------------------------------------------------------------
// Admin — Email Campaigns (batch email)
// ---------------------------------------------------------------------------

/**
 * List all email campaigns (newest first) with live progress counts.
 *
 * Small settings-style table — no pagination on the backend.
 */
export function adminListEmailCampaigns(): Promise<{ campaigns: EmailCampaignSummary[] }> {
  return apiGet("/api/admin/email-campaigns");
}

/** Campaign detail (incl. message body) + its recipients as a paginated page. */
export function adminGetEmailCampaign(id: number, params?: AdminCampaignRecipientsListParams): Promise<EmailCampaignDetailResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet(`/api/admin/email-campaigns/${id}`, p);
}

/**
 * Resolve a campaign selection to recipient counts without creating — the
 * blast size an admin sees before committing. No side effects.
 */
export function adminPreviewEmailCampaign(data: {
  roles: string[];
  segments: string[];
  extra_emails: string[];
}): Promise<EmailCampaignPreview> {
  return apiPost("/api/admin/email-campaigns/preview", data);
}

/**
 * Create an email campaign: freeze the recipient snapshot and queue delivery.
 *
 * A blank subject is sent as null (the server applies its default subject).
 * With `save_as_draft` the selection is stored without resolving (nothing
 * is sent until the draft is sent). With `scheduled_for` the first send is
 * delayed until that time. Delivery is paced by the background worker —
 * this returns as soon as the campaign is created, not when the emails
 * finish.
 */
export function adminCreateEmailCampaign(data: AdminCampaignCreatePayload): Promise<EmailCampaignSummary> {
  return apiPost("/api/admin/email-campaigns", data);
}

/**
 * Edit a campaign that has not started delivering (draft, or pending with
 * nothing sent yet). Partial update — only the provided fields change;
 * `scheduled_for: ""` clears the time (send as soon as possible). 409 once
 * delivery has started.
 */
export function adminUpdateEmailCampaign(id: number, data: AdminCampaignUpdatePayload): Promise<EmailCampaignSummary> {
  return apiPatch(`/api/admin/email-campaigns/${id}`, data);
}

/** Send a draft: resolve its recipients (frozen at send time) and queue delivery. */
export function adminSendEmailCampaign(id: number): Promise<EmailCampaignSummary> {
  return apiPost(`/api/admin/email-campaigns/${id}/send`);
}

/** Delete a draft (nothing was ever sent — no audit record to keep). 204 no body. */
export function adminDeleteEmailCampaign(id: number): Promise<void> {
  return apiDelete(`/api/admin/email-campaigns/${id}`);
}

/** Cancel a campaign: its pending recipients will not be emailed. */
export function adminCancelEmailCampaign(id: number): Promise<EmailCampaignSummary> {
  return apiPost(`/api/admin/email-campaigns/${id}/cancel`);
}

// ---------------------------------------------------------------------------
// Admin — Email Images (the picture library)
// ---------------------------------------------------------------------------

/**
 * The picture library, newest first.
 *
 * A settings-style list — no pagination on the backend. Every composer that
 * can insert an image reads it through this, so the payload stays small.
 */
export function adminListEmailImages(): Promise<EmailImageListResponse> {
  return apiGet("/api/admin/email-images");
}

/**
 * Upload one picture. The bytes travel base64-encoded in JSON — the app has
 * no multipart support (see `adminImportCsv` for the raw-body alternative the
 * CSV route uses).
 *
 * The caller is expected to have downscaled first (see `lib/imageUpload.ts`):
 * the server's cap is a guard, not the norm. 413 over the cap, 422 for a file
 * that isn't a PNG/JPEG/GIF/WebP.
 */
export function adminCreateEmailImage(data: EmailImageCreatePayload): Promise<EmailImage> {
  return apiPost("/api/admin/email-images", data);
}

/** Relabel a picture. The bytes, type, and URL never change. */
export function adminUpdateEmailImage(id: number, data: EmailImageUpdatePayload): Promise<EmailImage> {
  return apiPatch(`/api/admin/email-images/${id}`, data);
}

/**
 * Delete a picture from the library (204, no body).
 *
 * A hard delete: the picture's URL switches to a friendly placeholder, so a
 * message still carrying it shows the placeholder instead of the picture.
 */
export function adminDeleteEmailImage(id: number): Promise<void> {
  return apiDelete(`/api/admin/email-images/${id}`);
}

// ---------------------------------------------------------------------------
// Admin — CSV Import
// ---------------------------------------------------------------------------
export function adminGetCsvSample(): Promise<{ csv_template: string }> {
  return apiGet("/api/admin/csv-sample");
}

export function adminImportCsv(fileOrText: File | string): Promise<unknown> {
  return api
    .post("/api/admin/import-csv", fileOrText, {
      headers: { "Content-Type": "text/csv" },
    })
    .then((res) => res.data);
}

// ---------------------------------------------------------------------------
// Admin — Users
// ---------------------------------------------------------------------------
export function adminListUsers(params?: AdminUsersListParams): Promise<UserListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/users", p);
}

export function adminGetUser(id: number): Promise<UserDetail> {
  return apiGet(`/api/admin/users/${id}`);
}

export function adminCreateUser(data: AdminUserCreate): Promise<UserDetail> {
  return apiPost("/api/admin/users", data);
}

export function adminUpdateUser(id: number, data: AdminUserUpdate): Promise<UserDetail> {
  return apiPatch(`/api/admin/users/${id}`, data);
}

export function adminResetUserPassword(id: number, data: UserPasswordReset): Promise<UserDetail> {
  return apiPost(`/api/admin/users/${id}/reset-password`, data);
}

export function adminDeleteUser(id: number): Promise<void> {
  return apiDelete(`/api/admin/users/${id}`);
}

export function adminRestoreUser(id: number): Promise<UserDetail> {
  return apiPost(`/api/admin/users/${id}/restore`);
}

/** Fetch soft-deleted users (separate /deleted endpoint). */
export function adminListDeletedUsers(params?: AdminUsersListParams): Promise<UserListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/users/deleted", p);
}

/** Fetch minimal user list for dropdown selects (no pagination). Optional role filter. */
export function adminGetUsersDropdown(roles?: string): Promise<UserDropdownItem[]> {
  return roles ? apiGet("/api/admin/users/dropdown", { roles }) : apiGet("/api/admin/users/dropdown");
}

// ---------------------------------------------------------------------------
// Admin — Wishes
// ---------------------------------------------------------------------------
export function adminListWishes(params?: AdminWishesListParams): Promise<WishListResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/wishes", p);
}

export function adminGetWish(wishId: number): Promise<WishDetail> {
  return apiGet(`/api/admin/wishes/${wishId}`);
}

export function adminUpdateWish(wishId: number, payload: Partial<AdminWishUpdate>): Promise<WishDetail> {
  return apiPatch(`/api/admin/wishes/${wishId}`, payload);
}

export function adminMarkPurchased(wishId: number, payload: WishPurchaseMark): Promise<WishDetail> {
  return apiPost(`/api/admin/wishes/${wishId}/mark-purchased`, payload);
}

/** Undo mark-purchased on any wish (clears purchase fields; keeps the note). */
export function adminUnmarkPurchased(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/admin/wishes/${wishId}/unmark-purchased`);
}

export function adminBatchAssignWishes(payload: WishBatchAssign): Promise<{ assigned_count: number }> {
  return apiPost("/api/admin/wishes/batch-assign", payload);
}

export function adminBatchMarkPurchased(payload: WishBatchMarkPurchased): Promise<{ marked_count: number }> {
  return apiPost("/api/admin/wishes/batch-mark-purchased", payload);
}

/** Batch-mark wishes as received (received_at defaults to today; "" clears). Purchase fields untouched. */
export function adminBatchMarkReceived(payload: WishBatchReceivedMark): Promise<{ received_count: number }> {
  return apiPost("/api/admin/wishes/batch-mark-received", payload);
}

/** Mark a wish as printed (printed_at defaults to now). */
export function adminMarkPrinted(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/admin/wishes/${wishId}/mark-printed`);
}

/** Undo mark-printed (clears printed_at). */
export function adminUnmarkPrinted(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/admin/wishes/${wishId}/unmark-printed`);
}

/** Batch-mark wishes as printed (stamps now on every wish). */
export function adminBatchMarkPrinted(payload: WishBatchPrintMark): Promise<{ printed_count: number }> {
  return apiPost("/api/admin/wishes/batch-mark-printed", payload);
}

/** Batch-clear the printed mark (clears where set; count = wishes actually cleared). */
export function adminBatchUnmarkPrinted(payload: WishBatchPrintMark): Promise<{ unprinted_count: number }> {
  return apiPost("/api/admin/wishes/batch-unmark-printed", payload);
}

/** Wish-card data for the calling admin's print sheet (no pagination).
 *
 * Without *wishIds*: every active wish assigned to the admin. With: exactly
 * those wishes, no assignment filter (the Manage Wishes selection print).
 */
export function adminGetWishCards(wishIds?: number[]): Promise<WishCardFamily[]> {
  const params = wishIds && wishIds.length > 0 ? { wish_ids: wishIds.join(",") } : undefined;
  return apiGet("/api/admin/wishes/wish-cards", params);
}

// ---------------------------------------------------------------------------
// Admin — Deadlines
// ---------------------------------------------------------------------------

/** Admin: list all deadline rows (no pagination — a handful-of-rows settings list). */
export function adminListDeadlines(): Promise<DeadlineListResponse> {
  return apiGet("/api/admin/deadlines");
}

/** Admin: create a deadline row. Due date may be null (undated rows are inert). */
export function adminCreateDeadline(data: DeadlineCreate): Promise<Deadline> {
  return apiPost("/api/admin/deadlines", normalizePayload(data));
}

/** Admin: partially update a deadline row (omitted fields are no-ops; "" clears the due date). */
export function adminUpdateDeadline(id: number, data: DeadlineUpdate): Promise<Deadline> {
  return apiPatch(`/api/admin/deadlines/${id}`, data);
}

/** Admin: hard-delete a deadline row. */
export function adminDeleteDeadline(id: number): Promise<void> {
  return apiDelete(`/api/admin/deadlines/${id}`);
}

// ---------------------------------------------------------------------------
// Referrer — Self
// ---------------------------------------------------------------------------
export function getReferrerMe(): Promise<ReferrerDetail> {
  return apiGet("/api/referrer/me");
}

export function patchReferrerMe(data: ReferrerPayload): Promise<ReferrerDetail> {
  return apiPatch("/api/referrer/me", data);
}

// ---------------------------------------------------------------------------
// Referrer — Families
// ---------------------------------------------------------------------------
export function listReferrerFamilies(): Promise<FamilyListResponse> {
  return apiGet("/api/referrer/families");
}

export function getReferrerFamily(id: number): Promise<FamilyDetail> {
  return apiGet(`/api/referrer/families/${id}`);
}

export function createReferrerFamily(data: FamilyPayload): Promise<FamilyDetail> {
  return apiPost("/api/referrer/families", normalizePayload(data));
}

export function updateReferrerFamily(id: number, data: FamilyPayload): Promise<FamilyDetail> {
  return apiPatch(`/api/referrer/families/${id}`, data);
}

export function deleteReferrerFamily(id: number): Promise<void> {
  return apiDelete(`/api/referrer/families/${id}`);
}

// ---------------------------------------------------------------------------
// Referrer — People within a family
// ---------------------------------------------------------------------------
export function listReferrerFamilyPeople(fid: number): Promise<PersonListResponse> {
  return apiGet(`/api/referrer/families/${fid}/people`);
}

export function createReferrerFamilyPerson(fid: number, data: PersonPayload): Promise<PersonDetail> {
  return apiPost(`/api/referrer/families/${fid}/people`, normalizePayload(data));
}

// ---------------------------------------------------------------------------
// Referrer — Pending Families (verification queue)
// ---------------------------------------------------------------------------
export function listPendingFamilies(): Promise<PendingFamilySummary[]> {
  return apiGet("/api/referrer/pending-families");
}

export function verifyFamily(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/referrer/families/${id}/verify`);
}

export function rejectFamily(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/referrer/families/${id}/reject`);
}

/** Referrer sends a family invite email to a given address. */
export function sendReferrerFamilyInvite(email: string): Promise<ReferrerFamilyInviteResponse> {
  return apiPost("/api/referrer/send-family-invite", { email });
}

/** Referrer's own family invite email history (all statuses, newest first). */
export function listReferrerInviteEmails(): Promise<ReferrerInviteEmailItem[]> {
  return apiGet("/api/referrer/invite-emails");
}

// ---------------------------------------------------------------------------
// Referrer — Wish Review Queue
// ---------------------------------------------------------------------------
export function listReferrerReviewQueue(): Promise<FamilyReviewQueueItem[]> {
  return apiGet("/api/referrer/review-queue");
}

export function referrerApproveWishes(id: number): Promise<FamilyDetail> {
  return apiPost(`/api/referrer/families/${id}/approve-wishes`);
}

export function referrerRejectWishes(id: number, reason: string): Promise<FamilyDetail> {
  return apiPost(`/api/referrer/families/${id}/reject-wishes`, { reason });
}

// ---------------------------------------------------------------------------
// Public — Families (donor browse)
// ---------------------------------------------------------------------------

export interface PublicFamiliesListParams {
  page?: number;
  page_size?: number;
  min_person_count?: number;
  max_person_count?: number;
  min_age?: number;
  max_age?: number;
  sort?: string;
}

/** Public: list all fully-approved families for donor browsing (no auth required). */
export function listPublicFamilies(params?: PublicFamiliesListParams): Promise<PublicFamilyListResponse> {
  return apiGet("/api/families", params);
}

// ---------------------------------------------------------------------------
// Public — Family Wish List
// ---------------------------------------------------------------------------

/** Public: fetch the wish list for a family by ID (no auth required). */
export function getFamilyWishList(familyId: number): Promise<FamilyWishListResponse> {
  return apiGet(`/api/families/${familyId}/wish-list`);
}

/** Claim a family (authenticated claim-capable user). */
export function claimFamily(familyId: number, commitmentType: CommitmentType): Promise<FamilyClaimSummary> {
  return apiPost(`/api/families/${familyId}/claim`, { commitment_type: commitmentType });
}

// ---------------------------------------------------------------------------
// Public — Deadlines
// ---------------------------------------------------------------------------

/** Public: list all deadline rows (no auth required — feeds the display banners for every role). */
export function listDeadlines(): Promise<DeadlineListResponse> {
  return apiGet("/api/deadlines");
}

// ---------------------------------------------------------------------------
// Donor — Self-Registration
// ---------------------------------------------------------------------------

/** Public: open donor self-registration (auto-logs in). */
export function registerDonor(data: DonorSelfRegisterPayload): Promise<DonorSelfRegisterResponse> {
  return apiPost("/api/auth/register-donor", data);
}

// ---------------------------------------------------------------------------
// Donor — Profile
// ---------------------------------------------------------------------------

export interface DonorClaimsListParams {
  fulfilled?: boolean;
}

/** Get current user profile (claim-capable roles). */
export function donorGetMe(): Promise<User> {
  return apiGet("/api/donor/me");
}

// ---------------------------------------------------------------------------
// Donor — Claims
// ---------------------------------------------------------------------------

/** List current user's claims. */
export function donorListClaims(params?: DonorClaimsListParams): Promise<FamilyClaimSummary[]> {
  return apiGet("/api/donor/claims", params);
}

/** Get claim detail with wish list. */
export function donorGetClaim(claimId: number): Promise<FamilyClaimDetail> {
  return apiGet(`/api/donor/claims/${claimId}`);
}

/** Update claim (commitment_type, notes). */
export function donorUpdateClaim(claimId: number, payload: FamilyClaimUpdate): Promise<FamilyClaimSummary> {
  return apiPatch(`/api/donor/claims/${claimId}`, payload);
}

/** Cancel (soft-delete) a claim. */
export function donorCancelClaim(claimId: number): Promise<void> {
  return apiDelete(`/api/donor/claims/${claimId}`);
}

/**
 * Admin only, on a donor route: fulfill a claim — the claim page's admin
 * actions menu and the admin sponsorships list both call it.
 */
export function donorFulfillClaim(claimId: number): Promise<FamilyClaimSummary> {
  return apiPost(`/api/donor/claims/${claimId}/fulfill`);
}

// ---------------------------------------------------------------------------
// Admin — Sponsorships (claims: active + cancelled)
// ---------------------------------------------------------------------------

/** Admin: list sponsorships — active and cancelled (soft-deleted). */
export function adminListClaims(params?: AdminClaimsListParams): Promise<AdminClaimsResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/claims", p);
}

/** Admin: distinct donors with at least one active claim (sponsor dropdown options). */
export function adminListClaimSponsors(): Promise<AdminClaimSponsorListResponse> {
  return apiGet("/api/admin/claims/sponsors");
}

/** Admin: restore a cancelled (soft-deleted) unpaid cash claim (fresh payment window). */
export function adminRestoreClaim(claimId: number): Promise<FamilyClaimSummary> {
  return apiPost(`/api/donor/claims/${claimId}/restore`);
}

// ---------------------------------------------------------------------------
// Admin — Thank-you emails (fulfilled sponsors + general-donation donors)
// ---------------------------------------------------------------------------

/** The donors owed a thank-you: fulfilled sponsors + general-donation buyers, merged per email. */
export function adminListThankYouDonors(params?: AdminThankYouDonorsListParams): Promise<ThankYouDonorsResponse> {
  const p = params ? { ...params, columns: params.columns?.join(",") } : undefined;
  return apiGet("/api/admin/thank-you", p);
}

/** Mark a donor thanked (manual mark for out-of-band thanking; also the auto-mark after a send). */
export function adminMarkDonorThanked(email: string): Promise<ThankYouThankedResponse> {
  return apiPost("/api/admin/thank-you/thanked", { email });
}

/** Clear the thanked mark (correction). */
export function adminUnmarkDonorThanked(email: string): Promise<ThankYouThankedResponse> {
  return apiPost("/api/admin/thank-you/unthanked", { email });
}

// ---------------------------------------------------------------------------
// Donor — Cart (cash sponsorship checkout)
// ---------------------------------------------------------------------------

/** Get the donor's committed (in-progress) pending cash claims — the server half of the cart page. */
export function donorGetCart(): Promise<DonorCart> {
  return apiGet("/api/donor/cart");
}

/** Toggle the groceries add-on on the donor's own pending cash claim. */
export function donorToggleCartGroceries(claimId: number, includesGroceries: boolean): Promise<DonorCartItem> {
  return apiPatch(`/api/donor/cart/items/${claimId}`, { includes_groceries: includesGroceries });
}

/** Commit the uncommitted cart items and get the Zeffy checkout URL for the whole-cart total. */
export function donorCartCheckout(items: CartCheckoutItem[]): Promise<CartCheckoutResult> {
  return apiPost("/api/donor/cart/checkout", { items });
}

/** Manual "I completed my payment" — runs reconciliation against Zeffy (rate-limited server-side). */
export function donorCartConfirm(): Promise<CartConfirmResult> {
  return apiPost("/api/donor/cart/confirm");
}

// ---------------------------------------------------------------------------
// Admin — Zeffy Payments (unmatched-payment reconciliation)
// ---------------------------------------------------------------------------

/** The local mirror of the campaign's payments (standard pagination). Unmatched-only by default — the "Show matched" toggle flips ``show_matched``. */
export function adminListZeffyPayments(params?: AdminZeffyPaymentsParams): Promise<ZeffyPaymentsResponse> {
  const p = params ? { ...params, columns: params.columns?.join(","), show_matched: params.show_matched ?? false } : undefined;
  return apiGet("/api/admin/zeffy/payments", p);
}

/** Pull the campaign's payments into the local mirror now (the page's "Sync with Zeffy" button). */
export function adminSyncZeffyPayments(): Promise<ZeffySyncResult> {
  return apiPost("/api/admin/zeffy/sync");
}

/** The admin dashboard banner: payments waiting for action (no live match, no seen). */
export function adminListZeffyUnmatchedSummary(): Promise<ZeffyUnmatchedSummary> {
  return apiGet("/api/admin/zeffy/unmatched-summary");
}

/** Mark a payment seen — the admin's "no action needed" acknowledgment (suppresses the banner). */
export function adminMarkZeffyPaymentSeen(paymentId: string): Promise<ZeffySeenResult> {
  return apiPost(`/api/admin/zeffy/payments/${paymentId}/seen`);
}

/** Clear the seen acknowledgment — the payment re-enters the banner while still unmatched. */
export function adminClearZeffyPaymentSeen(paymentId: string): Promise<void> {
  return apiDelete(`/api/admin/zeffy/payments/${paymentId}/seen`);
}

/** Every active unpaid cash claim grouped by donor (match-modal data; works unconfigured). */
export function adminListZeffyPendingClaims(): Promise<ZeffyPendingClaimsResponse> {
  return apiGet("/api/admin/zeffy/pending-claims");
}

/** Manually match a payment to the chosen unpaid cash claims. */
export function adminMatchZeffyPayment(paymentId: string, claimIds: number[]): Promise<ZeffyMatchResult> {
  return apiPost(`/api/admin/zeffy/payments/${paymentId}/match`, { claim_ids: claimIds });
}

/** Unmatch a payment — reverts its claims to pending with a fresh payment window (correction path). */
export function adminUnmatchZeffyPayment(paymentId: string): Promise<ZeffyUnmatchResult> {
  return apiPost(`/api/admin/zeffy/payments/${paymentId}/unmatch`);
}

// ---------------------------------------------------------------------------
// Family — Self
// ---------------------------------------------------------------------------
export function getFamilyMe(): Promise<FamilySelfServiceDetail> {
  return apiGet("/api/family/me");
}

export function patchFamilyMe(data: FamilySelfPayload): Promise<FamilySelfServiceDetail> {
  return apiPatch("/api/family/me", data);
}

// ---------------------------------------------------------------------------
// Family — People
// ---------------------------------------------------------------------------
export function listFamilyPeople(): Promise<PersonListResponse> {
  return apiGet("/api/family/people");
}

export function createFamilyPerson(data: PersonPayload): Promise<PersonDetail> {
  return apiPost("/api/family/people", normalizePayload(data));
}

// ---------------------------------------------------------------------------
// Family — Wish Review Request / Cancel
// ---------------------------------------------------------------------------
export function requestFamilyReview(): Promise<FamilySelfServiceDetail> {
  return apiPost("/api/family/me/request-review");
}

export function cancelFamilyReview(): Promise<FamilySelfServiceDetail> {
  return apiPost("/api/family/me/cancel-review");
}

// ---------------------------------------------------------------------------
// Shared — Individual person (multi-role ownership)
// ---------------------------------------------------------------------------
export function getPerson(id: number): Promise<PersonDetail> {
  return apiGet(`/api/people/${id}`);
}

export function updatePerson(id: number, data: PersonPayload): Promise<PersonDetail> {
  return apiPatch(`/api/people/${id}`, data);
}

export function deletePerson(id: number): Promise<void> {
  return apiDelete(`/api/people/${id}`);
}

// ---------------------------------------------------------------------------
// Purchaser — Assigned Wishes
// ---------------------------------------------------------------------------

export interface PurchaserWishesListParams extends PaginationParams {
  purchased?: string;
  /** "true" = printed, "false" = not printed; omitted/"all" = no filter. */
  printed?: string;
  search?: string;
  wish_type?: string;
  sort?: string;
  // Per-column text search (no family PII — purchaser responses carry no
  // family name/contact/phone/address and no referrer identity)
  description?: string;
  size?: string;
  color?: string;
  person_given_name?: string;
  person_role?: string;
  person_age?: string;
  person_note?: string;
  family_bio?: string;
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

/** List wishes assigned to the current purchaser. */
export function purchaserListWishes(params?: PurchaserWishesListParams): Promise<PurchaserWishListResponse> {
  return apiGet("/api/purchaser/wishes", params);
}

/** Get detail of a single wish assigned to the current purchaser. */
export function purchaserGetWish(wishId: number): Promise<WishDetail> {
  return apiGet(`/api/purchaser/wishes/${wishId}`);
}

/** Mark a wish as purchased (purchased_at defaults to today; "" clears). */
export function purchaserMarkPurchased(wishId: number, payload: WishPurchaseMark): Promise<WishDetail> {
  return apiPost(`/api/purchaser/wishes/${wishId}/mark-purchased`, payload);
}

/** Undo mark-purchased on an assigned wish (clears purchase fields; keeps the note). */
export function purchaserUnmarkPurchased(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/purchaser/wishes/${wishId}/unmark-purchased`);
}

/** Batch-mark assigned wishes as purchased (purchased_at defaults to today; "" clears; no note). */
export function purchaserBatchMarkPurchased(payload: WishBatchMarkPurchased): Promise<{ marked_count: number }> {
  return apiPost("/api/purchaser/wishes/batch-mark-purchased", payload);
}

/** Batch-mark assigned wishes as received (received_at defaults to today; "" clears). Purchase fields untouched. */
export function purchaserBatchMarkReceived(payload: WishBatchReceivedMark): Promise<{ received_count: number }> {
  return apiPost("/api/purchaser/wishes/batch-mark-received", payload);
}

/** Mark an assigned wish as printed (printed_at defaults to now). */
export function purchaserMarkPrinted(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/purchaser/wishes/${wishId}/mark-printed`);
}

/** Undo mark-printed on an assigned wish (clears printed_at). */
export function purchaserUnmarkPrinted(wishId: number): Promise<WishDetail> {
  return apiPost(`/api/purchaser/wishes/${wishId}/unmark-printed`);
}

/** Batch-mark assigned wishes as printed (stamps now on every wish). */
export function purchaserBatchMarkPrinted(payload: WishBatchPrintMark): Promise<{ printed_count: number }> {
  return apiPost("/api/purchaser/wishes/batch-mark-printed", payload);
}

/** Batch-clear the printed mark on assigned wishes (clears where set; count = wishes actually cleared). */
export function purchaserBatchUnmarkPrinted(payload: WishBatchPrintMark): Promise<{ unprinted_count: number }> {
  return apiPost("/api/purchaser/wishes/batch-unmark-printed", payload);
}

/** Partial update of purchaser_note and/or received_at on an assigned wish. */
export function purchaserUpdateWish(wishId: number, payload: Partial<PurchaserWishUpdate>): Promise<WishDetail> {
  return apiPatch(`/api/purchaser/wishes/${wishId}`, payload);
}

/** Wish-card data for the current purchaser's print sheet (no pagination).
 *
 * Without *wishIds*: every active wish assigned to the purchaser. With:
 * exactly those wishes (each must be assigned to the purchaser).
 */
export function purchaserGetWishCards(wishIds?: number[]): Promise<WishCardFamily[]> {
  const params = wishIds && wishIds.length > 0 ? { wish_ids: wishIds.join(",") } : undefined;
  return apiGet("/api/purchaser/wish-cards", params);
}

// ---------------------------------------------------------------------------
// Delivery — Assigned Families
// ---------------------------------------------------------------------------

/** List families assigned to the current delivery person. */
export function deliveryListFamilies(): Promise<DeliveryFamilySummary[]> {
  return apiGet("/api/delivery/families");
}

export default api;
