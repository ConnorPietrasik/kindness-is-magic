/**
 * Admin — Invite Codes Management
 *
 * List, filter, revoke, extend, and remind invite codes. New codes are
 * generated from the Referrers page (InviteGenerator).
 * Uses useCrudManager for list query and revoke mutation; extend and remind
 * are standalone mutations (non-destructive, no confirm dialog).
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { ApprovalBadge } from "../components/ApprovalBadge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DraggableTh } from "../components/DraggableTh";
import { ExpiredBadge } from "../components/ExpiredBadge";
import { FilterInput } from "../components/FilterInput";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "../components/Table";
import { FilterField, FilterGroup, TableToolbar, ViewControls } from "../components/TableToolbar";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useCrudManager } from "../hooks/useCrudManager";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import { adminExtendInvite, adminListInvites, adminRemindInvite, adminRevokeInvite } from "../lib/api";
import { adminInvites } from "../lib/queryKeys";
import { formatDateTime, isExpiredInvite } from "../lib/utils";
import type { InviteListParams } from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 250 };

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

// showRedeemed is tri-state: undefined = all, true = redeemed only,
// false = unredeemed only.
interface AdminInviteCodesView {
  showRedeemed: boolean | undefined;
  showExpired: boolean | undefined;
  search: string;
}

const DEFAULT_VIEW: AdminInviteCodesView = { showRedeemed: undefined, showExpired: undefined, search: "" };

export function sanitizeInviteCodesView(raw: unknown): Partial<AdminInviteCodesView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const showRedeemed = typeof r.showRedeemed === "boolean" ? r.showRedeemed : undefined;
  const showExpired = typeof r.showExpired === "boolean" ? r.showExpired : undefined;
  return {
    showRedeemed,
    // "Expired" (unredeemed-and-lapsed) can never hold alongside "Redeemed
    // only" — drop it on rehydration, the same as the checkbox change
    // handlers do, so a stored value can't yield the impossible (always
    // empty) combination.
    showExpired: showRedeemed === true && showExpired === true ? undefined : showExpired,
    search: typeof r.search === "string" ? r.search : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminInviteCodes() {
  const pagination = usePagination({ storageKey: "adminInvites" });
  const queryClient = useQueryClient();
  const toast = useToast();

  const [view, setView] = usePersistentState(listViewKey("adminInvites", "filters"), DEFAULT_VIEW, sanitizeInviteCodesView);
  const [revokeConfirm, setRevokeConfirm] = useState<number | null>(null);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminInvites");
  const { orderedKeys, reorder, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminInvites", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminInvites", STATIC_COLUMN_WIDTHS);
  const { widthClass, fitColumns } = useTableWidth("adminInvites");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));

  function handleClearView() {
    setView(DEFAULT_VIEW);
    pagination.reset();
  }

  const isViewNonDefault =
    view.showRedeemed !== undefined ||
    view.showExpired !== undefined ||
    view.search !== "" ||
    pagination.page !== pagination.defaultPage ||
    pagination.pageSize !== pagination.defaultPageSize;

  const listParams = useMemo<InviteListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      redeemed: view.showRedeemed ?? undefined,
      expired: view.showExpired ?? undefined,
      search: debouncedSearch || undefined,
    }),
    [pagination.params, apiColumns, view.showRedeemed, view.showExpired, debouncedSearch]
  );

  // useCrudManager for list + revoke
  const {
    listData,
    listLoading,
    deleteMut: revokeMut,
  } = useCrudManager({
    rootKey: adminInvites,
    listFn: adminListInvites,
    listParams,
    deleteFn: (id: number) => adminRevokeInvite(id).then(() => undefined),
    invalidationKeys: [adminInvites],
    entityName: "Invite code",
  });

  // Standalone mutation (not another useCrudManager slot): re-arms an
  // unredeemed code — lapsed or revoked — with the same code, so the invitee
  // can still register with the code already in their email. Non-destructive
  // and reversible, so no confirm dialog.
  const extendMut = useMutation({
    mutationFn: (id: number) => adminExtendInvite(id),
    onSuccess: (invite) => {
      toast.success(`Invite ${invite.code} extended — now expires ${formatDateTime(invite.expires_at)}`);
      void queryClient.invalidateQueries({ queryKey: adminInvites });
    },
  });

  // Standalone mutation (like extend): re-arms a lapsed locked code if needed
  // and re-sends the invite email to its locked address. A blocked send is a
  // soft failure — a successful response with `email_error` (the re-arm still
  // applied), surfaced as an info toast like the generator's email_error.
  const remindMut = useMutation({
    mutationFn: ({ id }: { id: number; previousExpiry: string }) => adminRemindInvite(id),
    onSuccess: (data, vars) => {
      void queryClient.invalidateQueries({ queryKey: adminInvites });
      if (data.email_error) {
        toast.info(data.email_error);
        return;
      }
      const re_armed = data.expires_at !== vars.previousExpiry;
      toast.success(
        re_armed
          ? `Reminder sent to ${data.locked_email} — invite re-armed, now expires ${formatDateTime(data.expires_at)}`
          : `Reminder sent to ${data.locked_email}`
      );
    },
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const invites = listData?.invites ?? [];

  // "Expired" means unredeemed-and-lapsed, so it can never hold alongside
  // "Redeemed only" — the pair would just render an empty table.
  const expiredFilterBlocked = view.showRedeemed === true;

  if (listLoading) return <PageSpinner />;

  // Header cells per column key.
  const inviteHeaders: Record<string, React.ReactNode> = {
    code: "Code",
    family_limit: "Family Limit",
    locked_email: "Locked Email",
    created_by_admin_name: "Created By",
    created_at: "Created",
    expires_at: "Expires",
    redeemed: "Redeemed",
    referrer_approval_status: "Status",
  };
  const inviteLabels = columnLabels(defs);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6">
            <h2 className="text-xl font-bold text-violet-950">Invite Codes</h2>
          </div>

          {/* Info note */}
          <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
            Email-locked codes are auto-approved when redeemed. Unlocked codes require manual approval. Extend re-arms an unredeemed code —
            lapsed or revoked — with the code unchanged, but the expiry date in the invitee's email is not resent. Send reminder re-arms a
            lapsed locked code (if needed) and re-sends the invite email — code and Get Started link — to its locked address.
          </div>

          {/* Filters + view controls */}
          <TableToolbar
            actions={
              <ViewControls
                isViewNonDefault={isViewNonDefault}
                onClearView={handleClearView}
                isDefaultOrder={isDefaultOrder}
                onResetOrder={resetOrder}
                resourceKey="adminInvites"
              />
            }
          >
            <FilterField label="Code or email" className="min-w-56 flex-1">
              <FilterInput
                className="w-full"
                placeholder="Code or email…"
                ariaLabel="Code or email"
                value={view.search}
                onChange={(search) => setView((v) => ({ ...v, search }))}
              />
            </FilterField>

            {/* No hint: only redeemed/unredeemed are mutually exclusive — the
              Expired box's own title explains what it may combine with. */}
            <FilterField label="State">
              <FilterGroup className="gap-4">
                <label className="flex items-center gap-1.5 text-sm text-gray-600">
                  <input
                    type="checkbox"
                    checked={view.showRedeemed === true}
                    onChange={(e) => {
                      const redeemedOnly = e.target.checked;
                      setView((v) => ({
                        ...v,
                        showRedeemed: redeemedOnly ? true : undefined,
                        ...(redeemedOnly ? { showExpired: undefined } : {}),
                      }));
                    }}
                    className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                  />
                  Redeemed only
                </label>
                <label className="flex items-center gap-1.5 text-sm text-gray-600">
                  <input
                    type="checkbox"
                    checked={view.showRedeemed === false}
                    onChange={(e) => setView((v) => ({ ...v, showRedeemed: e.target.checked ? false : undefined }))}
                    className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                  />
                  Unredeemed only
                </label>
                <label
                  className={`flex items-center gap-1.5 text-sm ${expiredFilterBlocked ? "cursor-not-allowed text-gray-400" : "text-gray-600"}`}
                >
                  <input
                    type="checkbox"
                    checked={view.showExpired === true}
                    onChange={(e) => setView((v) => ({ ...v, showExpired: e.target.checked ? true : undefined }))}
                    disabled={expiredFilterBlocked}
                    title={expiredFilterBlocked ? "Expired codes are unredeemed, so this cannot combine with Redeemed only." : undefined}
                    className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500 disabled:cursor-not-allowed"
                  />
                  Expired only
                </label>
              </FilterGroup>
            </FilterField>
          </TableToolbar>

          {/* Table */}
          {invites.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-gray-400">No invite codes found.</p>
            </Card>
          ) : (
            <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
              <TableHead>
                {displayColumns.map((key) => (
                  <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, inviteLabels[key])}>
                    {inviteHeaders[key]}
                  </DraggableTh>
                ))}
                <ResizeTh {...resizeProps("actions", "Actions")}>Actions</ResizeTh>
              </TableHead>
              <TableBody>
                {invites.map((invite) => {
                  const inviteCells: Record<string, React.ReactNode> = {
                    code: <Td className="font-mono font-semibold">{invite.code}</Td>,
                    family_limit: <Td>{invite.family_limit}</Td>,
                    locked_email: <Td>{invite.locked_email ?? <span className="text-gray-400">—</span>}</Td>,
                    created_by_admin_name: <Td>{invite.created_by_admin_name ?? <span className="text-gray-400">—</span>}</Td>,
                    created_at: <Td className="text-sm text-gray-500">{formatDateTime(invite.created_at)}</Td>,
                    expires_at: (
                      <Td className="text-sm text-gray-500">
                        {formatDateTime(invite.expires_at)}
                        {/* Redeemed codes lapse too, but that lapse means nothing — the code is used. */}
                        {isExpiredInvite(invite) && <ExpiredBadge />}
                      </Td>
                    ),
                    redeemed: (
                      <Td>
                        {invite.redeemed ? (
                          <span className="text-sm text-gray-600">
                            <span title="Redeemed" role="img" aria-label="Redeemed">
                              ✅
                            </span>
                            {invite.redeemed_by_referrer_name && (
                              <span className="ml-1 text-gray-400">({invite.redeemed_by_referrer_name})</span>
                            )}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </Td>
                    ),
                    referrer_approval_status: (
                      <Td>
                        {invite.redeemed && invite.referrer_approval_status ? (
                          <ApprovalBadge status={invite.referrer_approval_status} />
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </Td>
                    ),
                  };
                  return (
                    <Tr key={invite.id}>
                      {displayColumns.map((key) => (
                        <Fragment key={key}>{inviteCells[key]}</Fragment>
                      ))}
                      <Td>
                        {!invite.redeemed && (
                          <div className="flex flex-wrap items-center gap-2">
                            {invite.locked_email && (
                              <Button
                                variant="secondary"
                                size="sm"
                                className="px-3 py-1.5 text-xs"
                                onClick={() => remindMut.mutate({ id: invite.id, previousExpiry: invite.expires_at })}
                                disabled={remindMut.isPending || revokeMut.isPending || extendMut.isPending}
                              >
                                Send reminder
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              size="sm"
                              className="px-3 py-1.5 text-xs"
                              onClick={() => extendMut.mutate(invite.id)}
                              disabled={extendMut.isPending || revokeMut.isPending || remindMut.isPending}
                            >
                              Extend
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              className="px-3 py-1.5 text-xs"
                              onClick={() => setRevokeConfirm(invite.id)}
                              disabled={revokeMut.isPending || extendMut.isPending || remindMut.isPending}
                            >
                              Revoke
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

          {/* Revoke confirmation */}
          <ConfirmDialog
            open={revokeConfirm !== null}
            title={<>Revoke this invite code?</>}
            description="The code will expire immediately and can no longer be used. Extend re-arms it if you change your mind."
            onConfirm={() => {
              if (revokeConfirm != null) {
                revokeMut.mutate(revokeConfirm);
                setRevokeConfirm(null);
              }
            }}
            onCancel={() => setRevokeConfirm(null)}
            loading={revokeMut.isPending}
            confirmLabel="Yes, revoke"
            loadingLabel="Revoking…"
            confirmVariant="danger"
          />

          {/* Errors */}
          <MutationErrors mutations={[revokeMut, extendMut, remindMut]} />
        </FitWidthProvider>
      </main>
    </div>
  );
}
