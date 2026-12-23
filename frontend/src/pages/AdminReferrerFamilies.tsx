/** Admin — Referrer Detail + Families Management */

import { useQuery } from "@tanstack/react-query";
import React, { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { AdminEmailComposer, type EmailRecipientOption } from "../components/AdminEmailComposer";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ColumnHeader } from "../components/ColumnHeader";
import { DraggableTh } from "../components/DraggableTh";
import { defaultFamilyForm, defaultReferrerForm } from "../components/defaults";
import { FamilyForm } from "../components/FamilyForm";
import { FamilyTableRow } from "../components/FamilyTableRow";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import {
  HierarchicalManage,
  type HierarchicalManageChildCallbacks,
  type HierarchicalManageParentRenderProps,
  type HierarchicalManageRenderContext,
} from "../components/HierarchicalManage";
import { InfoRow } from "../components/InfoRow";
import { MutationErrors } from "../components/MutationErrors";
import { ReferrerForm } from "../components/ReferrerForm";
import { ResizeTh } from "../components/ResizeTh";
import { Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "../components/Table";
import { TableToolbar, ViewControls } from "../components/TableToolbar";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDeliveryUsers } from "../hooks/useDeliveryUsers";
import { useTableWidth } from "../hooks/useTableWidth";
import { useWishLockActions } from "../hooks/useWishLockActions";
import {
  adminCreateFamily,
  adminDeleteFamily,
  adminGetFamily,
  adminGetReferrer,
  adminListDeletedFamilies,
  adminListReferrerFamilies,
  adminRestoreFamily,
  adminUpdateFamily,
  adminUpdateReferrer,
} from "../lib/api";
import {
  adminDeletedFamilies,
  adminDeletedPeople,
  adminDeletedReferrerFamilies,
  adminDeletedUsers,
  adminDeliverySlips,
  adminFamilies,
  adminFamiliesDropdown,
  adminPackingSlips,
  adminPeople,
  adminReferrerDetail,
  adminReferrerFamilies,
  adminReferrers,
  adminReviewQueue,
  adminUsers,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { formatDateTime, getApprovalStatusRowClass, normalizeUpdatePayload } from "../lib/utils";
import type { FamilyDetail, FamilyPayload, ReferrerDetail } from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 220 };

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
/**
 * The inner component is keyed by the route's referrer id, so navigating to
 * a different referrer's families page remounts it instead of reusing the
 * instance. That guarantees the persisted view state (page/tab) re-hydrates
 * from the new referrer's storage slot — without the key, a param change
 * would carry the previous referrer's view over *and* write it into the new
 * referrer's slot.
 */
export default function AdminReferrerFamilies() {
  const { id: refId } = useParams<{ id: string }>();
  const refIdNum = parseInt(refId!, 10);
  return <ReferrerFamiliesPage key={refIdNum} refIdNum={refIdNum} />;
}

function ReferrerFamiliesPage({ refIdNum }: { refIdNum: number }) {
  const refIdStr = String(refIdNum);

  const referrerKey = adminReferrerDetail(refIdStr);
  const familiesKey = adminReferrerFamilies(refIdStr);
  const deletedFamiliesKey = adminDeletedReferrerFamilies(refIdStr);

  // Recipient prefill for the page-level "Send email" button. Shares the
  // adminReferrerDetail key with HierarchicalManage's parent fetch (dedupes).
  const { data: referrerDetail } = useQuery({
    queryKey: referrerKey,
    queryFn: () => adminGetReferrer(refIdNum),
  });

  // Target of the page-level composer: the referrer itself (header button) or
  // one of the row's families (row action menu)
  const [sendEmailTarget, setSendEmailTarget] = useState<{ type: "referrer" } | { type: "family"; family: FamilyDetail } | null>(null);

  // Known recipients for the composer select: the referrer (always — the page
  // subject) and the target family's contact when a family row is the target
  const recipientOptions = useMemo(() => {
    const options: EmailRecipientOption[] = [];
    if (referrerDetail?.email) options.push({ email: referrerDetail.email, label: "Referrer" });
    if (sendEmailTarget?.type === "family" && sendEmailTarget.family.contact_email) {
      options.push({ email: sendEmailTarget.family.contact_email, label: "Family contact" });
    }
    return options;
  }, [referrerDetail, sendEmailTarget]);

  // Wish-lock row actions (unapprove / fully approve) — also refreshes
  // this referrer's scoped family list
  const { resetMut, fullyApproveMut, onResetLock, onFullyApprove, confirmDialogs } = useWishLockActions({
    extraInvalidationKeys: [familiesKey],
  });

  // Delivery users lookup (for dropdown)
  const { deliveryUserMap, deliveryUsersLoading } = useDeliveryUsers();

  // Column visibility + user column order — this page's own view of the
  // families column set (separate from the main families page's; an admin
  // may use the two tables for different purposes).
  const { visibleColumns, apiColumns } = useColumnVisibility("adminReferrerFamilies");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminReferrerFamilies", visibleColumns);
  const { widthClass } = useTableWidth("adminReferrerFamilies");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackLink to={ROUTES.ADMIN_REFERRERS} label="Referrers" />} />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          <div className="mb-6">
            <h2 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Referrer &amp; Families</h2>
          </div>

          {/* View controls (no filters on this page — the families table lives
            inside the hierarchical view below the referrer card) */}
          <TableToolbar
            actions={
              <ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminReferrerFamilies">
                <Button variant="secondary" onClick={() => setSendEmailTarget({ type: "referrer" })}>
                  Send email
                </Button>
              </ViewControls>
            }
          />

          <HierarchicalManage
            parent={{
              id: refIdNum,
              queryKey: referrerKey,
              fetchFn: adminGetReferrer,
              updateApi: adminUpdateReferrer,
              render: (props) => <ReferrerCard {...props} />,
            }}
            child={{
              queryKey: familiesKey,
              listFn: (params) => adminListReferrerFamilies(refIdNum, params ? { ...params, columns: apiColumns } : undefined),
              detailFn: adminGetFamily,
              createApi: (data) => adminCreateFamily(data),
              updateApi: adminUpdateFamily,
              deleteApi: adminDeleteFamily,
              restoreApi: adminRestoreFamily,
              createNormaliseFn: (formData) => ({ ...formData, referrer_id: refIdNum }),
              updateNormaliseFn: (formData, original) => normalizeUpdatePayload(formData, original) as FamilyPayload,
              formDefault: defaultFamilyForm as unknown as FamilyPayload,
              formComponent: FamilyForm,
              formExtra: {
                showReferrerNotes: true,
                showCashOnly: true,
                showDeliveryMethod: true,
                showDeliverySchedule: true,
                showHandedOff: true,
                deliveryUserMap,
                deliveryUsersLoading,
              } as Partial<React.ComponentProps<typeof FamilyForm>>,
              render: (rows, callbacks, ctx) => (
                <FamiliesTable
                  rows={rows as FamilyDetail[]}
                  callbacks={callbacks}
                  isDeletedView={ctx.isDeletedView}
                  displayId={ctx.displayId}
                  displayColumns={displayColumns}
                  onReorder={reorder}
                  onMoveBy={moveBy}
                  onDropToEnd={moveToEnd}
                  onResetLock={onResetLock}
                  onFullyApprove={onFullyApprove}
                  onSendEmail={(id) => {
                    const fam = (rows as FamilyDetail[]).find((f) => f.id === id);
                    if (fam) setSendEmailTarget({ type: "family", family: fam });
                  }}
                  isLockActionPending={resetMut.isPending || fullyApproveMut.isPending}
                />
              ),
              title: "Families",
              createButtonLabel: "+ Add family",
              sortToggle: { label: "Newest first", value: "-created_at" },
              displayIdControl: true,
              invalidationKeys: [
                familiesKey,
                deletedFamiliesKey,
                adminFamilies,
                adminDeletedFamilies,
                // Delete/restore cascades to the family's user account(s)
                // (users lists), changes slip content, and moves the family
                // in/out of the review queue.
                adminUsers,
                adminDeletedUsers,
                adminPackingSlips,
                adminDeliverySlips,
                adminWishes,
                adminWishCards,
                adminReviewQueue,
                adminFamiliesDropdown,
                // Delete/restore also soft-deletes/restores the family's
                // people (flat people lists), and create/delete/restore
                // changes this referrer's family count (the referrers list,
                // whose prefix also covers this referrer's card).
                adminPeople,
                adminDeletedPeople,
                adminReferrers,
              ],
              entityName: "Family",
            }}
            tabs={{
              deleted: {
                queryKey: deletedFamiliesKey,
                listFn: (params) =>
                  adminListDeletedFamilies({
                    page: params?.page ?? 1,
                    page_size: params?.page_size ?? 20,
                    referrer_id: refIdNum,
                    columns: apiColumns,
                  }),
                readonly: true,
              },
            }}
            pagination={{ enabled: true }}
            storageKey={`adminReferrerFamilies:${refIdNum}`}
            dialogs={{
              deleteDescription: "This will also soft-delete all people in the family.",
              restoreDescription: "This will also restore all people in the family.",
            }}
          />

          {/* Unapprove / fully approve confirmations (shared via useWishLockActions) */}
          {confirmDialogs}

          {/* Lock-action failures (HierarchicalManage only toasts its own CRUD mutations) */}
          <MutationErrors mutations={[resetMut, fullyApproveMut]} />

          {/* Send email — one composer for the referrer (header) and the family
            rows (action menu); recipient select over the known recipients */}
          <AdminEmailComposer
            open={sendEmailTarget !== null}
            contextLabel={
              sendEmailTarget === null
                ? null
                : sendEmailTarget.type === "referrer"
                  ? referrerDetail
                    ? `Referrer ${referrerDetail.id} — ${referrerDetail.name}`
                    : null
                  : `Family ${sendEmailTarget.family.display_id ?? sendEmailTarget.family.id} — ${sendEmailTarget.family.family_name}`
            }
            prefilledRecipient={
              sendEmailTarget === null
                ? null
                : sendEmailTarget.type === "referrer"
                  ? (referrerDetail?.email ?? null)
                  : (sendEmailTarget.family.contact_email ?? null)
            }
            recipientOptions={recipientOptions}
            onClose={() => setSendEmailTarget(null)}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Parent card render                                                  */
/* ------------------------------------------------------------------ */

function ReferrerCard(props: HierarchicalManageParentRenderProps<ReferrerDetail>) {
  const { data, isEditing, onToggleEdit, isSaving, onSave } = props;

  return (
    <Card className="mb-6">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-semibold text-gray-900">{data ? data.name : "\u2014"}</h3>
          {data && <span className="text-xs font-mono text-gray-400">#{data.id}</span>}
          {data && (
            <span className="inline-flex items-center rounded-full bg-btn-start px-2 py-0.5 text-xs font-semibold text-white">
              {(data.family_count ?? 0) === 1 ? "1 family" : `${data.family_count ?? 0} families`}
            </span>
          )}
        </div>
        <Button variant="secondary" className="h-8 px-3 text-xs" onClick={onToggleEdit}>
          {isEditing ? "Cancel" : "Edit"}
        </Button>
      </div>

      {isEditing ? (
        <ReferrerForm
          title="Edit Referrer"
          initial={data ?? defaultReferrerForm}
          isEdit={true}
          onSubmit={onSave}
          onCancel={() => onToggleEdit()}
          loading={isSaving}
        />
      ) : (
        data && (
          <div className="space-y-0">
            <InfoRow label="Name" value={data.name} truncate />
            <InfoRow label="Phone" value={data.phone_number} truncate />
            <InfoRow label="Pickup Window" value={formatDateTime(data.pickup_window)} truncate />
            <InfoRow label="Family Limit" value={`${data.family_count ?? 0} / ${data.family_limit}`} isLast truncate />
          </div>
        )
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Children table render                                               */
/* ------------------------------------------------------------------ */

/** Plain header labels per column key; FamiliesTable swaps display_id for the sortable/filterable header on the active tab. */
const familyHeaders: Record<string, React.ReactNode> = {
  display_id: "ID",
  family_name: "Family Name",
  family_wish: "Family Wish",
  bio: "Bio",
  contact_name: "Contact",
  referrer_id: "Referrer",
  delivery: "Delivery Person",
  delivery_method: "Delivery Method",
  delivery_date: "Delivery Date",
  delivery_time: "Delivery Time",
  handed_off_at: "Handed Off",
  claim: "Sponsorship",
  cash_only: "Cash Only",
  referrer_notes: "Referrer Notes",
  phone_number: "Phone",
  address: "Address",
  person_count: "People",
  verification_status: "Verification",
  wish_approval_status: "Wish Approval",
  wish_review_requested_at: "Review Requested",
  wish_rejection_reason: "Rejection Reason",
};

function FamiliesTable({
  rows,
  callbacks,
  isDeletedView,
  displayId,
  displayColumns,
  onReorder,
  onMoveBy,
  onDropToEnd,
  onResetLock,
  onFullyApprove,
  onSendEmail,
  isLockActionPending,
}: {
  rows: FamilyDetail[];
  callbacks: HierarchicalManageChildCallbacks;
  isDeletedView: boolean;
  displayId?: HierarchicalManageRenderContext["displayId"];
  displayColumns: string[];
  onReorder: (dragged: string[], targetKey: string, position: "before" | "after") => void;
  onMoveBy: (unit: string[], delta: -1 | 1) => void;
  onDropToEnd: (dragged: string[]) => void;
  onResetLock: (id: number, familyName: string) => void;
  onFullyApprove: (id: number, familyName: string) => void;
  onSendEmail: (id: number) => void;
  isLockActionPending: boolean;
}) {
  // This page's own width preference (separate view of the families column set).
  const { widthFor, resizeProps, defs } = useColumnWidths("adminReferrerFamilies", STATIC_COLUMN_WIDTHS);
  const { fitColumns } = useTableWidth("adminReferrerFamilies");
  const labels = columnLabels(defs);
  const headers: Record<string, React.ReactNode> = {
    ...familyHeaders,
    display_id: displayId ? (
      <ColumnHeader
        label="ID"
        field="display_id"
        searchKind="text"
        sortField={displayId.sortField}
        columnSearch={{ display_id: displayId.filter }}
        onSort={displayId.onSort}
        onSearchChange={(_key, value) => displayId.onFilterChange(value)}
      />
    ) : (
      "ID"
    ),
  };
  if (rows.length === 0) {
    return (
      <Card>
        <p className="py-8 text-center text-gray-400">
          {isDeletedView ? "No deleted families for this referrer." : "No families for this referrer yet."}
        </p>
      </Card>
    );
  }

  return (
    <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
      {/* Columns render in this page's own user order (same column set as the main families page). */}
      <TableHead>
        {displayColumns.map((key) => (
          <DraggableTh key={key} unit={[key]} onReorder={onReorder} onMoveBy={onMoveBy} {...resizeProps(key, labels[key])}>
            {headers[key]}
          </DraggableTh>
        ))}
        <ResizeTh onDropToEnd={onDropToEnd} {...resizeProps("actions", "Actions")}>
          Actions
        </ResizeTh>
      </TableHead>
      <TableBody>
        {rows.map((f) => (
          <React.Fragment key={f.id}>
            <Tr className={getApprovalStatusRowClass(f)}>
              <FamilyTableRow
                family={f}
                visibleColumns={displayColumns}
                isDeletedView={isDeletedView}
                isEditing={callbacks.isEditing(f.id)}
                fromReferrer
                onEdit={(id) => (callbacks.isEditing(id) ? callbacks.cancelForm?.() : callbacks.onEdit(id))}
                onDelete={callbacks.onDelete}
                onRestore={callbacks.onRestore}
                onResetLock={onResetLock}
                onFullyApprove={onFullyApprove}
                onSendEmail={onSendEmail}
                isDeleting={callbacks.isDeleting}
                isRestoring={callbacks.isRestoring}
                isLockActionPending={isLockActionPending}
              />
            </Tr>
            {callbacks.editingId === f.id && (
              <Tr key={`${f.id}-edit`}>
                <Td colSpan={displayColumns.length + 1} className="!py-3">
                  <div className="rounded-xl bg-gray-50 p-4">
                    {callbacks.detailLoading ? (
                      <div className="flex items-center justify-center gap-3 py-6 text-btn-start">
                        <Spinner size="sm" />
                        <span className="text-sm font-medium">Loading…</span>
                      </div>
                    ) : callbacks.editFormComponent && callbacks.editFormProps ? (
                      <callbacks.editFormComponent {...callbacks.editFormProps} />
                    ) : null}
                  </div>
                </Td>
              </Tr>
            )}
          </React.Fragment>
        ))}
      </TableBody>
    </Table>
  );
}
