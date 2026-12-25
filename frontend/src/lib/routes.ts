import type { UserRole } from "../types";

/**
 * ROUTES — centralised route path constants.
 *
 * All hardcoded path strings in <Route> definitions, <Navigate>,
 * <Link>, and programmatic navigation should reference these exports
 * instead of inline strings.
 */
export const ROUTES = {
  // ── Public ──────────────────────────────────────────────────
  LOGIN: "/login",
  FORGOT_PASSWORD: "/forgot-password",
  RESET_PASSWORD: "/reset-password/:token",
  REFERRER_SELF_REGISTER: "/register-referrer",
  FAMILY_SELF_REGISTER: "/register-family",
  DONOR_SELF_REGISTER: "/register-donor",

  // ── Dashboard (all authenticated roles) ────────────────────
  DASHBOARD: "/dashboard",

  // ── Admin ──────────────────────────────────────────────────
  ADMIN_USERS: "/admin/users",
  ADMIN_REFERRERS: "/admin/referrers",
  ADMIN_REFERRER_FAMILIES: "/admin/referrers/:id/families",
  ADMIN_INVITE_CODES: "/admin/invite-codes",
  ADMIN_FAMILIES: "/admin/families",
  ADMIN_FAMILY_PEOPLE: "/admin/families/:id/people",
  ADMIN_PEOPLE: "/admin/people",
  ADMIN_CSV_UPLOAD: "/admin/csv-upload",
  ADMIN_WISH_REVIEW: "/admin/wish-review",
  ADMIN_DEADLINES: "/admin/deadlines",
  ADMIN_PACKING_SLIPS: "/admin/packing-slips",
  ADMIN_DELIVERY_SLIPS: "/admin/delivery-slips",
  ADMIN_WISH_CARDS: "/admin/wish-cards",
  ADMIN_WISHES: "/admin/wishes",
  // Wish cards for a selection made on Manage Wishes (any active wishes).
  ADMIN_WISHES_WISH_CARDS: "/admin/wishes/wish-cards",
  ADMIN_ASSIGNED_GIFTS: "/admin/assigned-gifts",
  ADMIN_ASSIGNED_WISH_CARDS: "/admin/assigned-wish-cards",
  // One page, tabs (sent log / campaigns / unsubscribes) selected
  // by a ?tab= query param — see pages/AdminEmails.tsx.
  ADMIN_EMAILS: "/admin/emails",
  ADMIN_ZEFFY_PAYMENTS: "/admin/zeffy-payments",
  ADMIN_SPONSORSHIPS: "/admin/sponsorships",
  // One page, tabs (donors / family thank-yous) selected
  // by a ?tab= query param — see pages/AdminThankYou.tsx.
  ADMIN_THANK_YOU: "/admin/thank-you",

  // ── Referrer self-service ─────────────────────────────────
  REFERRER_FAMILIES: "/referrer/families",
  REFERRER_FAMILY_DETAIL: "/referrer/families/:id",
  REFERRER_FAMILY_INVITES: "/referrer/family-invites",
  REFERRER_WISH_REVIEW: "/referrer/wish-review",

  // ── Family self-service ───────────────────────────────────
  FAMILY_DASHBOARD: "/family/dashboard",
  FAMILY_PEOPLE: "/family/people",

  // ── Purchaser self-service ────────────────────────────────
  PURCHASER_ASSIGNED_GIFTS: "/purchaser/assigned-gifts",
  PURCHASER_WISH_CARDS: "/purchaser/wish-cards",

  // ── Delivery self-service ────────────────────────────────
  DELIVERY_DASHBOARD: "/delivery",
  DELIVERY_SLIPS: "/delivery/delivery-slips",

  // ── Donor self-service ───────────────────────────────────
  DONOR_CLAIMS: "/donor/claims",
  DONOR_CLAIM_DETAIL: "/donor/claims/:id",
  DONOR_CART: "/donor/cart",

  // ── Help (per-role user guides) ───────────────────────────────
  // /help is authenticated (redirects to the visitor's own guide); the
  // donor guide is public so prospects can read it before registering.
  HELP: "/help",
  HELP_ADMIN: "/help/admin",
  HELP_REFERRER: "/help/referrer",
  HELP_FAMILY: "/help/family",
  HELP_PURCHASER: "/help/purchaser",
  HELP_DELIVERY: "/help/delivery",
  HELP_DONOR: "/help/donor",

  // ── Public ────────────────────────────────────────────────
  HOME: "/home",
  PRIVACY: "/privacy",
  FINANCIALS: "/financials",
  WISH_LIST_GUIDE: "/wish-list-guide",
  PUBLIC_FAMILIES: "/families",
  FAMILY_WISH_LIST: "/families/:id/wish-list",
  FAMILY_WISH_CARDS: "/families/:id/wish-cards",

  // ── Root ──────────────────────────────────────────────────
  ROOT: "/",
} as const;

/**
 * ROLE_HOME — each authenticated role's home route: where the user lands
 * after login and where the header logo/title links to. Both the root
 * redirect and the header must agree on this map.
 */
export const ROLE_HOME: Record<UserRole, string> = {
  admin: ROUTES.DASHBOARD,
  donor: ROUTES.DASHBOARD,
  referrer: ROUTES.DASHBOARD,
  family: ROUTES.FAMILY_DASHBOARD,
  purchaser: ROUTES.PURCHASER_ASSIGNED_GIFTS,
  delivery: ROUTES.DELIVERY_DASHBOARD,
};

/**
 * ROLE_GUIDE — each role's help page (the destination /help redirects to).
 * Single source of truth for the /help redirect (HelpRedirect).
 */
export const ROLE_GUIDE: Record<UserRole, string> = {
  admin: ROUTES.HELP_ADMIN,
  donor: ROUTES.HELP_DONOR,
  referrer: ROUTES.HELP_REFERRER,
  family: ROUTES.HELP_FAMILY,
  purchaser: ROUTES.HELP_PURCHASER,
  delivery: ROUTES.HELP_DELIVERY,
};

/**
 * Dynamic route builders (return strings ready for <Navigate to=...> or
 * useNavigate()).
 */
export const route = {
  resetPassword: (token: string) => `/reset-password/${token}`,
  referrerFamilyDetail: (id: number | string) => `/referrer/families/${id}`,
  adminReferrerFamilies: (id: number | string) => `/admin/referrers/${id}/families`,
  adminFamilyPeople: (id: number | string) => `/admin/families/${id}/people`,
  familyWishList: (id: number | string) => `/families/${id}/wish-list`,
  familyWishCards: (id: number | string) => `/families/${id}/wish-cards`,
  adminPackingSlips: (familyIds?: number[]) =>
    familyIds && familyIds.length > 0 ? `/admin/packing-slips?family_ids=${familyIds.join(",")}` : "/admin/packing-slips",
  adminDeliverySlips: (familyIds?: number[]) =>
    familyIds && familyIds.length > 0 ? `/admin/delivery-slips?family_ids=${familyIds.join(",")}` : "/admin/delivery-slips",
  // Wish-card sheets — with *wishIds* the sheet is restricted to those wishes
  // (single/batch print); without, it covers the user's whole assignment.
  purchaserWishCards: (wishIds?: number[]) =>
    wishIds && wishIds.length > 0 ? `${ROUTES.PURCHASER_WISH_CARDS}?wish_ids=${wishIds.join(",")}` : ROUTES.PURCHASER_WISH_CARDS,
  adminAssignedWishCards: (wishIds?: number[]) =>
    wishIds && wishIds.length > 0 ? `${ROUTES.ADMIN_ASSIGNED_WISH_CARDS}?wish_ids=${wishIds.join(",")}` : ROUTES.ADMIN_ASSIGNED_WISH_CARDS,
  // Manage Wishes selection print — always navigated with a non-empty selection.
  adminWishesWishCards: (wishIds: number[]) => `${ROUTES.ADMIN_WISHES_WISH_CARDS}?wish_ids=${wishIds.join(",")}`,
  donorClaimDetail: (id: number | string) => `/donor/claims/${id}`,
  // The Emails page's Templates tab, opened on one entry (`key` is a registry
  // key from the backend's `app/email_examples.py`) — the sent log links a row
  // whose body isn't stored to the template it was built from.
  adminEmailTemplate: (key: string) => `${ROUTES.ADMIN_EMAILS}?tab=templates&template=${encodeURIComponent(key)}`,
  // The Thank-You Emails page's Family Thank-Yous tab.
  adminFamilyThanks: () => `${ROUTES.ADMIN_THANK_YOU}?tab=family`,
};
