/**
 * WishApprovalBadge — colored badge showing the family's wish approval status.
 *
 * Shared across admin, referrer, and family views.
 */

import type { WishApprovalStatus } from "../types";

const wishApprovalStatusColors: Record<WishApprovalStatus, string> = {
  entering_wishes: "bg-gray-100 text-gray-600",
  waiting_referrer: "bg-blue-100 text-blue-700",
  waiting_admin: "bg-amber-100 text-amber-700",
  fully_approved: "bg-emerald-100 text-emerald-700",
};

/** Badge labels — also used for the admin wishes filter options. */
export const WISH_APPROVAL_STATUS_LABELS: Record<WishApprovalStatus, string> = {
  entering_wishes: "Entering wishes",
  waiting_referrer: "Waiting referrer",
  waiting_admin: "Waiting admin",
  fully_approved: "Fully approved",
};

export function WishApprovalBadge({ status }: { status: WishApprovalStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${wishApprovalStatusColors[status]}`}>
      {WISH_APPROVAL_STATUS_LABELS[status]}
    </span>
  );
}
