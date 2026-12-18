/**
 * Admin — Assigned Wish Cards
 *
 * Printable wish-card sheet covering every active wish assigned to the
 * calling admin ("My Assigned Gifts"): the shared WishCardsPage scoped to
 * the admin's own assignments. A `?wish_ids=` param restricts the sheet to
 * the selected wishes (single/batch print from the assigned-gifts list).
 * No family PII on the cards — display IDs only, so each card still matches
 * a gift to its family and person.
 */

import { WishCardsPage } from "../components/WishCardsPage";
import { adminBatchMarkPrinted, adminBatchUnmarkPrinted, adminGetWishCards } from "../lib/api";
import { adminWishCards, adminWishes } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";

export default function AdminAssignedWishCards() {
  return (
    <WishCardsPage
      listFn={adminGetWishCards}
      queryKey={adminWishCards}
      backTo={ROUTES.ADMIN_ASSIGNED_GIFTS}
      backLabel="My Assigned Gifts"
      title="My Wish Cards"
      markPrintedFn={(ids) => adminBatchMarkPrinted({ wish_ids: ids })}
      unmarkPrintedFn={(ids) => adminBatchUnmarkPrinted({ wish_ids: ids })}
      invalidationKeys={[adminWishes]}
    />
  );
}
