/**
 * Admin — Manage Referrers
 *
 * List, create, edit, delete referrers.
 * Uses useCrudManager for data fetching and mutations.
 * Separate "Deleted" tab calls the /deleted endpoint.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import React, { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ActionsDropdown } from "../components/ActionsDropdown";
import { AdminEmailComposer } from "../components/AdminEmailComposer";
import { ApprovalBadge } from "../components/ApprovalBadge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ClearViewButton } from "../components/ClearViewButton";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CrudTabs } from "../components/CrudTabs";
import { DraggableTh } from "../components/DraggableTh";
import { defaultReferrerForm } from "../components/defaults";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { InviteGenerator } from "../components/InviteGenerator";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { PendingInvitesSection } from "../components/PendingInvitesSection";
import { ReferrerForm } from "../components/ReferrerForm";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner, Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { FilterField, TableToolbar, ViewControls } from "../components/TableToolbar";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, defaultColumnWidth, useColumnWidths } from "../hooks/useColumnWidths";
import { useCrudManager } from "../hooks/useCrudManager";
import { useCrudTabs } from "../hooks/useCrudTabs";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  adminApproveReferrer,
  adminCreateReferrer,
  adminDeleteReferrer,
  adminGetReferrer,
  adminListDeletedReferrers,
  adminListReferrers,
  adminRejectReferrer,
  adminResetReferrerSentEmails,
  adminRestoreReferrer,
  adminUpdateReferrer,
} from "../lib/api";
import {
  adminDeletedReferrerFamiliesAll,
  adminDeletedReferrers,
  adminDeletedUsers,
  adminDeliverySlips,
  adminFamilies,
  adminPackingSlips,
  adminReferrerFamiliesAll,
  adminReferrers,
  adminReferrersDropdown,
  adminReviewQueue,
  adminUsers,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import { route } from "../lib/routes";
import { formatDateTime, normalizeUpdatePayload } from "../lib/utils";
import type { AdminReferrersListParams, FilterSelectOption, ReferrerDetail, ReferrerPayload } from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 240 };

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

const APPROVAL_STATUS_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

interface AdminReferrersView {
  approvalStatus: string;
  search: string;
}

const DEFAULT_VIEW: AdminReferrersView = { approvalStatus: "", search: "" };

const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;

function sanitizeView(raw: unknown): Partial<AdminReferrersView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    approvalStatus: (APPROVAL_STATUSES as readonly string[]).includes(r.approvalStatus as string)
      ? (r.approvalStatus as string)
      : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminReferrers() {
  const queryClient = useQueryClient();
  const pagination = usePagination({ storageKey: "adminReferrers" });
  const { viewTab, isDeletedView, handleTabChange } = useCrudTabs({ pagination, storageKey: "adminReferrers" });
  const [view, setView] = usePersistentState(listViewKey("adminReferrers", "filters"), DEFAULT_VIEW, sanitizeView);
  // Inline invite-code generator, toggled from the header (generation is
  // global, so the button stays available in the Deleted tab too)
  const [showGenerator, setShowGenerator] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<number | null>(null);
  const [approveConfirm, setApproveConfirm] = useState<number | null>(null);
  const [rejectConfirm, setRejectConfirm] = useState<number | null>(null);
  const [resetSentEmailsConfirm, setResetSentEmailsConfirm] = useState<number | null>(null);
  // Row whose "Send email" action was chosen (drives the page-level composer)
  const [sendEmailReferrer, setSendEmailReferrer] = useState<ReferrerDetail | null>(null);

  const approveMut = useMutation({
    mutationFn: adminApproveReferrer,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminReferrers });
    },
  });

  const rejectMut = useMutation({
    mutationFn: adminRejectReferrer,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminReferrers });
    },
  });

  const resetSentEmailsMut = useMutation({
    mutationFn: adminResetReferrerSentEmails,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminReferrers });
    },
  });

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminReferrers");
  const { orderedKeys, reorder, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminReferrers", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminReferrers", STATIC_COLUMN_WIDTHS);
  const { widthClass, fitColumns } = useTableWidth("adminReferrers");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));

  function handleClearView() {
    setView(DEFAULT_VIEW);
    handleTabChange("active"); // also resets pagination to page 1
    pagination.reset(); // also resets the page size
  }

  const isViewNonDefault =
    view.approvalStatus !== "" ||
    view.search !== "" ||
    isDeletedView ||
    pagination.page !== pagination.defaultPage ||
    pagination.pageSize !== pagination.defaultPageSize;

  // Build list params (no include_deleted — deleted uses separate endpoint)
  const listParams = useMemo<AdminReferrersListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      approval_status: view.approvalStatus || undefined,
    }),
    [pagination.params, apiColumns, debouncedSearch, view.approvalStatus]
  );

  const {
    listData,
    listLoading,
    detail,
    detailLoading,
    createMut,
    updateMut,
    deleteMut,
    restoreMut,
    showForm,
    editingId,
    deleteConfirm,
    openCreate,
    openEdit,
    cancelForm,
    confirmDelete,
    cancelDelete,
  } = useCrudManager({
    rootKey: isDeletedView ? adminDeletedReferrers : adminReferrers,
    listFn: isDeletedView ? adminListDeletedReferrers : adminListReferrers,
    listParams,
    detailFn: adminGetReferrer,
    createFn: isDeletedView ? undefined : adminCreateReferrer,
    updateFn: isDeletedView ? undefined : adminUpdateReferrer,
    deleteFn: isDeletedView ? undefined : adminDeleteReferrer,
    restoreFn: adminRestoreReferrer,
    invalidationKeys: [
      adminReferrers,
      adminDeletedReferrers,
      adminReferrersDropdown,
      // Delete/restore cascades to the referrer's user accounts (users
      // lists) and unassigns their delivery families and wishes (packing
      // slips, delivery slips, wish lists); the referrer's name is also
      // shown in the families lists (flat + the referrer's own scoped
      // lists), review queue, and wish lists' referrer columns.
      adminUsers,
      adminDeletedUsers,
      adminFamilies,
      adminReferrerFamiliesAll,
      adminDeletedReferrerFamiliesAll,
      adminReviewQueue,
      adminWishes,
      adminPackingSlips,
      adminDeliverySlips,
      adminWishCards,
    ],
    entityName: "Referrer",
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  function handleCreate(formData: ReferrerPayload) {
    createMut?.mutate(formData);
  }

  function handleUpdate(formData: ReferrerPayload) {
    if (!editingId) return;
    const payload = normalizeUpdatePayload(formData, detail as ReferrerDetail);
    updateMut?.mutate({ id: editingId, data: payload as ReferrerPayload });
  }

  const referrers = listData?.referrers ?? [];

  if (listLoading) return <PageSpinner />;

  // Header cells per column key (the fixed ID column stays first).
  const referrerHeaders: Record<string, React.ReactNode> = {
    name: "Name",
    family_limit: "Family Limit",
    phone_number: "Phone",
    pickup_window: "Pickup Window",
    family_invite_code: "Invite Code",
    approval_status: "Approval",
    approved_by_admin_name: "Approved By",
    approved_at: "Approved At",
    created_at: "Created",
  };
  const referrerLabels: Record<string, string> = columnLabels(defs);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-violet-950">Manage Referrers</h2>
            <div className="flex items-center gap-3">
              <Button onClick={() => setShowGenerator(!showGenerator)}>{showGenerator ? "Hide generator" : "Invite referrers"}</Button>
              {!isDeletedView && (
                <Button onClick={() => (showForm && editingId == null ? cancelForm() : openCreate())}>
                  {showForm && editingId == null ? "Hide form" : "+ Add referrer"}
                </Button>
              )}
            </div>
          </div>

          {/* Tabs */}
          <CrudTabs viewTab={viewTab} onChange={handleTabChange} />

          {/* Filters + view controls */}
          <TableToolbar
            actions={
              isDeletedView ? (
                <ClearViewButton isNonDefault={isViewNonDefault} onClear={handleClearView} />
              ) : (
                <ViewControls
                  isViewNonDefault={isViewNonDefault}
                  onClearView={handleClearView}
                  isDefaultOrder={isDefaultOrder}
                  onResetOrder={resetOrder}
                  resourceKey="adminReferrers"
                />
              )
            }
          >
            {!isDeletedView && (
              <>
                <FilterField label="Search by name" className="min-w-56 flex-1">
                  <FilterInput
                    className="w-full"
                    placeholder="Search by name…"
                    ariaLabel="Search by name"
                    value={view.search}
                    onChange={(search) => setView((v) => ({ ...v, search }))}
                  />
                </FilterField>

                <FilterField label="Approval">
                  <FilterSelect
                    ariaLabel="Approval status filter"
                    value={view.approvalStatus}
                    onChange={(approvalStatus) => {
                      setView((v) => ({ ...v, approvalStatus }));
                      pagination.goToPage(1);
                    }}
                    options={APPROVAL_STATUS_FILTERS}
                  />
                </FilterField>
              </>
            )}
          </TableToolbar>

          {/* Tab panel content */}
          <div role="tabpanel">
            {/* Invite code generator (toggled from the header) */}
            {showGenerator && <InviteGenerator />}

            {/* Create form (active tab only) */}
            {showForm && (
              <ReferrerForm
                title="Add Referrer"
                initial={defaultReferrerForm}
                isEdit={false}
                onSubmit={handleCreate}
                onCancel={cancelForm}
                loading={!!createMut?.isPending}
              />
            )}

            {/* Table */}
            {referrers.length === 0 ? (
              <Card>
                <p className="py-8 text-center text-gray-400">{isDeletedView ? "No deleted referrers." : "No referrers yet."}</p>
              </Card>
            ) : (
              // Static ID column (not in the registry): match the display_id registry
              // default so it lines up with the other tables' ID columns.
              <Table
                columns={[defaultColumnWidth("display_id"), ...displayColumns.map((key) => widthFor(key)), widthFor("actions")]}
                fit={fitColumns}
              >
                <TableHead>
                  <Th>ID</Th>
                  {displayColumns.map((key) => (
                    <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, referrerLabels[key])}>
                      {referrerHeaders[key]}
                    </DraggableTh>
                  ))}
                  <ResizeTh {...resizeProps("actions", "Actions")}>Actions</ResizeTh>
                </TableHead>
                <TableBody>
                  {referrers.map((r) => {
                    const referrerCells: Record<string, React.ReactNode> = {
                      name: <Td className={r.deleted_at != null ? "text-gray-400" : ""}>{r.name}</Td>,
                      family_limit: (
                        <Td>
                          {r.family_count ?? 0} / {r.family_limit}
                        </Td>
                      ),
                      phone_number: <Td>{r.phone_number || "—"}</Td>,
                      pickup_window: <Td className="text-xs">{formatDateTime(r.pickup_window)}</Td>,
                      family_invite_code: <Td className="font-mono text-xs">{r.family_invite_code}</Td>,
                      approval_status: (
                        <Td>
                          <div className="flex flex-wrap items-center gap-2">
                            <ApprovalBadge status={r.approval_status} />
                            {!isDeletedView && !r.deleted_at && r.approval_status === "pending" && (
                              <>
                                <Button
                                  variant="success"
                                  size="sm"
                                  className="px-2 py-1 text-xs"
                                  onClick={() => setApproveConfirm(r.id)}
                                  disabled={approveMut.isPending || rejectMut.isPending}
                                >
                                  Approve
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  className="px-2 py-1 text-xs"
                                  onClick={() => setRejectConfirm(r.id)}
                                  disabled={approveMut.isPending || rejectMut.isPending}
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                          </div>
                        </Td>
                      ),
                      approved_by_admin_name: <Td>{r.approved_by_admin_name || "—"}</Td>,
                      approved_at: (
                        <Td className="text-xs text-gray-500">{r.approved_at ? new Date(r.approved_at).toLocaleDateString() : "—"}</Td>
                      ),
                      created_at: <Td className="text-xs text-gray-500">{new Date(r.created_at).toLocaleDateString()}</Td>,
                    };
                    return (
                      <React.Fragment key={r.id}>
                        <Tr>
                          <Td>{r.id}</Td>
                          {displayColumns.map((key) => (
                            <Fragment key={key}>{referrerCells[key]}</Fragment>
                          ))}
                          <Td>
                            <div className="flex flex-wrap gap-2">
                              {!isDeletedView && !r.deleted_at && (
                                <Link
                                  to={route.adminReferrerFamilies(r.id)}
                                  className="inline-flex items-center rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-700"
                                >
                                  Manage
                                </Link>
                              )}
                              {!isDeletedView && !r.deleted_at && (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    className="px-3 py-1.5 text-xs"
                                    onClick={() => (editingId === r.id ? cancelForm() : openEdit(r.id))}
                                  >
                                    {editingId === r.id ? "Done" : "Edit"}
                                  </Button>
                                  {r.approval_status === "pending" && (
                                    <>
                                      <Button
                                        variant="success"
                                        size="sm"
                                        className="px-2 py-1 text-xs"
                                        onClick={() => setApproveConfirm(r.id)}
                                        disabled={approveMut.isPending || rejectMut.isPending}
                                      >
                                        Approve
                                      </Button>
                                      <Button
                                        variant="danger"
                                        size="sm"
                                        className="px-2 py-1 text-xs"
                                        onClick={() => setRejectConfirm(r.id)}
                                        disabled={approveMut.isPending || rejectMut.isPending}
                                      >
                                        Reject
                                      </Button>
                                    </>
                                  )}
                                  <ActionsDropdown
                                    items={[
                                      ...(!isDeletedView && !r.deleted_at && r.approval_status === "pending"
                                        ? [
                                            {
                                              label: "Approve",
                                              onClick: () => setApproveConfirm(r.id),
                                            },
                                            {
                                              label: "Reject",
                                              variant: "danger" as const,
                                              onClick: () => setRejectConfirm(r.id),
                                            },
                                          ]
                                        : []),
                                      {
                                        label: "Send email",
                                        onClick: () => setSendEmailReferrer(r),
                                      },
                                      {
                                        label: "Reset sent emails",
                                        onClick: () => setResetSentEmailsConfirm(r.id),
                                      },
                                      {
                                        label: "Delete",
                                        variant: "danger" as const,
                                        onClick: () => confirmDelete(r.id),
                                      },
                                    ]}
                                    disabled={
                                      deleteMut?.isPending || approveMut.isPending || rejectMut.isPending || resetSentEmailsMut.isPending
                                    }
                                  />
                                </>
                              )}
                              {isDeletedView && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  className="px-3 py-1.5 text-xs"
                                  onClick={() => setRestoreConfirm(r.id)}
                                  disabled={restoreMut?.isPending}
                                >
                                  Restore
                                </Button>
                              )}
                            </div>
                          </Td>
                        </Tr>
                        {editingId === r.id && (
                          <Tr key={`${r.id}-edit`}>
                            <Td colSpan={displayColumns.length + 2} className="!py-3">
                              <div className="rounded-xl bg-gray-50 p-4">
                                {detailLoading ? (
                                  <div className="flex items-center justify-center gap-3 py-6 text-btn-start">
                                    <Spinner size="sm" />
                                    <span className="text-sm font-medium">Loading…</span>
                                  </div>
                                ) : detail ? (
                                  <ReferrerForm
                                    title={`Edit Referrer #${r.id}`}
                                    initial={detail}
                                    isEdit={true}
                                    onSubmit={handleUpdate}
                                    onCancel={cancelForm}
                                    loading={!!updateMut?.isPending}
                                  />
                                ) : null}
                              </div>
                            </Td>
                          </Tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {/* Delete confirmation */}
            <ConfirmDialog
              open={deleteConfirm !== null}
              title={
                <>
                  Delete referrer <strong>#{deleteConfirm}</strong>?
                </>
              }
              description="The referrer's user account will also be disabled (they can no longer log in). Families keep their link to this referrer, and both are restored together."
              onConfirm={() => {
                if (deleteConfirm != null) {
                  deleteMut?.mutate(deleteConfirm);
                  cancelDelete();
                }
              }}
              onCancel={cancelDelete}
              loading={deleteMut?.isPending}
            />

            {/* Restore confirmation */}
            <ConfirmDialog
              open={restoreConfirm !== null}
              title={
                <>
                  Restore referrer <strong>#{restoreConfirm}</strong>?
                </>
              }
              description="Any linked user accounts disabled by the deletion will be re-enabled."
              onConfirm={() => {
                if (restoreConfirm != null) {
                  restoreMut?.mutate(restoreConfirm);
                  setRestoreConfirm(null);
                }
              }}
              onCancel={() => setRestoreConfirm(null)}
              loading={restoreMut?.isPending}
              confirmLabel="Yes, restore"
              loadingLabel="Restoring…"
              confirmVariant="secondary"
            />

            {/* Approve confirmation */}
            <ConfirmDialog
              open={approveConfirm !== null}
              title={<>Approve this referrer?</>}
              description="They will be able to send family invite emails and will receive a notification."
              onConfirm={() => {
                if (approveConfirm != null) {
                  approveMut.mutate(approveConfirm);
                  setApproveConfirm(null);
                }
              }}
              onCancel={() => setApproveConfirm(null)}
              loading={approveMut.isPending}
              confirmLabel="Yes, approve"
              loadingLabel="Approving…"
              confirmVariant="secondary"
            />

            {/* Reject confirmation */}
            <ConfirmDialog
              open={rejectConfirm !== null}
              title={<>Reject this referrer?</>}
              description="They will lose access and will receive a notification."
              onConfirm={() => {
                if (rejectConfirm != null) {
                  rejectMut.mutate(rejectConfirm);
                  setRejectConfirm(null);
                }
              }}
              onCancel={() => setRejectConfirm(null)}
              loading={rejectMut.isPending}
              confirmLabel="Yes, reject"
              loadingLabel="Rejecting…"
              confirmVariant="danger"
            />

            {/* Send email — one composer for the whole table, prefilled per row */}
            <AdminEmailComposer
              open={sendEmailReferrer !== null}
              contextLabel={sendEmailReferrer ? `Referrer ${sendEmailReferrer.id} — ${sendEmailReferrer.name}` : null}
              prefilledRecipient={sendEmailReferrer?.email ?? null}
              recipientOptions={sendEmailReferrer?.email ? [{ email: sendEmailReferrer.email, label: "Referrer" }] : null}
              onClose={() => setSendEmailReferrer(null)}
            />

            {/* Reset sent emails confirmation */}
            <ConfirmDialog
              open={resetSentEmailsConfirm !== null}
              title={
                <>
                  Reset sent emails for referrer <strong>#{resetSentEmailsConfirm}</strong>?
                </>
              }
              description="Clears the record of their sent invite emails so they can send up to their limit again."
              onConfirm={() => {
                if (resetSentEmailsConfirm != null) {
                  resetSentEmailsMut.mutate(resetSentEmailsConfirm);
                  setResetSentEmailsConfirm(null);
                }
              }}
              onCancel={() => setResetSentEmailsConfirm(null)}
              loading={resetSentEmailsMut.isPending}
              confirmLabel="Yes, reset"
              loadingLabel="Resetting…"
              confirmVariant="secondary"
            />

            {/* Pagination */}
            <Pagination
              page={pagination.page}
              totalPages={pageInfo.totalPages}
              total={listData?.total ?? 0}
              pageSize={pagination.pageSize}
              onPageChange={pagination.goToPage}
              onPageSizeChange={pagination.setPageSize}
            />

            {/* Unredeemed invite codes we're waiting on (active tab only) */}
            {!isDeletedView && <PendingInvitesSection />}
          </div>

          {/* Errors */}
          <MutationErrors
            mutations={[createMut, updateMut, deleteMut, restoreMut, approveMut, rejectMut, resetSentEmailsMut].filter(
              (m): m is NonNullable<typeof m> => m != null
            )}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}
