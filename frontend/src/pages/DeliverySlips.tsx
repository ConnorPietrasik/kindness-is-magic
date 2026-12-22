/** Delivery — Delivery Slips */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../components/Button";
import { type DeliverySlipSize, DeliverySlipSizeSelect, DeliverySlipsView } from "../components/DeliverySlips";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { PageSpinner } from "../components/Spinner";
import { deliveryListFamilies } from "../lib/api";
import { deliveryFamilies } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";

export default function DeliverySlips() {
  // Print density — local UI state, not persisted or URL-encoded
  const [size, setSize] = useState<DeliverySlipSize>("compact");
  const { data, isLoading, isError, error } = useQuery({
    queryKey: deliveryFamilies,
    queryFn: deliveryListFamilies,
  });

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar
        left={<BackLink to={ROUTES.DELIVERY_DASHBOARD} label="Dashboard" />}
        right={
          <div className="no-print flex items-center gap-2">
            <DeliverySlipSizeSelect value={size} onChange={setSize} />
            <Button variant="secondary" onClick={() => window.print()}>
              🖨️ Print
            </Button>
          </div>
        }
      />

      <DeliverySlipsView data={data} isError={isError} error={error} emptyMessage="No families are assigned to you yet." size={size} />
    </div>
  );
}
