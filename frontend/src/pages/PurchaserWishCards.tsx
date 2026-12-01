/**
 * Purchaser — Wish Cards
 *
 * Printable wish-card sheet covering every active wish assigned to the
 * current purchaser: the shared WishCardsPage scoped to the purchaser's
 * assigned gifts. A `?wish_ids=` param restricts the sheet to the selected
 * wishes (single/batch print from the assigned-gifts list). No family PII —
 * the cards are keyed by display IDs, exactly like the public sheet.
 */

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
