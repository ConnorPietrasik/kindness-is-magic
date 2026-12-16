/**
 * Admin — My Assigned Gifts
 *
 * Paginated list of wishes assigned to the current admin (mirrors the
 * purchaser view). Table, filters, dialogs, and the inline edit form live
 * in `AssignedGiftsView`; this page scopes the list to the admin via the
 * admin endpoint's `assigned_to_id` filter and renders the family cell as
 * a link to the admin family people page.
 */

import { Link, useNavigate } from "react-router-dom";
import {
  ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH,
  ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
  type AssignedGiftsListParams,
  AssignedGiftsView,
} from "../components/AssignedGifts";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { PageSpinner } from "../components/Spinner";
import { useAuth } from "../context/AuthContext";
import { useFamiliesDropdown } from "../hooks/useDropdowns";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  adminBatchMarkPrinted,
  adminBatchMarkPurchased,
  adminBatchMarkReceived,
  adminBatchUnmarkPrinted,
  adminGetWish,
  adminListWishes,
  adminMarkPrinted,
  adminMarkPurchased,
  adminUnmarkPrinted,
  adminUnmarkPurchased,
  adminUpdateWish,
} from "../lib/api";
import { adminPackingSlips, adminWishCards, adminWishes } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminAssignedGifts() {
  const { user } = useAuth();
  // Defer the data hooks until the user is known so the list query never
  // fires unscoped (before `assigned_to_id` is available).
  if (!user) return <PageSpinner />;
  return <AdminAssignedGiftsList userId={user.id} />;
}

function AdminAssignedGiftsList({ userId }: { userId: number }) {
  const navigate = useNavigate();
  const { familyMap } = useFamiliesDropdown();
  // useTableWidth syncs with the view's ColumnToggle via window events — the
  // view doesn't render <main>, so the width class applies here.
  const { widthClass } = useTableWidth("adminAssignedGifts");

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackLink to={ROUTES.DASHBOARD} label="Dashboard" />} />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          <AssignedGiftsView
            title="My Assigned Gifts"
            emptyMessage="No wishes assigned to you."
            rootKey={adminWishes}
            invalidationKeys={[adminWishes, adminPackingSlips, adminWishCards]}
            // Annotated param so the view can infer the response type from this arrow's return
            listFn={(params: AssignedGiftsListParams) => adminListWishes({ ...params, assigned_to_id: userId })}
            columnResourceKey="adminAssignedGifts"
            columnSearch={ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH}
            sortFields={ADMIN_ASSIGNED_GIFT_SORT_FIELDS}
            familyColumn={{ key: "family_name", sortable: true }}
            linkDisplayIds
            detailFn={adminGetWish}
            updateFn={adminUpdateWish}
            markPurchasedFn={adminMarkPurchased}
            unmarkPurchasedFn={adminUnmarkPurchased}
            batchMarkPurchasedFn={adminBatchMarkPurchased}
            batchMarkReceivedFn={adminBatchMarkReceived}
            markPrintedFn={adminMarkPrinted}
            unmarkPrintedFn={adminUnmarkPrinted}
            batchMarkPrintedFn={adminBatchMarkPrinted}
            batchUnmarkPrintedFn={adminBatchUnmarkPrinted}
            onPrintWishCards={(wishIds) => navigate(route.adminAssignedWishCards(wishIds))}
            onPrintAllWishCards={() => navigate(route.adminAssignedWishCards())}
            renderFamilyCell={(w) => (
              <Link to={route.adminFamilyPeople(w.family_id)} className="text-btn-start hover:underline">
                {familyMap[w.family_id] ?? `Family #${w.family_id}`}
              </Link>
            )}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}
