/**
 * Centralised React Query key definitions.
 *
 * All useQuery / useMutation / invalidateQueries calls should reference
 * these exports instead of inline string arrays.
 */

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** Current user session */
export const auth = ["auth"] as const;

// ---------------------------------------------------------------------------
// Admin — Referrers
// ---------------------------------------------------------------------------

/** Active referrers list */
export const adminReferrers = ["adminReferrers"] as const;
/** Soft-deleted referrers list */
export const adminDeletedReferrers = ["adminDeletedReferrers"] as const;
/** Single referrer detail (pass id at call site) */
export const adminReferrerDetail = (id: string) => ["adminReferrers", id] as const;

// ---------------------------------------------------------------------------
// Admin — Families
// ---------------------------------------------------------------------------

/** Active families list */
export const adminFamilies = ["adminFamilies"] as const;
/** Soft-deleted families list */
export const adminDeletedFamilies = ["adminDeletedFamilies"] as const;
/** Single family detail (pass id at call site) */
export const adminFamilyDetail = (id: string) => ["adminFamilies", id] as const;

// ---------------------------------------------------------------------------
// Admin — Families scoped to a referrer
// ---------------------------------------------------------------------------

/** Families belonging to a specific referrer */
export const adminReferrerFamilies = (id: string) => ["adminReferrerFamilies", id] as const;
/** Key prefix for all referrer-scoped family lists (invalidate every referrer's list) */
export const adminReferrerFamiliesAll = ["adminReferrerFamilies"] as const;
/** Soft-deleted families belonging to a specific referrer */
export const adminDeletedReferrerFamilies = (id: string) => ["adminDeletedReferrerFamilies", id] as const;
/** Key prefix for all referrer-scoped deleted-family lists (invalidate every referrer's list) */
export const adminDeletedReferrerFamiliesAll = ["adminDeletedReferrerFamilies"] as const;

// ---------------------------------------------------------------------------
// Admin — People
// ---------------------------------------------------------------------------

/** Active people list */
export const adminPeople = ["adminPeople"] as const;
/** Soft-deleted people list */
export const adminDeletedPeople = ["adminDeletedPeople"] as const;

// ---------------------------------------------------------------------------
// Admin — People scoped to a family
// ---------------------------------------------------------------------------

/** People belonging to a specific family */
export const adminFamilyPeople = (id: string) => ["adminFamilyPeople", id] as const;
/** Soft-deleted people belonging to a specific family */
export const adminDeletedFamilyPeople = (id: string) => ["adminDeletedFamilyPeople", id] as const;

// ---------------------------------------------------------------------------
// Admin — Users
// ---------------------------------------------------------------------------

/** Active users list */
export const adminUsers = ["adminUsers"] as const;
/** Soft-deleted users list */
export const adminDeletedUsers = ["adminDeletedUsers"] as const;

// ---------------------------------------------------------------------------
// Admin — Invite Codes
// ---------------------------------------------------------------------------

/** Invite codes list */
export const adminInvites = ["adminInvites"] as const;

// ---------------------------------------------------------------------------
// Admin — Sent Email Log
// ---------------------------------------------------------------------------

/** Admin sent-email log list */
export const adminSentEmails = ["adminSentEmails"] as const;

/** One sent-email log row in full (history drill-in) — nested under the list key. */
export const adminSentEmail = (id: number) => ["adminSentEmails", id] as const;

// ---------------------------------------------------------------------------
// Admin — Received Email Inbox
// ---------------------------------------------------------------------------

/** Admin received-email inbox list */
export const adminReceivedEmails = ["adminReceivedEmails"] as const;

/** One received email in full (inbox drill-in) — nested under the list key. */
export const adminReceivedEmail = (id: number) => ["adminReceivedEmails", id] as const;

/** Admin dashboard banner — unread received emails */
export const adminReceivedUnreadSummary = ["adminReceivedUnreadSummary"] as const;

/** The configured sending identity (From line) — env-driven, cache forever. */
export const adminEmailSender = ["adminEmailSender"] as const;

/** The email template gallery — a static server registry, cache forever. */
export const adminEmailTemplates = ["adminEmailTemplates"] as const;

/** Admin unsubscribe blocklist */
export const adminEmailUnsubscribes = ["adminEmailUnsubscribes"] as const;

/** Admin email campaigns (batch email) list + detail share this root key. */
export const adminEmailCampaigns = ["adminEmailCampaigns"] as const;

/** One campaign's detail (recipients page) — nested under the list key. */
export const adminEmailCampaign = (id: number) => ["adminEmailCampaigns", id] as const;

/** The dialog's recipient preview for a candidate selection (read-only). */
export const adminEmailCampaignPreview = (selection: { roles: string[]; segments: string[]; extra_emails: string[] }) =>
  ["adminEmailCampaigns", "preview", selection] as const;

/**
 * The email picture library. Every composer that can insert an image reads
 * it through this key, so an upload (or a hide) invalidates one cache entry
 * and every open composer picks the change up.
 */
export const adminEmailImages = ["adminEmailImages"] as const;

// ---------------------------------------------------------------------------
// Admin — Dropdown lookups
// ---------------------------------------------------------------------------

/** Referrers for dropdown selects */
export const adminReferrersDropdown = ["adminReferrersDropdown"] as const;
/** Families for dropdown selects */
export const adminFamiliesDropdown = ["adminFamiliesDropdown"] as const;
/** Users for dropdown selects */
export const adminUsersDropdown = ["adminUsersDropdown"] as const;
/** User dropdown, separated by role filter (e.g. "delivery" vs "admin,purchaser") so caches don't collide */
export const adminUsersDropdownRoles = (roles: string) => [...adminUsersDropdown, roles] as const;

// ---------------------------------------------------------------------------
// Referrer — Self
// ---------------------------------------------------------------------------

/** Current referrer's own details */
export const referrerMe = ["referrerMe"] as const;

// ---------------------------------------------------------------------------
// Referrer — Families
// ---------------------------------------------------------------------------

/** Referrer's verified families list */
export const referrerFamilies = ["referrerFamilies"] as const;
/** Key prefix for a single referrer family detail (invalidate all details) */
export const referrerFamily = ["referrerFamily"] as const;
/** Single family detail for a referrer (pass id at call site) */
export const referrerFamilyDetail = (id: string) => ["referrerFamily", id] as const;

// ---------------------------------------------------------------------------
// Referrer — People within a family
// ---------------------------------------------------------------------------

/** People within a referrer's family */
export const referrerFamilyPeople = (id: string) => ["referrerFamilyPeople", id] as const;

// ---------------------------------------------------------------------------
// Referrer — Pending verification
// ---------------------------------------------------------------------------

/** Families pending referrer verification */
export const pendingFamilies = ["pendingFamilies"] as const;

// ---------------------------------------------------------------------------
// Referrer — Sent invite emails
// ---------------------------------------------------------------------------

/** Referrer's family invite email history (unpaginated) */
export const referrerInviteEmails = ["referrerInviteEmails"] as const;

// ---------------------------------------------------------------------------
// Referrer — Wish Review Queue
// ---------------------------------------------------------------------------

/** Families awaiting referrer wish review */
export const referrerReviewQueue = ["referrerReviewQueue"] as const;

// ---------------------------------------------------------------------------
// Family — Self
// ---------------------------------------------------------------------------

/** Current family's own details */
export const familyMe = ["familyMe"] as const;

// ---------------------------------------------------------------------------
// Family — People
// ---------------------------------------------------------------------------

/** People belonging to the current family */
export const familyPeople = ["familyPeople"] as const;

// ---------------------------------------------------------------------------
// Admin — Wish Review Queue
// ---------------------------------------------------------------------------

/** Families awaiting admin wish approval */
export const adminReviewQueue = ["adminReviewQueue"] as const;

// ---------------------------------------------------------------------------
// Admin — Packing Slips
// ---------------------------------------------------------------------------

/** Packing slips for printing (static key — params handled inline) */
export const adminPackingSlips = ["adminPackingSlips"] as const;
/** Delivery slips for printing (static key — params handled inline) */
export const adminDeliverySlips = ["adminDeliverySlips"] as const;

// ---------------------------------------------------------------------------
// Deadlines
// ---------------------------------------------------------------------------

/** Public deadline rows — the single globally cached display query (feeds all banners) */
export const deadlines = ["deadlines"] as const;
/** Admin deadline rows (admin settings list) */
export const adminDeadlines = ["adminDeadlines"] as const;

// ---------------------------------------------------------------------------
// Public — Families (donor browse)
// ---------------------------------------------------------------------------

/** Public families list for donor browsing */
export const publicFamilies = ["publicFamilies"] as const;

// ---------------------------------------------------------------------------
// Donor — Cart (cash sponsorship checkout)
// ---------------------------------------------------------------------------

/** Donor's committed cart (in-progress pending cash claims) */
export const donorCart = ["donorCart"] as const;

// ---------------------------------------------------------------------------
// Public — Wish List
// ---------------------------------------------------------------------------

/** Public wish list for a family (pass id at call site) */
export const familyWishList = (id: number) => ["familyWishList", id] as const;

// ---------------------------------------------------------------------------
// Admin — Wishes
// ---------------------------------------------------------------------------

/** Admin wishes list */
export const adminWishes = ["adminWishes"] as const;
/** Single admin wish detail — matches useCrudManager's inline detail key shape. */
export const adminWishDetail = (id: number) => ["adminWishes", "detail", id] as const;
/** Wish-card sheet for all wishes assigned to the calling admin. */
export const adminWishCards = ["adminWishCards"] as const;

// ---------------------------------------------------------------------------
// Purchaser — Wishes
// ---------------------------------------------------------------------------

/** Purchaser's assigned wishes list */
export const purchaserWishes = ["purchaserWishes"] as const;
/** Single purchaser wish detail — matches useCrudManager's inline detail key shape. */
export const purchaserWishDetail = (id: number) => ["purchaserWishes", "detail", id] as const;
/** Wish-card sheet for all wishes assigned to the current purchaser. */
export const purchaserWishCards = ["purchaserWishCards"] as const;

// ---------------------------------------------------------------------------
// Delivery — Families
// ---------------------------------------------------------------------------

/** Delivery person's assigned families list */
export const deliveryFamilies = ["deliveryFamilies"] as const;
/** Packing slips for the delivery person's assigned families */
export const deliveryPackingSlips = ["deliveryPackingSlips"] as const;

// ---------------------------------------------------------------------------
// Donor — Self
// ---------------------------------------------------------------------------

/** Current donor user profile */
export const donorMe = ["donorMe"] as const;

// ---------------------------------------------------------------------------
// Donor — Claims
// ---------------------------------------------------------------------------

/** Donor's claims list */
export const donorClaims = ["donorClaims"] as const;
/** Single claim detail (pass id at call site) */
export const donorClaim = (id: number) => ["donorClaim", id] as const;

// ---------------------------------------------------------------------------
// Admin — Zeffy Payments (unmatched-payment reconciliation)
// ---------------------------------------------------------------------------

/** Admin Zeffy payment list (the local mirror table; page/filter at call site) */
export const adminZeffyPayments = ["adminZeffyPayments"] as const;
/** Admin Zeffy pending claims (match-modal grouped data) */
export const adminZeffyPendingClaims = ["adminZeffyPendingClaims"] as const;
/** Admin dashboard banner — unmatched Zeffy payments waiting for action */
export const adminZeffyUnmatchedSummary = ["adminZeffyUnmatchedSummary"] as const;

// ---------------------------------------------------------------------------
// Admin — Sponsorships (claims: active + cancelled)
// ---------------------------------------------------------------------------

/** Admin sponsorships list (status + pagination params passed at call site) */
export const adminClaims = ["adminClaims"] as const;

/**
 * Admin claim sponsors (distinct donors with active claims — dropdown
 * options). Admin-only endpoint: donor-side mutations that change the
 * sponsor set never fetch this query, so they don't invalidate it — the
 * admin wish list just refetches on its own staleTime.
 */
export const adminClaimSponsors = ["adminClaimSponsors"] as const;

// ---------------------------------------------------------------------------
// Admin — Thank-you emails (fulfilled sponsors + general-donation donors)
// ---------------------------------------------------------------------------

/** Admin thank-you donor list (filter/search/pagination params at call site) */
export const thankYouDonors = ["thankYouDonors"] as const;
