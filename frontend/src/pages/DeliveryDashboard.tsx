/** Delivery — Dashboard */

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { HeaderBar } from "../components/HeaderBar";
import { PageSpinner } from "../components/Spinner";
import { useAuth } from "../context/AuthContext";
import { deliveryListFamilies } from "../lib/api";
import { deliveryFamilies } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { deliveryMethodLabel, deliveryTimeLabel, formatApiError, formatDay } from "../lib/utils";
import type { DeliveryFamilySummary } from "../types";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function DeliveryDashboard() {
  const { user } = useAuth();

  const {
    data: families,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: deliveryFamilies,
    queryFn: deliveryListFamilies,
  });

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        {/* Welcome */}
        <Card className="mb-6">
          <h2 className="text-lg font-semibold text-gray-900">Welcome, {user?.display_name ?? "Delivery Person"}!</h2>
          <p className="mt-1 text-sm text-gray-500">
            You are assigned to <strong>{families?.length ?? 0}</strong> famil{families?.length !== 1 ? "ies" : "y"}.
          </p>
        </Card>

        {/* Slip shortcut */}
        <div className="mb-6">
          <Link to={ROUTES.DELIVERY_SLIPS}>
            <Button className="w-full sm:w-auto">🚚 View delivery slips</Button>
          </Link>
        </div>

        {/* Assigned families */}
        <h3 className="mb-3 text-base font-semibold text-gray-900">Assigned Families</h3>

        {isError || !families ? (
          <Card>
            <p className="py-8 text-center text-gray-400">{formatApiError(error, "Unable to load families. Please try again.")}</p>
          </Card>
        ) : families.length === 0 ? (
          <Card>
            <p className="py-8 text-center text-gray-400">No families assigned yet. Contact an admin to get started.</p>
          </Card>
        ) : (
          <div className="space-y-3">
            {families.map((family) => (
              <FamilyCard key={family.id} family={family} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* FamilyCard — info card for one assigned family                      */
/* ------------------------------------------------------------------ */

interface FamilyCardProps {
  family: DeliveryFamilySummary;
}

function FamilyCard({ family }: FamilyCardProps) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          {/* flex-wrap: the method pill drops to its own line rather than
              shattering the header. */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold text-gray-900">{family.family_name}</span>
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700">#{family.display_id}</span>
            {family.delivery_method && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                {/* Labelled like the slip's "Method:" line — an unlabelled pill next to the
                    display ID reads as a status, and a screen reader hears the value alone. */}
                <span className="font-normal text-slate-500">Method:</span> {deliveryMethodLabel(family.delivery_method)}
              </span>
            )}
          </div>
          {(family.delivery_date || family.delivery_time) && (
            <p className="mt-1 text-sm text-gray-500">
              <span className="font-normal text-slate-500">Delivery:</span>{" "}
              {[
                family.delivery_date ? formatDay(family.delivery_date) : null,
                family.delivery_time ? deliveryTimeLabel(family.delivery_time) : null,
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
          <div className="mt-1 space-y-0.5 text-sm text-gray-500">
            <p className="truncate">{family.address}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>{family.contact_name}</span>
              {family.phone_number && <span>{family.phone_number}</span>}
              <span>{family.person_count === 1 ? "1 person" : `${family.person_count} people`}</span>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
