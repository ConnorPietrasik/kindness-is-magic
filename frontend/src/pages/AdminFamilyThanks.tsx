/** Admin — Family Thank-Yous */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { Fragment, useMemo, useState } from "react";
import { AdminEmailComposer } from "../components/AdminEmailComposer";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ColumnHeader } from "../components/ColumnHeader";
import { DraggableTh } from "../components/DraggableTh";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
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
import { adminClearFamilyForwarded, adminListFamilyThanks, adminMarkFamilyForwarded } from "../lib/api";
import { familyThanks, familyThanksUnforwardedSummary } from "../lib/queryKeys";
import { buildFamilyForwardDraft } from "../lib/thankYouDraft";
import { formatDateTime } from "../lib/utils";
import type { FamilyThanksItem, FamilyThanksListParams } from "../types";

const STATIC_COLUMN_WIDTHS = { actions: 220 };

const PENDING_FILTERS: { value: "" | "pending" | "forwarded"; label: string }[] = [
  { value: "", label: "All" },
  { value: "pending", label: "Owes a forward" },
  { value: "forwarded", label: "Forwarded" },
];

/** Backend sort field per column key — undefined → the header is plain. */
const COLUMN_SORT_FIELD: Record<string, string | undefined> = {
  display_id: "display_id",
  family_name: "family_name",
  material: "latest_material_at",
  forwarded: "forwarded_at",
};

const SORT_FIELDS = ["family_name", "display_id", "latest_material_at", "forwarded_at"] as const;

interface FamilyThanksView {
  pending: "" | "pending" | "forwarded";
  search: string;
  sortField: string;
}

const DEFAULT_VIEW: FamilyThanksView = { pending: "", search: "", sortField: "" };

function sanitizeView(raw: unknown): Partial<FamilyThanksView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  let sortField: string | undefined;
  if (typeof r.sortField === "string" && r.sortField !== "") {
    const field = r.sortField.startsWith("-") ? r.sortField.slice(1) : r.sortField;
    if ((SORT_FIELDS as readonly string[]).includes(field)) sortField = r.sortField;
  }
  return {
    pending: r.pending === "pending" || r.pending === "forwarded" ? r.pending : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
    sortField,
  };
}

/** How much a family shared, in one line. */
function materialSummary(family: FamilyThanksItem): string {
  const parts: string[] = [];
  if (family.photos.length > 0) parts.push(`${family.photos.length} photo${family.photos.length === 1 ? "" : "s"}`);
  if (family.note) parts.push("a note");
  return parts.join(" and ");
}

/** Read-only reference under the composer title: what the family shared. */
function FamilyContextBlock({ family }: { family: FamilyThanksItem }) {
  return (
    <div className="space-y-1.5 text-sm">
      <p>
        <span className="font-medium text-gray-700">Shared:</span> <span className="text-gray-600">{materialSummary(family) || "—"}</span>
        {family.latest_material_at ? <span className="text-gray-500"> · newest {formatDateTime(family.latest_material_at)}</span> : null}
      </p>
      {family.sponsor ? (
        <p>
          <span className="font-medium text-gray-700">Sponsor:</span>{" "}
          <span className="text-gray-600">
            {family.sponsor.display_name ? `${family.sponsor.display_name} — ` : ""}
            {family.sponsor.email}
          </span>
        </p>
      ) : (
        <p className="text-amber-700">
          No sponsor on file — this family's gifts were covered without a direct claim. Type the recipient yourself.
        </p>
      )}
    </div>
  );
}

export default function AdminFamilyThanks() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const pagination = usePagination({ storageKey: "adminFamilyThanks", defaultPageSize: 50 });
  const [view, setView] = usePersistentState(listViewKey("adminFamilyThanks", "filters"), DEFAULT_VIEW, sanitizeView);

  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminFamilyThanks");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminFamilyThanks", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminFamilyThanks", STATIC_COLUMN_WIDTHS);
  const thanksLabels = columnLabels(defs);
  const { widthClass, fitColumns } = useTableWidth("adminFamilyThanks");

  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  // Family whose forward is open in the composer (null = closed)
  const [forwardFor, setForwardFor] = useState<FamilyThanksItem | null>(null);
  const draft = useMemo(() => (forwardFor ? buildFamilyForwardDraft(forwardFor) : null), [forwardFor]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));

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

  const isViewNonDefault = view.pending !== "" || view.search !== "" || view.sortField !== "" || pagination.page !== pagination.defaultPage;

  const listParams = useMemo<FamilyThanksListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      pending: view.pending === "pending" ? true : view.pending === "forwarded" ? false : undefined,
      sort: view.sortField || undefined,
    }),
    [pagination.params, apiColumns, view.pending, debouncedSearch, view.sortField]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...familyThanks, listParams],
    queryFn: () => adminListFamilyThanks(listParams),
    staleTime: 0, // mutable list — always refetch when viewed
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const families = listData?.families ?? [];

  const markMut = useMutation({
    mutationFn: (familyId: number) => adminMarkFamilyForwarded(familyId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyThanks });
      queryClient.invalidateQueries({ queryKey: familyThanksUnforwardedSummary });
      toast.success("Marked as forwarded");
    },
  });

  const clearMut = useMutation({
    mutationFn: (familyId: number) => adminClearFamilyForwarded(familyId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyThanks });
      queryClient.invalidateQueries({ queryKey: familyThanksUnforwardedSummary });
      toast.info("Marked as not forwarded");
    },
  });

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          <div className="mb-6">
            <h2 className="text-xl font-bold text-violet-950">Family Thank-Yous</h2>
          </div>

          <TableToolbar
            clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
            actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminFamilyThanks" />}
          >
            <FilterField label="Family, ID, or sponsor" className="min-w-56 flex-1">
              <FilterInput
                className="w-full"
                placeholder="Family, ID, or sponsor…"
                ariaLabel="Family, ID, or sponsor"
                value={view.search}
                onChange={(search) => setView((v) => ({ ...v, search }))}
              />
            </FilterField>

            <FilterField label="Forwarded">
              <FilterSelect
                ariaLabel="Forwarded filter"
                value={view.pending}
                onChange={(pending) => {
                  setView((v) => ({ ...v, pending }));
                  pagination.goToPage(1);
                }}
                options={PENDING_FILTERS}
              />
            </FilterField>
          </TableToolbar>

          <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
            Every family that has shared a thank-you note or photos. Each one forwards to its own sponsor as a separate email — a family
            with no sponsor on file still lists, and you type the recipient yourself. Sending a forward marks the family forwarded; use
            “Mark forwarded” when you sent it out-of-band.
          </div>

          {families.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-gray-400">No family thank-yous to forward yet.</p>
            </Card>
          ) : (
            <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
              <TableHead>
                {displayColumns.map((key) => {
                  const sortFieldForColumn = COLUMN_SORT_FIELD[key];
                  return (
                    <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, thanksLabels[key])}>
                      {sortFieldForColumn ? (
                        <ColumnHeader
                          label={thanksLabels[key] ?? key}
                          field={sortFieldForColumn}
                          sortField={view.sortField}
                          columnSearch={{}}
                          onSort={handleSortClick}
                          onSearchChange={() => {}}
                        />
                      ) : (
                        thanksLabels[key]
                      )}
                    </DraggableTh>
                  );
                })}
                <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
                  Actions
                </ResizeTh>
              </TableHead>
              <TableBody>
                {families.map((family) => {
                  const familyCells: Record<string, React.ReactNode> = {
                    display_id: <Td className="text-sm text-gray-700">Family #{family.display_id === "0" ? "?" : family.display_id}</Td>,
                    family_name: (
                      <Td>
                        <div className="font-medium text-gray-900">{family.family_name}</div>
                      </Td>
                    ),
                    sponsor: family.sponsor ? (
                      <Td className="text-sm">
                        <div className="text-gray-900">{family.sponsor.display_name ?? "—"}</div>
                        <div className="mt-0.5 text-[11px] text-gray-500">{family.sponsor.email}</div>
                      </Td>
                    ) : (
                      <Td>
                        <span className="text-sm text-amber-700">No sponsor on file</span>
                      </Td>
                    ),
                    material: (
                      <Td className="text-sm text-gray-700">
                        <div>{materialSummary(family) || "—"}</div>
                        {family.latest_material_at && (
                          <div className="mt-0.5 text-[11px] text-gray-400">Newest {formatDateTime(family.latest_material_at)}</div>
                        )}
                      </Td>
                    ),
                    forwarded: (
                      <Td className="text-sm">
                        {family.pending ? (
                          <span className="font-medium text-violet-700">Owes a forward</span>
                        ) : family.forwarded_at ? (
                          <span className="font-medium text-emerald-600">Forwarded {formatDateTime(family.forwarded_at)}</span>
                        ) : (
                          <span className="text-gray-500">—</span>
                        )}
                      </Td>
                    ),
                  };
                  return (
                    <Tr key={family.id}>
                      {displayColumns.map((key) => (
                        <Fragment key={key}>{familyCells[key]}</Fragment>
                      ))}
                      <Td>
                        <div className="flex flex-wrap items-center gap-2">
                          {buildFamilyForwardDraft(family) !== null && (
                            <Button variant="primary" onClick={() => setForwardFor(family)}>
                              Forward
                            </Button>
                          )}
                          {family.pending ? (
                            <Button variant="secondary" disabled={markMut.isPending} onClick={() => markMut.mutate(family.id)}>
                              Mark forwarded
                            </Button>
                          ) : (
                            <Button variant="secondary" disabled={clearMut.isPending} onClick={() => clearMut.mutate(family.id)}>
                              Mark unforwarded
                            </Button>
                          )}
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <Pagination
            page={pagination.page}
            totalPages={pageInfo.totalPages}
            total={listData?.total ?? 0}
            pageSize={pagination.pageSize}
            onPageChange={pagination.goToPage}
            onPageSizeChange={pagination.setPageSize}
          />

          {/* The forward — pre-filled from the family's note and photos */}
          <AdminEmailComposer
            open={forwardFor !== null}
            contextLabel={forwardFor ? `${forwardFor.family_name} — Family #${forwardFor.display_id}` : null}
            context={forwardFor ? <FamilyContextBlock family={forwardFor} /> : null}
            prefilledRecipient={forwardFor?.sponsor?.email ?? null}
            prefilledSubject={draft?.subject ?? null}
            prefilledMessage={draft?.message ?? null}
            onSent={() => {
              // A successful send of this family's forward forwards it — to
              // whoever the composer was aimed at, sponsor or not.
              if (forwardFor) markMut.mutate(forwardFor.id);
            }}
            onClose={() => setForwardFor(null)}
          />

          <MutationErrors mutations={[markMut, clearMut]} />
        </FitWidthProvider>
      </main>
    </div>
  );
}
