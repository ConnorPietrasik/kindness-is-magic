import { ROUTES } from "../lib/routes";

/** Dashboard navigation tile definition (drives the tile show/hide toggle). */
export interface DashboardTileDef {
  key: string; // stable slug used as the localStorage visibility key
  route: string; // destination — always a ROUTES constant
  icon: string;
  label: string;
  desc: string;
  visible: boolean; // shown by default; Reset restores the default-visible set
}

/**
 * Dashboard tiles per role. Defs order is the DEFAULT display order; a
 * user's custom order is a separate stored list of ALL tile keys (hidden
 * tiles included — they hold their slot), managed by useDashboardTiles.
 * The stored visibility list is a set, never an order. Only roles with an
 * entry here get the tile toggle. A tile's
 * `visible` flag sets its default — shown on first visit and restored by
 * Reset.
 */
export const DASHBOARD_TILES: Record<string, DashboardTileDef[]> = {
  admin: [
    { key: "users", route: ROUTES.ADMIN_USERS, icon: "👤", label: "Manage Users", desc: "Create, edit, delete users", visible: true },
    {
      key: "referrers",
      route: ROUTES.ADMIN_REFERRERS,
      icon: "👥",
      label: "Manage Referrers",
      desc: "Create, edit, delete referrers",
      visible: true,
    },
    {
      key: "families",
      route: ROUTES.ADMIN_FAMILIES,
      icon: "🏠",
      label: "Manage Families",
      desc: "Create, edit, delete families",
      visible: true,
    },
    { key: "people", route: ROUTES.ADMIN_PEOPLE, icon: "✨", label: "Manage People", desc: "Create, edit, delete people", visible: true },
    {
      key: "csv-upload",
      route: ROUTES.ADMIN_CSV_UPLOAD,
      icon: "📊",
      label: "CSV Import",
      desc: "Bulk-import referrers, families, people & users",
      visible: false, // mostly used for demo and testing — keep out of the way by default
    },
    {
      key: "invite-codes",
      route: ROUTES.ADMIN_INVITE_CODES,
      icon: "💌",
      label: "Invite Codes",
      desc: "View and revoke referrer invite codes",
      visible: true,
    },
    {
      key: "wish-review",
      route: ROUTES.ADMIN_WISH_REVIEW,
      icon: "📋",
      label: "Wish Approval",
      desc: "Approve or reject family wishes",
      visible: true,
    },
    {
      key: "deadlines",
      route: ROUTES.ADMIN_DEADLINES,
      icon: "📅",
      label: "Deadlines",
      desc: "Event deadlines: banners & enforcement",
      visible: true,
    },
    { key: "wishes", route: ROUTES.ADMIN_WISHES, icon: "🎁", label: "Manage Wishes", desc: "Assign & track gift purchases", visible: true },
    {
      key: "assigned-gifts",
      route: ROUTES.ADMIN_ASSIGNED_GIFTS,
      icon: "🛍️",
      label: "My Assigned Gifts",
      desc: "View and manage gifts assigned to you",
      visible: true,
    },
    {
      key: "assigned-wish-cards",
      route: ROUTES.ADMIN_ASSIGNED_WISH_CARDS,
      icon: "🎴",
      label: "My Wish Cards",
      desc: "Print wish cards for your assigned gifts",
      visible: true,
    },
    {
      key: "packing-slips",
      route: ROUTES.ADMIN_PACKING_SLIPS,
      icon: "📦",
      label: "Packing Slips",
      desc: "Print packing slips for volunteers",
      visible: true,
    },
    {
      key: "delivery-slips",
      route: ROUTES.ADMIN_DELIVERY_SLIPS,
      icon: "🚚",
      label: "Delivery Slips",
      desc: "Print delivery slips for drivers",
      visible: true,
    },
    {
      key: "wish-cards",
      route: ROUTES.ADMIN_WISH_CARDS,
      icon: "🗒️",
      label: "Blank Wish Cards",
      desc: "Print blank cards to fill in by hand",
      visible: true,
    },
    {
      key: "emails",
      route: ROUTES.ADMIN_EMAILS,
      icon: "📧",
      label: "Emails",
      desc: "Sent log, campaigns & unsubscribes",
      visible: true,
    },
    {
      key: "thank-you",
      route: ROUTES.ADMIN_THANK_YOU,
      icon: "🙏",
      label: "Thank-You Emails",
      desc: "Draft thanks for fulfilled sponsors & general donors",
      visible: true,
    },
    {
      key: "family-thanks",
      route: ROUTES.ADMIN_FAMILY_THANKS,
      icon: "💌",
      label: "Family Thank-Yous",
      desc: "Forward a family's note & photos to its sponsor",
      visible: true,
    },
    {
      key: "zeffy-payments",
      route: ROUTES.ADMIN_ZEFFY_PAYMENTS,
      icon: "💳",
      label: "Zeffy Payments",
      desc: "Review and match unmatched Zeffy donations",
      visible: true,
    },
    {
      key: "sponsorships",
      route: ROUTES.ADMIN_SPONSORSHIPS,
      icon: "💝",
      label: "Sponsorships",
      desc: "View active and cancelled sponsorships",
      visible: false, // ops path — keep out of the way by default
    },
    {
      key: "browse-families",
      route: ROUTES.PUBLIC_FAMILIES,
      icon: "🎯",
      label: "Browse Families",
      desc: "Browse and sponsor families",
      visible: true,
    },
  ],
};
