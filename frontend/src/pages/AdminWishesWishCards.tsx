/**
 * Admin — Wish Cards (Manage Wishes selection)
 *
 * Printable wish-card sheet for the wishes selected on Manage Wishes —
 * any active wishes, assigned or not: the shared WishCardsPage scoped to
 * the page's `?wish_ids=` param. No family PII on the cards — display
 * IDs only, so each card still matches a gift to its family and person.
 */

import { WishCardsPage } from "../components/WishCardsPage";
import { adminBatchMarkPrinted, adminBatchUnmarkPrinted, adminGetWishCards } from "../lib/api";
import { adminWishCards, adminWishes } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";

export default function AdminWishesWishCards() {
  return (
    <WishCardsPage
      listFn={adminGetWishCards}
      queryKey={adminWishCards}
      backTo={ROUTES.ADMIN_WISHES}
      backLabel="Manage Wishes"
      markPrintedFn={(ids) => adminBatchMarkPrinted({ wish_ids: ids })}
      unmarkPrintedFn={(ids) => adminBatchUnmarkPrinted({ wish_ids: ids })}
      invalidationKeys={[adminWishes]}
    />
  );
}
