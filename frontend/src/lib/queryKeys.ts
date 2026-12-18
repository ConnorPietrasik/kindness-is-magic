/** Centralised React Query key definitions. */

// Auth

export const auth = ["auth"] as const;

// Admin — Referrers

export const adminReferrers = ["adminReferrers"] as const;
export const adminDeletedReferrers = ["adminDeletedReferrers"] as const;
export const adminReferrerDetail = (id: string) => ["adminReferrers", id] as const;

// Admin — Families

export const adminFamilies = ["adminFamilies"] as const;
export const adminDeletedFamilies = ["adminDeletedFamilies"] as const;
export const adminFamilyDetail = (id: string) => ["adminFamilies", id] as const;

// Admin — Families scoped to a referrer

export const adminReferrerFamilies = (id: string) => ["adminReferrerFamilies", id] as const;
/** Key prefix for all referrer-scoped family lists (invalidate every referrer's list) */
export const adminReferrerFamiliesAll = ["adminReferrerFamilies"] as const;
export const adminDeletedReferrerFamilies = (id: string) => ["adminDeletedReferrerFamilies", id] as const;
/** Key prefix for all referrer-scoped deleted-family lists (invalidate every referrer's list) */
export const adminDeletedReferrerFamiliesAll = ["adminDeletedReferrerFamilies"] as const;

// Admin — People

export const adminPeople = ["adminPeople"] as const;
export const adminDeletedPeople = ["adminDeletedPeople"] as const;

// Admin — People scoped to a family

export const adminFamilyPeople = (id: string) => ["adminFamilyPeople", id] as const;
export const adminDeletedFamilyPeople = (id: string) => ["adminDeletedFamilyPeople", id] as const;

// Admin — Users

export const adminUsers = ["adminUsers"] as const;
export const adminDeletedUsers = ["adminDeletedUsers"] as const;

// Admin — Invite Codes

export const adminInvites = ["adminInvites"] as const;

// Admin — Sent Email Log

export const adminSentEmails = ["adminSentEmails"] as const;

/** One sent-email log row in full (history drill-in) — nested under the list key. */
export const adminSentEmail = (id: number) => ["adminSentEmails", id] as const;

// Admin — Received Email Inbox

export const adminReceivedEmails = ["adminReceivedEmails"] as const;

/** One received email in full (inbox drill-in) — nested under the list key. */
export const adminReceivedEmail = (id: number) => ["adminReceivedEmails", id] as const;

export const adminReceivedUnreadSummary = ["adminReceivedUnreadSummary"] as const;

/** The configured sending identity (From line) — env-driven, cache forever. */
export const adminEmailSender = ["adminEmailSender"] as const;

/** The email template gallery — a static server registry, cache forever. */
export const adminEmailTemplates = ["adminEmailTemplates"] as const;

export const adminEmailUnsubscribes = ["adminEmailUnsubscribes"] as const;

export const adminEmailCampaigns = ["adminEmailCampaigns"] as const;

/** One campaign's detail (recipients page) — nested under the list key. */
export const adminEmailCampaign = (id: number) => ["adminEmailCampaigns", id] as const;

export const adminEmailCampaignPreview = (selection: { roles: string[]; segments: string[]; extra_emails: string[] }) =>
  ["adminEmailCampaigns", "preview", selection] as const;

/**
 * The email picture library. Every composer that can insert an image reads
 * it through this key, so an upload (or a hide) invalidates one cache entry
 * and every open composer picks the change up.
 */
export const adminEmailImages = ["adminEmailImages"] as const;

// Admin — Dropdown lookups

export const adminReferrersDropdown = ["adminReferrersDropdown"] as const;
export const adminFamiliesDropdown = ["adminFamiliesDropdown"] as const;
export const adminUsersDropdown = ["adminUsersDropdown"] as const;
/** User dropdown, separated by role filter (e.g. "delivery" vs "admin,purchaser") so caches don't collide */
export const adminUsersDropdownRoles = (roles: string) => [...adminUsersDropdown, roles] as const;

// Referrer — Self

export const referrerMe = ["referrerMe"] as const;

// Referrer — Families

export const referrerFamilies = ["referrerFamilies"] as const;
/** Key prefix for a single referrer family detail (invalidate all details) */
export const referrerFamily = ["referrerFamily"] as const;
export const referrerFamilyDetail = (id: string) => ["referrerFamily", id] as const;

// Referrer — People within a family

export const referrerFamilyPeople = (id: string) => ["referrerFamilyPeople", id] as const;

// Referrer — Pending verification

export const pendingFamilies = ["pendingFamilies"] as const;

// Referrer — Sent invite emails

export const referrerInviteEmails = ["referrerInviteEmails"] as const;

// Referrer — Wish Review Queue

export const referrerReviewQueue = ["referrerReviewQueue"] as const;

// Family — Self

export const familyMe = ["familyMe"] as const;

// Family — People

export const familyPeople = ["familyPeople"] as const;

// Admin — Wish Review Queue

export const adminReviewQueue = ["adminReviewQueue"] as const;

// Admin — Packing Slips

/** Packing slips for printing (static key — params handled inline) */
export const adminPackingSlips = ["adminPackingSlips"] as const;
/** Delivery slips for printing (static key — params handled inline) */
export const adminDeliverySlips = ["adminDeliverySlips"] as const;

// Deadlines

/** Public deadline rows — the single globally cached display query (feeds all banners) */
export const deadlines = ["deadlines"] as const;
export const adminDeadlines = ["adminDeadlines"] as const;

// Public — Families (donor browse)

export const publicFamilies = ["publicFamilies"] as const;

// Donor — Cart (cash sponsorship checkout)

export const donorCart = ["donorCart"] as const;

// Public — Wish List

export const familyWishList = (id: number) => ["familyWishList", id] as const;

// Admin — Wishes

export const adminWishes = ["adminWishes"] as const;
/** Single admin wish detail — matches useCrudManager's inline detail key shape. */
export const adminWishDetail = (id: number) => ["adminWishes", "detail", id] as const;
export const adminWishCards = ["adminWishCards"] as const;

// Purchaser — Wishes

export const purchaserWishes = ["purchaserWishes"] as const;
/** Single purchaser wish detail — matches useCrudManager's inline detail key shape. */
export const purchaserWishDetail = (id: number) => ["purchaserWishes", "detail", id] as const;
export const purchaserWishCards = ["purchaserWishCards"] as const;

// Delivery — Families

export const deliveryFamilies = ["deliveryFamilies"] as const;

// Donor — Self

export const donorMe = ["donorMe"] as const;

// Donor — Claims

export const donorClaims = ["donorClaims"] as const;
export const donorClaim = (id: number) => ["donorClaim", id] as const;

// Admin — Zeffy Payments (unmatched-payment reconciliation)

export const adminZeffyPayments = ["adminZeffyPayments"] as const;
export const adminZeffyPendingClaims = ["adminZeffyPendingClaims"] as const;
export const adminZeffyUnmatchedSummary = ["adminZeffyUnmatchedSummary"] as const;

// Admin — Sponsorships (claims: active + cancelled)

export const adminClaims = ["adminClaims"] as const;

/**
 * Admin claim sponsors (distinct donors with active claims — dropdown
 * options). Admin-only endpoint: donor-side mutations that change the
 * sponsor set never fetch this query, so they don't invalidate it — the
 * admin wish list just refetches on its own staleTime.
 */
export const adminClaimSponsors = ["adminClaimSponsors"] as const;

// Admin — Thank-you emails (fulfilled sponsors + general-donation donors)

export const thankYouDonors = ["thankYouDonors"] as const;
