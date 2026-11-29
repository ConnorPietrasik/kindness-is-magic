/**
 * Purchaser — Assigned Gifts
 *
 * Paginated list of wishes assigned to the current purchaser. Table,
 * filters, dialogs, and the inline edit form live in `AssignedGiftsView`;
 * this page renders the family cell as a link to the public wishlist
 * (only when the family is admin-locked — the public endpoint 404s
 * otherwise).
 *
 * Purchasers cannot unassign wishes or edit wish definitions.
 */

import { Link } from "react-router-dom";
import { AssignedGiftsView, PURCHASER_ASSIGNED_GIFT_SORT_FIELDS } from "../components/AssignedGifts";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  purchaserBatchMarkPurchased,
  purchaserGetWish,
  purchaserListWishes,
  purchaserMarkPurchased,
  purchaserUnmarkPurchased,
  purchaserUpdateWish,
} from "../lib/api";
import { purchaserWishCards, purchaserWishDetail, purchaserWishes } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function PurchaserAssignedGifts() {
  // useTableWidth syncs with the view's ColumnToggle via window events — the
  // view doesn't render <main>, so the width class applies here.
  const { widthClass } = useTableWidth("purchaserAssignedGifts");

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar
        left={<BackLink to={ROUTES.DASHBOARD} label="Dashboard" />}
        right={
          <Link
            to={ROUTES.PURCHASER_WISH_CARDS}
            className="no-print rounded-lg border border-white/30 bg-white/15 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/25"
          >
            Wish Cards
          </Link>
        }
      />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <AssignedGiftsView
          title="Assigned Gifts"
          emptyMessage="No wishes found."
          rootKey={purchaserWishes}
          detailKey={purchaserWishDetail}
          invalidationKeys={[purchaserWishes, purchaserWishCards]}
          listFn={purchaserListWishes}
          columnResourceKey="purchaserAssignedGifts"
          sortFields={PURCHASER_ASSIGNED_GIFT_SORT_FIELDS}
          familyColumn={{ key: "family_display_id", sortable: false }}
          detailFn={purchaserGetWish}
          updateFn={purchaserUpdateWish}
          markPurchasedFn={purchaserMarkPurchased}
          unmarkPurchasedFn={purchaserUnmarkPurchased}
          batchMarkPurchasedFn={purchaserBatchMarkPurchased}
          renderFamilyCell={(w) =>
            w.wish_approval_status === "fully_approved" ? (
              <Link to={route.familyWishList(w.family_id)} className="text-btn-start hover:underline">
                {w.family_display_id}
              </Link>
            ) : (
              <span>{w.family_display_id}</span>
            )
          }
        />
      </main>
    </div>
  );
}
