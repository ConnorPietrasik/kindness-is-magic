/** Purchaser — Wish Cards */

import { WishCardsPage } from "../components/WishCardsPage";
import { purchaserBatchMarkPrinted, purchaserBatchUnmarkPrinted, purchaserGetWishCards } from "../lib/api";
import { purchaserWishCards, purchaserWishes } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";

export default function PurchaserWishCards() {
  return (
    <WishCardsPage
      listFn={purchaserGetWishCards}
      queryKey={purchaserWishCards}
      backTo={ROUTES.PURCHASER_ASSIGNED_GIFTS}
      backLabel="Assigned Gifts"
      markPrintedFn={(ids) => purchaserBatchMarkPrinted({ wish_ids: ids })}
      unmarkPrintedFn={(ids) => purchaserBatchUnmarkPrinted({ wish_ids: ids })}
      invalidationKeys={[purchaserWishes]}
    />
  );
}
