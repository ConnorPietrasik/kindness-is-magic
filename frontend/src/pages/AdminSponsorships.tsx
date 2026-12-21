/** Admin — Sponsorships */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ColumnHeader } from "../components/ColumnHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DisplayId } from "../components/DisplayId";
import { DraggableTh } from "../components/DraggableTh";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { ReassignDonorDialog } from "../components/ReassignDonorDialog";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "../components/Table";
import { FilterField, TableToolbar, ViewControls } from "../components/TableToolbar";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import { adminGetUsersDropdown, adminListClaims, adminReassignClaimDonor, adminRestoreClaim, donorFulfillClaim } from "../lib/api";
import {
  adminClaimSponsors,
  adminClaims,
  adminPackingSlips,
  adminUsersDropdownRoles,
  adminWishCards,
  adminWishes,
  adminZeffyPendingClaims,
  donorCart,
  donorClaim,
  donorClaims,
  familyWishList,
  publicFamilies,
  thankYouDonors,
} from "../lib/queryKeys";
import { route } from "../lib/routes";
import { formatDateTime } from "../lib/utils";
import { type AdminClaim, type AdminClaimsListParams, fulfillBlockedReason, isFulfillable, isPendingCash } from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 280 };

/** Roles that can hold a sponsorship — the reassign donor picker. */
const CLAIM_CAPABLE_ROLES = "admin,referrer,purchaser,donor";

// Mirrors the backend's claim lifecycle buckets, which follow the Status
// column's precedence. "All" is the default and the only view that shows every
// row — "active" no longer means "not cancelled", so no single option (or pair
// of them) covers the whole table.
const STATUS_FILTERS: { value: "" | "active" | "fulfilled" | "cancelled"; label: string }[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "cancelled", label: "Cancelled" },
];

/**
 * Backend sort field per column key — a key absent here renders a plain-text
 * header. Note these are not the column registry's field names: `COLUMN_FIELD_MAP`
 * lists the fields a cell *renders* (the Status cell reads three, including the
 * payment refinement), while the sort orders by the derived lifecycle rank.
 */
const COLUMN_SORT_FIELD: Record<string, string> = {
  donor_name: "donor_display_name",
  donor_email: "donor_email",
  // Family ID sorts/filters by the family's display ID (hierarchy order, segment-aware prefix).
  family_id: "display_id",
  family_name: "family_name",
  commitment: "commitment_type",
  sponsorship_status: "sponsorship_status",
};

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

interface AdminSponsorshipsView {
  status: "" | "active" | "fulfilled" | "cancelled";
  search: string;
  sortField: string;
  displayId: string;
  familyName: string;
}

const DEFAULT_VIEW: AdminSponsorshipsView = { status: "", search: "", sortField: "", displayId: "", familyName: "" };

// Sorts the API accepts: the backend's CLAIM_SORT_FIELDS plus `display_id`,
// which the claims route special-cases (the Family ID column sorts by it).
const SORT_FIELDS = [
  "donor_display_name",
  "donor_email",
  "family_name",
  "commitment_type",
  "created_at",
  "paid_at",
  "deleted_at",
  "sponsorship_status",
  "id",
  "display_id",
] as const;

function sanitizeView(raw: unknown): Partial<AdminSponsorshipsView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  let sortField: string | undefined;
  if (typeof r.sortField === "string" && r.sortField !== "") {
    const field = r.sortField.startsWith("-") ? r.sortField.slice(1) : r.sortField;
    if ((SORT_FIELDS as readonly string[]).includes(field)) sortField = r.sortField;
  }
  return {
    status: r.status === "active" || r.status === "fulfilled" || r.status === "cancelled" ? r.status : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
    displayId: typeof r.displayId === "string" ? r.displayId : undefined,
    familyName: typeof r.familyName === "string" ? r.familyName : undefined,
    sortField,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function AdminSponsorships() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const pagination = usePagination({ storageKey: "adminSponsorships", defaultPageSize: 50 });
  const [view, setView] = usePersistentState(listViewKey("adminSponsorships", "filters"), DEFAULT_VIEW, sanitizeView);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminSponsorships");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminSponsorships", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminSponsorships", STATIC_COLUMN_WIDTHS);
  const { widthClass, fitColumns } = useTableWidth("adminSponsorships");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  // Claim whose restore is awaiting confirmation (null = closed)
  const [restoreConfirm, setRestoreConfirm] = useState<AdminClaim | null>(null);
  // Claim whose fulfillment is awaiting confirmation (null = closed)
  const [fulfillConfirm, setFulfillConfirm] = useState<AdminClaim | null>(null);
  // Claim whose donor is being changed (null = closed)
  const [reassignTarget, setReassignTarget] = useState<AdminClaim | null>(null);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));
  const debouncedDisplayId = useDebouncedState(view.displayId, 1000, () => pagination.goToPage(1));
  const debouncedFamilyName = useDebouncedState(view.familyName, 1000, () => pagination.goToPage(1));

  // Sort: clicking a column header cycles asc → desc → clear
  const handleSortClick = (field: string) => {
    setView((prev) => {
      if (prev.sortField === field) return { ...prev, sortField: `-${field}` };
      if (prev.sortField === `-${field}`) return { ...prev, sortField: "" };
      return { ...prev, sortField: field };
    });
    pagination.goToPage(1);
  };

  function handleClearView() {
    setView(DEFAULT_VIEW);
    pagination.resetPage();
  }

  const isViewNonDefault =
    view.status !== "" ||
    view.search !== "" ||
    view.displayId !== "" ||
    view.familyName !== "" ||
    view.sortField !== "" ||
    pagination.page !== pagination.defaultPage;

  const listParams = useMemo<AdminClaimsListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      status: view.status || undefined,
      search: debouncedSearch || undefined,
      sort: view.sortField || undefined,
      display_id: debouncedDisplayId || undefined,
      family_name: debouncedFamilyName || undefined,
    }),
    [pagination.params, apiColumns, view.status, debouncedSearch, view.sortField, debouncedDisplayId, debouncedFamilyName]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...adminClaims, listParams],
    queryFn: () => adminListClaims(listParams),
    staleTime: 0, // mutable list — always refetch when viewed (global default is 5min)
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const claims = listData?.claims ?? [];

  const restoreMut = useMutation({
    mutationFn: (claimId: number) => adminRestoreClaim(claimId),
    onSuccess: (restored) => {
      // Restoring re-claims the family — refresh the public lists too
      queryClient.invalidateQueries({ queryKey: adminClaims });
      queryClient.invalidateQueries({ queryKey: publicFamilies });
      queryClient.invalidateQueries({ queryKey: familyWishList(restored.family.id) });
      // Restoring re-activates the sponsorship — the donor is a sponsor again
      queryClient.invalidateQueries({ queryKey: adminClaimSponsors });
    },
  });

  const {
    data: donorOptions,
    isLoading: donorOptionsLoading,
    isError: donorOptionsError,
  } = useQuery({
    queryKey: adminUsersDropdownRoles(CLAIM_CAPABLE_ROLES),
    queryFn: () => adminGetUsersDropdown(CLAIM_CAPABLE_ROLES),
    enabled: reassignTarget !== null,
  });

  const reassignMut = useMutation({
    mutationFn: ({ claimId, donorUserId }: { claimId: number; donorUserId: number }) => adminReassignClaimDonor(claimId, donorUserId),
    onSuccess: (data, variables) => {
      // The sponsorship follows its new donor everywhere donor-keyed
      queryClient.invalidateQueries({ queryKey: adminClaims });
      queryClient.invalidateQueries({ queryKey: adminClaimSponsors });
      queryClient.invalidateQueries({ queryKey: donorClaims });
      queryClient.invalidateQueries({ queryKey: donorClaim(variables.claimId) });
      queryClient.invalidateQueries({ queryKey: donorCart });
      queryClient.invalidateQueries({ queryKey: publicFamilies });
      queryClient.invalidateQueries({ queryKey: familyWishList(data.family.id) });
      queryClient.invalidateQueries({ queryKey: thankYouDonors });
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminZeffyPendingClaims });
    },
  });

  const fulfillMut = useMutation({
    mutationFn: (claimId: number) => donorFulfillClaim(claimId),
    onSuccess: (fulfilled) => {
      // Fulfilling closes the sponsorship out everywhere it is counted
      queryClient.invalidateQueries({ queryKey: adminClaims });
      queryClient.invalidateQueries({ queryKey: thankYouDonors });
      queryClient.invalidateQueries({ queryKey: publicFamilies });
      queryClient.invalidateQueries({ queryKey: familyWishList(fulfilled.family.id) });
      // The donor's own view of the claim — an admin can fulfill their own.
      queryClient.invalidateQueries({ queryKey: donorClaims });
      queryClient.invalidateQueries({ queryKey: donorClaim(fulfilled.id) });
      if (fulfilled.commitment_type === "gifts") {
        // Fulfilling stamps received_at on the family's wishes (backend).
        queryClient.invalidateQueries({ queryKey: adminWishes });
        queryClient.invalidateQueries({ queryKey: adminPackingSlips });
        queryClient.invalidateQueries({ queryKey: adminWishCards });
      }
    },
  });

  if (isLoading) return <PageSpinner />;

  /** Restorable on the server: cash + unpaid (cancelled is implied by the row). */
  const isRestorable = (claim: AdminClaim) => claim.commitment_type === "cash" && claim.paid_at == null;

  const restoreHint = (claim: AdminClaim) =>
    claim.commitment_type === "gifts" ? "Gift sponsorships cannot be restored" : "Paid sponsorships cannot be restored";

  const sponsorshipLabels: Record<string, string> = columnLabels(defs);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6">
            <h2 className="text-xl font-bold text-violet-950">Sponsorships</h2>
          </div>

          {/* Filters + view controls */}
          <TableToolbar
            clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
            actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminSponsorships" />}
          >
            <FilterField label="Donor name, email or family name" className="min-w-56 flex-1">
              <FilterInput
                className="w-full"
                placeholder="Donor name, email or family name…"
                ariaLabel="Donor name, email or family name"
                value={view.search}
                onChange={(search) => setView((v) => ({ ...v, search }))}
              />
            </FilterField>

            <FilterField label="Status">
              <FilterSelect
                ariaLabel="Sponsorship status filter"
                value={view.status}
                onChange={(status) => {
                  setView((v) => ({ ...v, status }));
                  pagination.goToPage(1);
                }}
                options={STATUS_FILTERS}
              />
            </FilterField>
          </TableToolbar>

          {/* Info note */}
          <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
            All sponsorships — active, fulfilled and cancelled (cancelled includes lapsed cash payment windows). Cancelled sponsorships are
            hidden everywhere else; restoring an unpaid cash one re-opens it with a fresh payment window. Paid sponsorships cannot be
            cancelled or restored. Mark fulfilled closes a sponsorship out: a cash one needs its payment recorded first, and fulfilling a
            gift one also marks the family's wishes as received.
          </div>

          {/* Table */}
          {claims.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-gray-400">No sponsorships.</p>
            </Card>
          ) : (
            <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
              <TableHead>
                {displayColumns.map((key) => {
                  const sortFieldForColumn = COLUMN_SORT_FIELD[key];
                  const searchValue =
                    sortFieldForColumn === "display_id"
                      ? view.displayId
                      : sortFieldForColumn === "family_name"
                        ? view.familyName
                        : undefined;
                  return (
                    <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, sponsorshipLabels[key])}>
                      {sortFieldForColumn ? (
                        <ColumnHeader
                          label={sponsorshipLabels[key] ?? key}
                          field={sortFieldForColumn}
                          searchKind={searchValue !== undefined ? "text" : undefined}
                          sortField={view.sortField}
                          columnSearch={searchValue !== undefined ? { [sortFieldForColumn]: searchValue } : {}}
                          onSort={handleSortClick}
                          onSearchChange={(_k, value) =>
                            setView((prev) =>
                              sortFieldForColumn === "display_id"
                                ? { ...prev, displayId: value }
                                : sortFieldForColumn === "family_name"
                                  ? { ...prev, familyName: value }
                                  : prev
                            )
                          }
                        />
                      ) : (
                        sponsorshipLabels[key]
                      )}
                    </DraggableTh>
                  );
                })}
                <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
                  Actions
                </ResizeTh>
              </TableHead>
              <TableBody>
                {claims.map((claim) => {
                  const claimCells: Record<string, React.ReactNode> = {
                    donor_name: <Td className="font-medium text-gray-900">{claim.donor_display_name}</Td>,
                    donor_email: <Td className="text-sm text-gray-700">{claim.donor_email}</Td>,
                    family_id: (
                      <Td className="text-sm text-gray-500">
                        {/* A non-enumerable family (e.g. soft-deleted) has no stable display ID —
                          display IDs are positions among *active* families — so show the raw
                          PK, the only stable identifier left. */}
                        {claim.family.display_id === "0" ? (
                          <span>#{claim.family.id}</span>
                        ) : (
                          <DisplayId displayId={claim.family.display_id} familyId={claim.family.id} />
                        )}
                      </Td>
                    ),
                    family_name: <Td className="text-sm text-gray-900">{claim.family_name}</Td>,
                    commitment: (
                      <Td>
                        <div>
                          <span className="text-sm capitalize text-gray-700">{claim.commitment_type}</span>
                          {claim.commitment_type === "cash" && (
                            <p className="mt-0.5 text-[11px] text-gray-500">
                              {claim.paid_at != null ? `Paid ${formatDateTime(claim.paid_at)}` : "Unpaid"}
                            </p>
                          )}
                        </div>
                      </Td>
                    ),
                    sponsorship_status: (
                      <Td className="text-sm">
                        {claim.deleted_at != null ? (
                          <span className="text-gray-500">Cancelled {formatDateTime(claim.deleted_at)}</span>
                        ) : isPendingCash(claim) ? (
                          <span className="font-medium text-amber-600">Awaiting payment</span>
                        ) : claim.fulfilled_at != null ? (
                          <span className="font-medium text-emerald-600">Fulfilled</span>
                        ) : (
                          <span className="font-medium text-blue-600">Active</span>
                        )}
                      </Td>
                    ),
                  };
                  return (
                    <Tr key={claim.id}>
                      {displayColumns.map((key) => (
                        <Fragment key={key}>{claimCells[key]}</Fragment>
                      ))}
                      <Td>
                        {claim.deleted_at != null ? (
                          <Button
                            variant="secondary"
                            disabled={!isRestorable(claim)}
                            title={isRestorable(claim) ? undefined : restoreHint(claim)}
                            onClick={() => setRestoreConfirm(claim)}
                          >
                            Restore
                          </Button>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={route.donorClaimDetail(claim.id)}
                              className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                            >
                              View
                            </Link>
                            {/* Cancelled rows take the Restore branch above, so
                              everything here is an active sponsorship. An
                              already-fulfilled one gets no button: the Status
                              column says so, and at season end most rows are
                              fulfilled. */}
                            {isFulfillable(claim) && (
                              <Button
                                variant="secondary"
                                disabled={fulfillBlockedReason(claim) != null}
                                title={fulfillBlockedReason(claim)}
                                onClick={() => setFulfillConfirm(claim)}
                              >
                                Mark fulfilled
                              </Button>
                            )}
                            <Button variant="secondary" onClick={() => setReassignTarget(claim)}>
                              Change donor
                            </Button>
                          </div>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {/* Pagination */}
          <Pagination
            page={pagination.page}
            totalPages={pageInfo.totalPages}
            total={listData?.total ?? 0}
            pageSize={pagination.pageSize}
            onPageChange={pagination.goToPage}
            onPageSizeChange={pagination.setPageSize}
          />

          {/* Restore confirmation */}
          <ConfirmDialog
            open={restoreConfirm !== null}
            title={
              <>
                Restore sponsorship <strong>{restoreConfirm?.family_name}</strong>?
              </>
            }
            description="The sponsorship is re-opened with a fresh payment window and the family becomes claimed again. If the family was sponsored or deleted in the meantime, the restore will fail."
            onConfirm={() => {
              if (restoreConfirm != null) {
                const name = restoreConfirm.family_name;
                restoreMut.mutate(restoreConfirm.id, { onSuccess: () => toast.success(`Sponsorship ${name} restored`) });
                setRestoreConfirm(null);
              }
            }}
            onCancel={() => setRestoreConfirm(null)}
            loading={restoreMut.isPending}
            confirmLabel="Restore"
            loadingLabel="Restoring…"
            confirmVariant="success"
          />

          {/* Fulfill confirmation */}
          <ConfirmDialog
            open={fulfillConfirm !== null}
            title={
              <>
                Mark the sponsorship for <strong>{fulfillConfirm?.family_name}</strong> as fulfilled?
              </>
            }
            description={
              fulfillConfirm?.commitment_type === "gifts"
                ? "This indicates the gifts have been received by the organization. The family's wishes will also be marked as received today."
                : "This indicates the cash has been received by the organization."
            }
            onConfirm={() => {
              if (fulfillConfirm != null) {
                const name = fulfillConfirm.family_name;
                fulfillMut.mutate(fulfillConfirm.id, { onSuccess: () => toast.success(`Sponsorship ${name} marked as fulfilled`) });
                setFulfillConfirm(null);
              }
            }}
            onCancel={() => setFulfillConfirm(null)}
            loading={fulfillMut.isPending}
            confirmLabel="Yes, fulfill"
            loadingLabel="Fulfilling…"
            confirmVariant="success"
          />

          {/* Change donor: pick a donor, then confirm through the warning */}
          <ReassignDonorDialog
            open={reassignTarget !== null}
            claim={reassignTarget}
            options={(donorOptions ?? []).filter((o) => reassignTarget === null || o.id !== reassignTarget.donor_user_id)}
            optionsLoading={donorOptionsLoading}
            optionsError={donorOptionsError}
            onSubmit={(donorUserId) => {
              if (reassignTarget !== null) {
                const newName = donorOptions?.find((o) => o.id === donorUserId)?.display_name ?? "";
                reassignMut.mutate(
                  { claimId: reassignTarget.id, donorUserId },
                  { onSuccess: () => toast.success(`Sponsorship ${reassignTarget.family_name} moved to ${newName}`) }
                );
                setReassignTarget(null);
              }
            }}
            onCancel={() => setReassignTarget(null)}
            loading={reassignMut.isPending}
          />

          {/* Errors */}
          <MutationErrors mutations={[restoreMut, fulfillMut, reassignMut]} />
        </FitWidthProvider>
      </main>
    </div>
  );
}
