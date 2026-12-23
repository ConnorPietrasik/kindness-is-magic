/** Delivery — Dashboard */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { HandedOffDialog } from "../components/HandedOffDialog";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { PageSpinner } from "../components/Spinner";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { deliveryListFamilies, deliveryUpdateHandedOff } from "../lib/api";
import { deliveryFamilies } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { deliveryMethodLabel, deliveryTimeLabel, formatApiError, formatDateTime, formatDay } from "../lib/utils";
import type { DeliveryFamilySummary } from "../types";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function DeliveryDashboard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [handedOffTarget, setHandedOffTarget] = useState<DeliveryFamilySummary | null>(null);

  const {
    data: families,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: deliveryFamilies,
    queryFn: deliveryListFamilies,
  });

  const handedOffMut = useMutation({
    mutationFn: ({ familyId, handed_off_at }: { familyId: number; handed_off_at?: string | null }) =>
      deliveryUpdateHandedOff(familyId, { handed_off_at }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: deliveryFamilies });
      setHandedOffTarget(null);
      toast.success("Handed off saved");
    },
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
              <FamilyCard
                key={family.id}
                family={family}
                onMarkHandedOff={() => setHandedOffTarget(family)}
                onClearHandedOff={() => handedOffMut.mutate({ familyId: family.id, handed_off_at: "" })}
                clearing={handedOffMut.isPending}
              />
            ))}
          </div>
        )}
      </main>
      <MutationErrors mutations={[handedOffMut]} />
      <HandedOffDialog
        open={handedOffTarget != null}
        familyName={handedOffTarget?.family_name ?? ""}
        initialValue={handedOffTarget?.handed_off_at ?? new Date().toISOString()}
        onSubmit={(handedOffAt) => handedOffTarget && handedOffMut.mutate({ familyId: handedOffTarget.id, handed_off_at: handedOffAt })}
        onClear={
          handedOffTarget?.handed_off_at ? () => handedOffMut.mutate({ familyId: handedOffTarget.id, handed_off_at: "" }) : undefined
        }
        onCancel={() => setHandedOffTarget(null)}
        loading={handedOffMut.isPending}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* FamilyCard — info card for one assigned family                      */
/* ------------------------------------------------------------------ */

interface FamilyCardProps {
  family: DeliveryFamilySummary;
  onMarkHandedOff: () => void;
  onClearHandedOff: () => void;
  clearing: boolean;
}

function FamilyCard({ family, onMarkHandedOff, onClearHandedOff, clearing }: FamilyCardProps) {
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
          {family.handed_off_at && (
            <p className="mt-1 text-sm text-gray-500">
              <span className="font-normal text-slate-500">Handed off:</span> {formatDateTime(family.handed_off_at)}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={onMarkHandedOff}>
              {family.handed_off_at ? "Change handed-off time" : "Mark handed off"}
            </Button>
            {family.handed_off_at && (
              <Button type="button" variant="secondary" onClick={onClearHandedOff} loading={clearing}>
                Clear
              </Button>
            )}
          </div>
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
