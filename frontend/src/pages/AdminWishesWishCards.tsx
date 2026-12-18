/** Admin — Wish Cards (Manage Wishes selection) */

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
