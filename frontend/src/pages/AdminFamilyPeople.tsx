/** Admin — Family Detail + People Management */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { Fragment, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ActionsDropdown } from "../components/ActionsDropdown";
import { AdminEmailComposer, type EmailRecipientOption } from "../components/AdminEmailComposer";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ClaimBadge } from "../components/ClaimBadge";
import { ColumnHeader } from "../components/ColumnHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DisplayId } from "../components/DisplayId";
import { DraggableTh } from "../components/DraggableTh";
import { defaultFamilyForm, defaultPersonForm } from "../components/defaults";
import { FamilyForm } from "../components/FamilyForm";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import {
  HierarchicalManage,
  type HierarchicalManageChildCallbacks,
  type HierarchicalManageParentRenderProps,
  type HierarchicalManageRenderContext,
} from "../components/HierarchicalManage";
import { InfoRow } from "../components/InfoRow";
import { InternalNotesSection } from "../components/InternalNotesSection";
import { MutationErrors } from "../components/MutationErrors";
import { PersonForm } from "../components/PersonForm";
import { ResizeTh } from "../components/ResizeTh";
import { Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "../components/Table";
import { TableToolbar, ViewControls } from "../components/TableToolbar";
import { WishCellAdult, WishCellType, WishCountMark, wishText } from "../components/WishCell";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDeliveryUsers } from "../hooks/useDeliveryUsers";
import { useReferrersDropdown } from "../hooks/useDropdowns";
import { useTableWidth } from "../hooks/useTableWidth";
import { useWishLockActions } from "../hooks/useWishLockActions";
import {
  adminCreatePerson,
  adminDeletePerson,
  adminGetFamily,
  adminGetReferrer,
  adminListDeletedPeople,
  adminListFamilyPeople,
  adminRestorePerson,
  adminUpdateFamily,
  adminUpdatePerson,
  getPerson,
} from "../lib/api";
import {
  adminDeletedFamilyPeople,
  adminDeletedPeople,
  adminDeletedReferrerFamiliesAll,
  adminDeletedUsers,
  adminDeliverySlips,
  adminFamilies,
  adminFamiliesDropdown,
  adminFamilyDetail,
  adminFamilyPeople,
  adminPackingSlips,
  adminPeople,
  adminReferrerDetail,
  adminReferrerFamilies,
  adminReferrerFamiliesAll,
  adminReferrers,
  adminReviewQueue,
  adminUsers,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";
import { deliveryMethodLabel, deliveryTimeLabel, formatDateTime, formatDay, normalizeUpdatePayload } from "../lib/utils";
import type { FamilyDetail, FamilyPayload, PersonDetail, PersonPayload, WishSummary } from "../types";
import { personRoleLabel } from "../types";

/**
 * Page-level column widths, merged over the registry defaults: Actions (not in
 * the registry) and the ID, which carries a wish-count mark and so is wider
 * than the shared default.
 */
const STATIC_COLUMN_WIDTHS = { actions: 200, display_id: 112 };

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
/**
 * Keyed by the route's family id so navigating between families remounts and
 * re-hydrates the persisted view state from the new family's storage slot.
 */
export default function AdminFamilyPeople() {
  const { id: famId } = useParams<{ id: string }>();
  const famIdNum = parseInt(famId!, 10);
  return <FamilyPeoplePage key={famIdNum} famIdNum={famIdNum} />;
}

function FamilyPeoplePage({ famIdNum }: { famIdNum: number }) {
  const famIdStr = String(famIdNum);

  const peopleKey = adminFamilyPeople(famIdStr);
  const deletedPeopleKey = adminDeletedFamilyPeople(famIdStr);
  const familyKey = adminFamilyDetail(famIdStr);

  const { referrerMap, referrersLoading } = useReferrersDropdown();

  const { deliveryUserMap, deliveryUsersLoading } = useDeliveryUsers();

  const [searchParams] = useSearchParams();
  const cameFromReferrer = searchParams.get("from") === "referrer";

  const { data: familyDetail } = useQuery({
    queryKey: adminFamilyDetail(famIdStr),
    queryFn: () => adminGetFamily(famIdNum),
    enabled: cameFromReferrer,
  });

  const [sendEmailOpen, setSendEmailOpen] = useState(false);

  // Fetched only while the composer is open. If this page ever gains
  // pagination, give this query its own key segment.
  const { data: peopleForContext } = useQuery({
    queryKey: peopleKey,
    queryFn: () => adminListFamilyPeople(famIdNum, { page: 1, page_size: 100 }),
    enabled: sendEmailOpen,
  });

  const familyReferrerId = familyDetail?.referrer_id != null && familyDetail.referrer_id > 0 ? familyDetail.referrer_id : null;
  const { data: referrerDetail } = useQuery({
    queryKey: adminReferrerDetail(String(familyReferrerId ?? 0)),
    queryFn: () => adminGetReferrer(familyReferrerId!),
    enabled: sendEmailOpen && familyReferrerId != null,
  });

  const { visibleColumns, apiColumns } = useColumnVisibility("adminFamilyPeople");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminFamilyPeople", visibleColumns);
  const { widthClass } = useTableWidth("adminFamilyPeople");

  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const backLinkTo =
    cameFromReferrer && familyDetail?.referrer_id != null && familyDetail.referrer_id > 0
      ? route.adminReferrerFamilies(familyDetail.referrer_id)
      : ROUTES.ADMIN_FAMILIES;

  const recipientOptions = useMemo(() => {
    const options: EmailRecipientOption[] = [];
    if (familyDetail?.contact_email) options.push({ email: familyDetail.contact_email, label: "Family contact" });
    if (referrerDetail?.email) options.push({ email: referrerDetail.email, label: "Referrer" });
    return options;
  }, [familyDetail, referrerDetail]);

  const emailContext = useMemo(() => {
    if (!familyDetail) return null;
    const familyWish = familyDetail.family_wish ?? "";
    const people = peopleForContext?.people ?? [];
    if (!familyWish && people.length === 0) return null;
    return (
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Family wishes</p>
        {familyWish && (
          <p>
            <span className="font-medium text-gray-900">Family:</span> {familyWish}
          </p>
        )}
        {people.map((p) => (
          <p key={p.id}>
            <span className="font-medium text-gray-900">
              {p.given_name}
              {p.age > 0 ? ` (${p.age})` : ""}:
            </span>{" "}
            {personWishText(p.wishes)}
          </p>
        ))}
      </div>
    );
  }, [familyDetail, peopleForContext]);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar
        left={
          <Link to={backLinkTo} className="text-sm text-white/80 transition-colors hover:text-white">
            ← Back
          </Link>
        }
      />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          <div className="mb-6">
            <h2 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Family &amp; People</h2>
          </div>

          {/* View controls (no filters on this page — the people table lives
            inside the hierarchical view below the family card) */}
          <TableToolbar
            actions={
              <ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminFamilyPeople">
                <Button variant="secondary" onClick={() => setSendEmailOpen(true)}>
                  Send email
                </Button>
              </ViewControls>
            }
          />

          <HierarchicalManage
            parent={{
              id: famIdNum,
              queryKey: familyKey,
              fetchFn: adminGetFamily,
              updateApi: adminUpdateFamily,
              normaliseFn: (formData, original) => normalizeUpdatePayload(formData, original) as FamilyPayload,
              render: (props) => (
                <FamilyCard
                  {...props}
                  famId={famIdNum}
                  referrerMap={referrerMap}
                  referrersLoading={referrersLoading}
                  deliveryUserMap={deliveryUserMap}
                  deliveryUsersLoading={deliveryUsersLoading}
                />
              ),
              invalidationKeys: [
                familyKey,
                adminFamilies,
                adminFamiliesDropdown,
                adminPackingSlips,
                adminDeliverySlips,
                adminWishes,
                adminWishCards,
                adminReviewQueue,
                adminUsers,
                adminDeletedUsers,
                adminReferrerFamiliesAll,
                adminDeletedReferrerFamiliesAll,
                adminReferrers,
              ],
              entityName: "Family",
            }}
            child={{
              queryKey: peopleKey,
              listFn: (params) => adminListFamilyPeople(famIdNum, params ? { ...params, columns: apiColumns } : undefined),
              detailFn: getPerson,
              createNormaliseFn: (formData) => ({ ...formData, family_id: famIdNum }) as PersonPayload,
              createApi: (data) => adminCreatePerson(data),
              updateApi: adminUpdatePerson,
              deleteApi: adminDeletePerson,
              restoreApi: adminRestorePerson,
              updateNormaliseFn: (formData, original) => normalizeUpdatePayload(formData as PersonPayload, original),
              formDefault: defaultPersonForm as unknown as PersonPayload,
              formComponent: PersonForm,
              render: (rows, callbacks, ctx) => (
                <PeopleTable
                  rows={rows as PersonDetail[]}
                  callbacks={callbacks}
                  isDeletedView={ctx.isDeletedView}
                  displayId={ctx.displayId}
                  displayColumns={displayColumns}
                  onReorder={reorder}
                  onMoveBy={moveBy}
                  onDropToEnd={moveToEnd}
                />
              ),
              title: "People",
              createButtonLabel: "+ Add person",
              sortToggle: { label: "Newest first", value: "-created_at" },
              displayIdControl: true,
              invalidationKeys: [
                peopleKey,
                deletedPeopleKey,
                familyKey,
                adminPeople,
                adminDeletedPeople,
                adminFamilies,
                adminReferrerFamiliesAll,
                adminPackingSlips,
                adminWishes,
                adminWishCards,
                adminReviewQueue,
              ],
              entityName: "Person",
            }}
            tabs={{
              deleted: {
                queryKey: deletedPeopleKey,
                listFn: (params) =>
                  adminListDeletedPeople({
                    page: params?.page ?? 1,
                    page_size: params?.page_size ?? 20,
                    family_id: famIdNum,
                    columns: apiColumns,
                  }),
                readonly: true,
              },
            }}
            storageKey={`adminFamilyPeople:${famIdNum}`}
          />

          {/* Send email — prefilled from the family contact; the recipient
            select also offers the family's referrer ("Other…" for anyone) */}
          <AdminEmailComposer
            open={sendEmailOpen}
            contextLabel={familyDetail ? `Family ${familyDetail.display_id ?? familyDetail.id} — ${familyDetail.family_name}` : null}
            context={emailContext}
            prefilledRecipient={familyDetail?.contact_email ?? null}
            recipientOptions={recipientOptions}
            onClose={() => setSendEmailOpen(false)}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}

function personWishText(wishes: WishSummary[]): string {
  if (wishes.length === 0) return "—";
  return wishes
    .map((w) => (w.type === "fun" ? `Fun: ${wishText(w)}` : w.type === "practical" ? `Practical: ${wishText(w)}` : wishText(w)))
    .join(" · ");
}

/* ------------------------------------------------------------------ */
/* Parent card render                                                  */
/* ------------------------------------------------------------------ */

function FamilyCard(
  props: HierarchicalManageParentRenderProps<FamilyDetail> & {
    famId: number;
    referrerMap: Record<number, string>;
    referrersLoading: boolean;
    deliveryUserMap: Record<number, string>;
    deliveryUsersLoading: boolean;
  }
) {
  const { data, isEditing, onToggleEdit, isSaving, onSave, famId, referrerMap, referrersLoading, deliveryUserMap, deliveryUsersLoading } =
    props;

  const queryClient = useQueryClient();
  const toast = useToast();
  const approvalStatus = data?.wish_approval_status ?? "entering_wishes";
  const familyKey = adminFamilyDetail(String(famId));

  const [approveConfirm, setApproveConfirm] = useState(false);
  const referrerKey = data?.referrer_id != null && data.referrer_id > 0 ? adminReferrerFamilies(String(data.referrer_id)) : null;
  const { fullyApproveMut } = useWishLockActions({
    extraInvalidationKeys: [
      adminFamilyPeople(String(famId)),
      adminDeletedFamilyPeople(String(famId)),
      ...(referrerKey ? [referrerKey] : []),
    ],
  });

  const saveNotesMut = useMutation({
    mutationFn: (payload: { referrer_notes: string | null }) => adminUpdateFamily(famId, payload),
    onSuccess: (updatedFamily) => {
      queryClient.invalidateQueries({ queryKey: familyKey });
      queryClient.invalidateQueries({ queryKey: adminFamilyPeople(String(famId)) });
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      if (updatedFamily?.referrer_id != null && updatedFamily.referrer_id > 0) {
        queryClient.invalidateQueries({ queryKey: adminReferrerFamilies(String(updatedFamily.referrer_id)) });
      }
      toast.success("Notes saved");
    },
  });

  return (
    <Card className="mb-6">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-gray-900">{data ? data.family_name : "\u2014"}</h3>
            {data && (
              <span className="text-xs font-mono text-gray-400">
                #<DisplayId displayId={data.display_id} familyId={data.id} referrerId={data.referrer_id} />
              </span>
            )}
            {data && (
              <span className="inline-flex items-center rounded-full bg-btn-start px-2 py-0.5 text-xs font-semibold text-white">
                {(data.person_count ?? 0) === 1 ? "1 person" : `${data.person_count ?? 0} people`}
              </span>
            )}
            {/* Sponsorship indicator — a live (non-cancelled) claim. The
              badge's colors track the status (amber while a cash sponsorship
              awaits payment). claim_id always accompanies claim_status on
              this endpoint; the ?? undefined just narrows null → optional
              prop for the type. */}
            {data && data.claim_status != null && (
              <ClaimBadge
                iconOnly
                status={data.claim_status}
                commitmentType={data.claim_commitment_type ?? ""}
                claimId={data.claim_id ?? undefined}
              />
            )}
          </div>
          {data && data.referrer_id != null && data.referrer_id > 0 && (
            <Link
              to={route.adminReferrerFamilies(data.referrer_id)}
              className="text-xs text-gray-400 transition-colors hover:text-violet-600"
            >
              Referrer: {data.referrer_name || `ID ${data.referrer_id}`}
            </Link>
          )}
        </div>
        <div className="flex items-center gap-2">
          {approvalStatus === "fully_approved" && (
            <Link
              to={route.familyWishList(famId)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
            >
              View wish list
            </Link>
          )}
          {data && approvalStatus !== "fully_approved" && (
            <Button
              variant="success"
              className="h-8 px-3 text-xs"
              onClick={() => setApproveConfirm(true)}
              disabled={fullyApproveMut.isPending}
            >
              Fully approve
            </Button>
          )}
          <Button variant="secondary" className="h-8 px-3 text-xs" onClick={onToggleEdit}>
            {isEditing ? "Cancel" : "Edit"}
          </Button>
        </div>
      </div>

      {isEditing ? (
        <FamilyForm
          title="Edit Family"
          initial={data ?? defaultFamilyForm}
          isEdit={true}
          referrerMap={referrerMap}
          referrerOptionsLoading={referrersLoading}
          deliveryUserMap={deliveryUserMap}
          deliveryUsersLoading={deliveryUsersLoading}
          showReferrerNotes
          showCashOnly
          showDeliveryMethod
          showDeliverySchedule
          showHandedOff
          onSubmit={onSave}
          onCancel={() => onToggleEdit()}
          loading={isSaving}
        />
      ) : (
        data && (
          <div className="space-y-0">
            <InfoRow label="Family Name" value={data.family_name} truncate />
            <InfoRow label="Contact" value={data.contact_name} truncate />
            <InfoRow label="Family Wish" value={data.family_wish} truncate />
            <InfoRow label="Bio" value={data.bio} truncate />
            <InfoRow label="Address" value={data.address} truncate />
            <InfoRow label="Phone" value={data.phone_number} truncate />
            <InfoRow
              label="Delivery Person"
              value={data.delivery_user_name || (data.delivery_user_id != null ? `ID ${data.delivery_user_id}` : null)}
              truncate
            />
            <InfoRow label="Delivery Method" value={data.delivery_method ? deliveryMethodLabel(data.delivery_method) : null} truncate />
            <InfoRow label="Delivery Date" value={data.delivery_date ? formatDay(data.delivery_date) : null} truncate />
            <InfoRow label="Delivery Time" value={data.delivery_time ? deliveryTimeLabel(data.delivery_time) : null} truncate />
            <InfoRow label="Handed Off" value={data.handed_off_at ? formatDateTime(data.handed_off_at) : null} isLast truncate />
          </div>
        )
      )}

      {/* Internal Notes section (always available) */}
      {data && (
        <InternalNotesSection
          initialNotes={data.referrer_notes}
          onSave={(notes) => saveNotesMut.mutate({ referrer_notes: notes })}
          isSaving={saveNotesMut.isPending}
        />
      )}

      <ConfirmDialog
        open={approveConfirm}
        title={
          <>
            Fully approve family <strong>{data?.family_name}</strong>?
          </>
        }
        description="This will make the family's wishes visible to donors immediately, skipping referrer review."
        onConfirm={() => {
          setApproveConfirm(false);
          fullyApproveMut.mutate(famId);
        }}
        onCancel={() => setApproveConfirm(false)}
        loading={fullyApproveMut.isPending}
        confirmLabel="Yes, fully approve"
        loadingLabel="Approving…"
        confirmVariant="primary"
      />

      <MutationErrors mutations={[fullyApproveMut]} />
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Children table render                                               */
/* ------------------------------------------------------------------ */

const personHeaders: Record<string, React.ReactNode> = {
  display_id: "ID",
  given_name: "Name",
  age: "Age",
  role: "Role",
  note: "Note",
  created_at: "Created",
};

function PeopleTable({
  rows,
  callbacks,
  isDeletedView,
  displayId,
  displayColumns,
  onReorder,
  onMoveBy,
  onDropToEnd,
}: {
  rows: PersonDetail[];
  callbacks: HierarchicalManageChildCallbacks;
  isDeletedView: boolean;
  displayId?: HierarchicalManageRenderContext["displayId"];
  displayColumns: string[];
  onReorder: (dragged: string[], targetKey: string, position: "before" | "after") => void;
  onMoveBy: (unit: string[], delta: -1 | 1) => void;
  onDropToEnd: (dragged: string[]) => void;
}) {
  const actionColSpan = displayColumns.length + 1 + (displayColumns.includes("wishes") ? 1 : 0);
  const { widthFor, resizeProps, defs } = useColumnWidths("adminFamilyPeople", STATIC_COLUMN_WIDTHS);
  const { fitColumns } = useTableWidth("adminFamilyPeople");
  const labels = columnLabels(defs);
  const headers: Record<string, React.ReactNode> = {
    ...personHeaders,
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
  return (
    <Table
      className="mb-6"
      fit={fitColumns}
      columns={[
        ...displayColumns.flatMap((key) =>
          key === "wishes" ? [Math.round(widthFor(key) / 2), Math.round(widthFor(key) / 2)] : [widthFor(key)]
        ),
        widthFor("actions"),
      ]}
    >
      {rows.length === 0 ? (
        <TableBody>
          <Tr>
            <Td colSpan={actionColSpan} className="!text-center !text-gray-400 py-12">
              {isDeletedView ? "No deleted people in this family." : "No people in this family yet."}
            </Td>
          </Tr>
        </TableBody>
      ) : (
        <>
          <TableHead>
            {displayColumns.map((key) =>
              key === "wishes" ? (
                <React.Fragment key={key}>
                  <DraggableTh unit={["wishes"]} onReorder={onReorder} onMoveBy={onMoveBy}>
                    Practical Wish
                  </DraggableTh>
                  <DraggableTh unit={["wishes"]} onReorder={onReorder} onMoveBy={onMoveBy} {...resizeProps("wishes", "Wishes")}>
                    Fun Wish
                  </DraggableTh>
                </React.Fragment>
              ) : (
                <DraggableTh key={key} unit={[key]} onReorder={onReorder} onMoveBy={onMoveBy} {...resizeProps(key, labels[key])}>
                  {headers[key]}
                </DraggableTh>
              )
            )}
            <ResizeTh onDropToEnd={onDropToEnd} {...resizeProps("actions", "Actions")}>
              Actions
            </ResizeTh>
          </TableHead>
          <TableBody>
            {rows.map((p) => {
              const personCells: Record<string, React.ReactNode> = {
                display_id: (
                  <Td className="text-xs text-gray-400">
                    <DisplayId displayId={p.display_id} familyId={p.family_id} />
                    {/* The deleted tab's ID cell is a status label, not an ID */}
                    {!isDeletedView && <WishCountMark age={p.age} />}
                  </Td>
                ),
                given_name: <Td className="font-medium text-gray-900">{p.given_name}</Td>,
                age: <Td>{p.age}</Td>,
                wishes:
                  p.age >= 18 ? (
                    <WishCellAdult wishes={p.wishes} />
                  ) : (
                    <>
                      <WishCellType wishes={p.wishes} type="practical" />
                      <WishCellType wishes={p.wishes} type="fun" />
                    </>
                  ),
                role: <Td>{personRoleLabel(p.role)}</Td>,
                note: <Td className="text-xs">{p.note || "—"}</Td>,
                created_at: <Td className="text-xs text-gray-500">{new Date(p.created_at).toLocaleDateString()}</Td>,
              };
              return (
                <React.Fragment key={p.id}>
                  <Tr>
                    {displayColumns.map((key) => (
                      <Fragment key={key}>{personCells[key]}</Fragment>
                    ))}
                    <Td>
                      <div className="flex items-center gap-2">
                        {!isDeletedView && (
                          <Button
                            variant="secondary"
                            className="h-7 px-2 text-xs"
                            onClick={() => (callbacks.isEditing(p.id) ? callbacks.cancelForm?.() : callbacks.onEdit(p.id))}
                          >
                            {callbacks.isEditing(p.id) ? "Done" : "Edit"}
                          </Button>
                        )}
                        {isDeletedView ? (
                          <Button
                            variant="secondary"
                            className="h-7 px-2 text-xs"
                            onClick={() => callbacks.onRestore(p.id)}
                            disabled={callbacks.isRestoring}
                          >
                            Restore
                          </Button>
                        ) : (
                          <ActionsDropdown
                            items={[
                              {
                                label: "Delete",
                                variant: "danger" as const,
                                onClick: () => callbacks.onDelete(p.id),
                              },
                            ]}
                            disabled={callbacks.isDeleting}
                          />
                        )}
                      </div>
                    </Td>
                  </Tr>
                  {callbacks.editingId === p.id && (
                    <Tr key={`${p.id}-edit`}>
                      <Td colSpan={actionColSpan} className="!py-3">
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
              );
            })}
          </TableBody>
        </>
      )}
    </Table>
  );
}
