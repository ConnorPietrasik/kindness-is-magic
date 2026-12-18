/** Admin — Assigned Wish Cards */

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
