/** Admin — Thank-You Emails */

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
import { adminListThankYouDonors, adminMarkDonorThanked, adminUnmarkDonorThanked } from "../lib/api";
import { thankYouDonors } from "../lib/queryKeys";
import { buildThankYouDraft } from "../lib/thankYouDraft";
import { formatDateTime, formatUsd } from "../lib/utils";
import type { AdminThankYouDonorsListParams, ThankYouDonor } from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 220 };

const THANKED_FILTERS: { value: "" | "unthanked" | "thanked"; label: string }[] = [
  { value: "", label: "All" },
  { value: "unthanked", label: "Not thanked" },
  { value: "thanked", label: "Thanked" },
];

const SOURCE_FILTERS: { value: "" | "claims" | "general" | "both"; label: string }[] = [
  { value: "", label: "All" },
  { value: "claims", label: "Sponsorships" },
  { value: "general", label: "General donations" },
  { value: "both", label: "Both" },
];

/** Backend sort field per column key — undefined → the header is plain
    (not sortable). The source chip is a derived kind with no single field
    to order by. */
const COLUMN_SORT_FIELD: Record<string, string | undefined> = {
  email: "email",
  display_name: "display_name",
  sponsorships: "claim_count",
  general_donations: "general_total_cents",
  latest_activity: "latest_activity_at",
  thanked: "thanked_at",
};

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

interface AdminThankYouView {
  thanked: "" | "unthanked" | "thanked";
  source: "" | "claims" | "general" | "both";
  search: string;
  sortField: string;
}

const DEFAULT_VIEW: AdminThankYouView = { thanked: "", source: "", search: "", sortField: "" };

// Mirrors the backend's THANK_YOU_SORT_FIELDS so a stored sort never reaches
// the API with a value it would silently ignore.
const SORT_FIELDS = [
  "email",
  "display_name",
  "claim_count",
  "general_total_cents",
  "latest_fulfilled_at",
  "latest_donation_at",
  "latest_activity_at",
  "thanked_at",
] as const;

function sanitizeView(raw: unknown): Partial<AdminThankYouView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  let sortField: string | undefined;
  if (typeof r.sortField === "string" && r.sortField !== "") {
    const field = r.sortField.startsWith("-") ? r.sortField.slice(1) : r.sortField;
    if ((SORT_FIELDS as readonly string[]).includes(field)) sortField = r.sortField;
  }
  return {
    thanked: r.thanked === "unthanked" || r.thanked === "thanked" ? r.thanked : undefined,
    source: r.source === "claims" || r.source === "general" || r.source === "both" ? r.source : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
    sortField,
  };
}

/** Families with a thank-you note — note-only families, plus photo
 * families whose note rides on their photo refs. */
function thankYouNoteFamilyNames(donor: ThankYouDonor): string[] {
  return [
    ...new Set([
      ...donor.thank_you_notes.map((note) => note.family_name),
      ...donor.thank_you_photos.filter((photo) => photo.note?.trim()).map((photo) => photo.family_name),
    ]),
  ];
}

/** Read-only reference under the composer title: what the donor gave. */
function DonorContextBlock({ donor }: { donor: ThankYouDonor }) {
  return (
    <div className="space-y-1.5 text-sm">
      {donor.claim_count > 0 && (
        <p>
          <span className="font-medium text-gray-700">
            Sponsorship{donor.claim_count === 1 ? "" : "s"} ({donor.claim_count}):
          </span>{" "}
          <span className="text-gray-600">{donor.claim_family_names.join(", ")}</span>
        </p>
      )}
      {donor.general_payment_count > 0 && (
        <p>
          <span className="font-medium text-gray-700">
            General donation{donor.general_payment_count === 1 ? "" : "s"} ({donor.general_payment_count}):
          </span>{" "}
          <span className="text-gray-600">
            {formatUsd(donor.general_total_cents)} total
            {donor.latest_donation_at ? `, newest ${formatDateTime(donor.latest_donation_at)}` : ""}
          </span>
        </p>
      )}
      {donor.thank_you_photos.length > 0 && (
        <p>
          <span className="font-medium text-gray-700">
            Family thank-you photo{donor.thank_you_photos.length === 1 ? "" : "s"} ({donor.thank_you_photos.length}):
          </span>{" "}
          <span className="text-gray-600">{[...new Set(donor.thank_you_photos.map((photo) => photo.family_name))].join(", ")}</span>
        </p>
      )}
      {thankYouNoteFamilyNames(donor).length > 0 && (
        <p>
          <span className="font-medium text-gray-700">Family thank-you note{thankYouNoteFamilyNames(donor).length === 1 ? "" : "s"}:</span>{" "}
          <span className="text-gray-600">{thankYouNoteFamilyNames(donor).join(", ")}</span>
        </p>
      )}
    </div>
  );
}

function SourceChips({ donor }: { donor: ThankYouDonor }) {
  const chips: { label: string; className: string }[] = [];
  if (donor.claim_count > 0) chips.push({ label: "Sponsorship", className: "bg-emerald-50 text-emerald-700" });
  if (donor.general_payment_count > 0) chips.push({ label: "General", className: "bg-sky-50 text-sky-700" });
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <span key={chip.label} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chip.className}`}>
          {chip.label}
        </span>
      ))}
    </span>
  );
}

export default function AdminThankYou() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const pagination = usePagination({ storageKey: "adminThankYou", defaultPageSize: 50 });
  const [view, setView] = usePersistentState(listViewKey("adminThankYou", "filters"), DEFAULT_VIEW, sanitizeView);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminThankYou");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminThankYou", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminThankYou", STATIC_COLUMN_WIDTHS);
  const thankYouLabels = columnLabels(defs);
  const { widthClass, fitColumns } = useTableWidth("adminThankYou");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  // Donor whose draft is open in the composer (null = closed)
  const [draftFor, setDraftFor] = useState<ThankYouDonor | null>(null);
  const draft = useMemo(() => (draftFor ? buildThankYouDraft(draftFor) : null), [draftFor]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));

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
    view.thanked !== "" || view.source !== "" || view.search !== "" || view.sortField !== "" || pagination.page !== pagination.defaultPage;

  const listParams = useMemo<AdminThankYouDonorsListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      source: view.source || undefined,
      thanked: view.thanked === "thanked" ? true : view.thanked === "unthanked" ? false : undefined,
      sort: view.sortField || undefined,
    }),
    [pagination.params, apiColumns, view.source, view.thanked, debouncedSearch, view.sortField]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...thankYouDonors, listParams],
    queryFn: () => adminListThankYouDonors(listParams),
    staleTime: 0, // mutable list — always refetch when viewed (global default is 5min)
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const donors = listData?.donors ?? [];

  const markMut = useMutation({
    mutationFn: (email: string) => adminMarkDonorThanked(email),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: thankYouDonors });
      toast.success("Marked as thanked");
    },
  });

  const unmarkMut = useMutation({
    mutationFn: (email: string) => adminUnmarkDonorThanked(email),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: thankYouDonors });
      toast.info("Marked as not thanked");
    },
  });

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6">
            <h2 className="text-xl font-bold text-violet-950">Thank-You Emails</h2>
          </div>

          {/* Filters + view controls */}
          <TableToolbar
            clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
            actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminThankYou" />}
          >
            <FilterField label="Email, name, or family" className="min-w-56 flex-1">
              <FilterInput
                className="w-full"
                placeholder="Email, name, or family…"
                ariaLabel="Email, name, or family"
                value={view.search}
                onChange={(search) => setView((v) => ({ ...v, search }))}
              />
            </FilterField>

            <FilterField label="Thanked">
              <FilterSelect
                ariaLabel="Thanked filter"
                value={view.thanked}
                onChange={(thanked) => {
                  setView((v) => ({ ...v, thanked }));
                  pagination.goToPage(1);
                }}
                options={THANKED_FILTERS}
              />
            </FilterField>

            <FilterField label="Source">
              <FilterSelect
                ariaLabel="Source filter"
                value={view.source}
                onChange={(source) => {
                  setView((v) => ({ ...v, source }));
                  pagination.goToPage(1);
                }}
                options={SOURCE_FILTERS}
              />
            </FilterField>
          </TableToolbar>

          {/* Info note */}
          <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
            Sponsors whose sponsorships were fulfilled since Nov 1, 2026, plus people who gave through the general donation link since then.
            Draft a personalized thank-you from any row — sending it marks the donor as thanked — or use “Mark thanked” when you thanked
            them out-of-band.
          </div>

          {/* Table */}
          {donors.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-gray-400">No donors to thank yet.</p>
            </Card>
          ) : (
            <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
              <TableHead>
                {displayColumns.map((key) => {
                  const sortFieldForColumn = COLUMN_SORT_FIELD[key];
                  return (
                    <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, thankYouLabels[key])}>
                      {sortFieldForColumn ? (
                        /* No per-column search on this page — only the sort button */
                        <ColumnHeader
                          label={thankYouLabels[key] ?? key}
                          field={sortFieldForColumn}
                          sortField={view.sortField}
                          columnSearch={{}}
                          onSort={handleSortClick}
                          onSearchChange={() => {}}
                        />
                      ) : (
                        thankYouLabels[key]
                      )}
                    </DraggableTh>
                  );
                })}
                <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
                  Actions
                </ResizeTh>
              </TableHead>
              <TableBody>
                {donors.map((donor) => {
                  const donorCells: Record<string, React.ReactNode> = {
                    email: <Td className="font-medium text-gray-900">{donor.email}</Td>,
                    display_name: <Td className="text-sm text-gray-700">{donor.display_name ?? "—"}</Td>,
                    source: (
                      <Td>
                        <SourceChips donor={donor} />
                      </Td>
                    ),
                    sponsorships:
                      donor.claim_count === 0 ? (
                        <Td className="text-sm text-gray-400">—</Td>
                      ) : (
                        <Td className="text-sm">
                          <div className="text-gray-900">{donor.claim_count} fulfilled</div>
                          <div className="mt-0.5 text-[11px] text-gray-500">{donor.claim_family_names.join(", ")}</div>
                          {donor.latest_fulfilled_at && (
                            <div className="mt-0.5 text-[11px] text-gray-400">Fulfilled {formatDateTime(donor.latest_fulfilled_at)}</div>
                          )}
                          {donor.thank_you_photos.length > 0 && (
                            <div className="mt-0.5 text-[11px] font-medium text-violet-700">
                              {donor.thank_you_photos.length} thank-you photo{donor.thank_you_photos.length === 1 ? "" : "s"} — rides in the
                              draft
                            </div>
                          )}
                          {thankYouNoteFamilyNames(donor).length > 0 && (
                            <div className="mt-0.5 text-[11px] font-medium text-violet-700">Thank-you note — rides in the draft</div>
                          )}
                        </Td>
                      ),
                    general_donations:
                      donor.general_payment_count === 0 ? (
                        <Td className="text-sm text-gray-400">—</Td>
                      ) : (
                        <Td className="text-sm">
                          <div className="text-gray-900">
                            {donor.general_payment_count} · {formatUsd(donor.general_total_cents)}
                          </div>
                          {donor.latest_donation_at && (
                            <div className="mt-0.5 text-[11px] text-gray-400">Newest {formatDateTime(donor.latest_donation_at)}</div>
                          )}
                        </Td>
                      ),
                    latest_activity: donor.latest_activity_at ? (
                      <Td className="text-sm text-gray-700">{formatDateTime(donor.latest_activity_at)}</Td>
                    ) : (
                      <Td className="text-sm text-gray-400">—</Td>
                    ),
                    thanked: (
                      <Td className="text-sm">
                        {donor.thanked_at ? (
                          <span className="font-medium text-emerald-600">
                            Thanked {formatDateTime(donor.thanked_at)}
                            {donor.thanked_by_name ? ` by ${donor.thanked_by_name}` : ""}
                          </span>
                        ) : (
                          <span className="text-gray-500">Not thanked</span>
                        )}
                      </Td>
                    ),
                  };
                  return (
                    <Tr key={donor.email}>
                      {displayColumns.map((key) => (
                        <Fragment key={key}>{donorCells[key]}</Fragment>
                      ))}
                      <Td>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button variant="primary" onClick={() => setDraftFor(donor)}>
                            Draft email
                          </Button>
                          {donor.thanked_at ? (
                            <Button variant="secondary" disabled={unmarkMut.isPending} onClick={() => unmarkMut.mutate(donor.email)}>
                              Mark unthanked
                            </Button>
                          ) : (
                            <Button variant="secondary" disabled={markMut.isPending} onClick={() => markMut.mutate(donor.email)}>
                              Mark thanked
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

          {/* Pagination */}
          <Pagination
            page={pagination.page}
            totalPages={pageInfo.totalPages}
            total={listData?.total ?? 0}
            pageSize={pagination.pageSize}
            onPageChange={pagination.goToPage}
            onPageSizeChange={pagination.setPageSize}
          />

          {/* Personalized draft — pre-filled; a successful send auto-marks thanked */}
          <AdminEmailComposer
            open={draftFor !== null}
            contextLabel={draftFor ? `${draftFor.display_name ?? "General donor"} — ${draftFor.email}` : null}
            context={draftFor ? <DonorContextBlock donor={draftFor} /> : null}
            prefilledRecipient={draftFor?.email ?? null}
            prefilledSubject={draft?.subject ?? null}
            prefilledMessage={draft?.message ?? null}
            onSent={(email) => {
              if (draftFor && email === draftFor.email) markMut.mutate(email);
            }}
            onClose={() => setDraftFor(null)}
          />

          {/* Errors */}
          <MutationErrors mutations={[markMut, unmarkMut]} />
        </FitWidthProvider>
      </main>
    </div>
  );
}
