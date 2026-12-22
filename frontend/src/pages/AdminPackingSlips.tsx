/** Admin — Packing Slips */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../components/Button";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { type PackingSlipSize, PackingSlipSizeSelect, PackingSlipsView } from "../components/PackingSlips";
import { PageSpinner } from "../components/Spinner";

import { adminGetPackingSlips } from "../lib/api";
import { adminPackingSlips } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";

export default function AdminPackingSlips() {
  // Print density — local UI state, not persisted or URL-encoded
  const [size, setSize] = useState<PackingSlipSize>("compact");
  const [searchParams] = useSearchParams();
  const familyIdsParam = searchParams.get("family_ids");

  // Parse comma-separated family IDs or pass undefined for "all"
  const familyIds = familyIdsParam
    ? familyIdsParam
        .split(",")
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => !Number.isNaN(n))
    : undefined;

  const { data, isLoading, isError, error } = useQuery({
    queryKey: [...adminPackingSlips, familyIds],
    queryFn: () => adminGetPackingSlips(familyIds),
  });

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar
        left={<BackLink to={ROUTES.ADMIN_FAMILIES} label="Families" />}
        right={
          <div className="no-print flex items-center gap-2">
            <Button variant="secondary" onClick={() => window.print()}>
              🖨️ Print
            </Button>
          </div>
        }
      />

      <div className="no-print mx-auto flex max-w-5xl justify-end px-4 pt-4 sm:px-6">
        <PackingSlipSizeSelect value={size} onChange={setSize} />
      </div>

      <PackingSlipsView
        data={data}
        isError={isError}
        error={error}
        emptyMessage={familyIds ? "None of the selected families are ready for packing." : "No families are fully approved yet."}
        size={size}
      />
    </div>
  );
}
