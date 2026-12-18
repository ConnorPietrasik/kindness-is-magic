/** Purchaser — Assigned Gifts */

import { Link, useNavigate } from "react-router-dom";
import { AssignedGiftsView, PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH, PURCHASER_ASSIGNED_GIFT_SORT_FIELDS } from "../components/AssignedGifts";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  purchaserBatchMarkPrinted,
  purchaserBatchMarkPurchased,
  purchaserBatchMarkReceived,
  purchaserBatchUnmarkPrinted,
  purchaserGetWish,
  purchaserListWishes,
  purchaserMarkPrinted,
  purchaserMarkPurchased,
  purchaserUnmarkPrinted,
  purchaserUnmarkPurchased,
  purchaserUpdateWish,
} from "../lib/api";
import { purchaserWishCards, purchaserWishes } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function PurchaserAssignedGifts() {
  const navigate = useNavigate();
  // useTableWidth syncs with the view's ColumnToggle via window events — the
  // view doesn't render <main>, so the width class applies here.
  const { widthClass } = useTableWidth("purchaserAssignedGifts");

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackLink to={ROUTES.DASHBOARD} label="Dashboard" />} />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          <AssignedGiftsView
            title="Assigned Gifts"
            emptyMessage="No wishes found."
            rootKey={purchaserWishes}
            invalidationKeys={[purchaserWishes, purchaserWishCards]}
            listFn={purchaserListWishes}
            columnResourceKey="purchaserAssignedGifts"
            columnSearch={PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH}
            sortFields={PURCHASER_ASSIGNED_GIFT_SORT_FIELDS}
            familyColumn={{ key: "family_display_id", sortable: false }}
            linkDisplayIds={false}
            detailFn={purchaserGetWish}
            updateFn={purchaserUpdateWish}
            markPurchasedFn={purchaserMarkPurchased}
            unmarkPurchasedFn={purchaserUnmarkPurchased}
            batchMarkPurchasedFn={purchaserBatchMarkPurchased}
            batchMarkReceivedFn={purchaserBatchMarkReceived}
            markPrintedFn={purchaserMarkPrinted}
            unmarkPrintedFn={purchaserUnmarkPrinted}
            batchMarkPrintedFn={purchaserBatchMarkPrinted}
            batchUnmarkPrintedFn={purchaserBatchUnmarkPrinted}
            onPrintWishCards={(wishIds) => navigate(route.purchaserWishCards(wishIds))}
            onPrintAllWishCards={() => navigate(route.purchaserWishCards())}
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
        </FitWidthProvider>
      </main>
    </div>
  );
}
