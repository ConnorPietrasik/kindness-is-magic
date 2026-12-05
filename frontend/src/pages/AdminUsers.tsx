/**
 * Admin — Manage Users
 *
 * List, create, edit, delete users.
 * Uses useCrudManager for data fetching and mutations.
 * Separate "Deleted" tab calls the /deleted endpoint.
 * Supports role filter and text search on both tabs.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ActionsDropdown } from "../components/ActionsDropdown";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ClearViewButton } from "../components/ClearViewButton";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CrudTabs } from "../components/CrudTabs";
import { DraggableTh } from "../components/DraggableTh";
import { ErrorBox } from "../components/ErrorBox";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { FormField } from "../components/FormField";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner, Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "../components/Table";
import { FilterField, TableToolbar, ViewControls } from "../components/TableToolbar";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useCrudManager } from "../hooks/useCrudManager";
import { useCrudTabs } from "../hooks/useCrudTabs";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { useFamiliesDropdown, useReferrersDropdown } from "../hooks/useDropdowns";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  adminCreateUser,
  adminDeleteUser,
  adminGetUser,
  adminListDeletedUsers,
  adminListUsers,
  adminResetUserPassword,
  adminRestoreUser,
  adminUpdateUser,
} from "../lib/api";
import {
  adminDeletedUsers,
  adminDeliverySlips,
  adminFamilies,
  adminPackingSlips,
  adminUsers,
  adminUsersDropdown,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import { route } from "../lib/routes";
import { normalizeUpdatePayload } from "../lib/utils";
import type {
  AdminUserCreate,
  AdminUsersListParams,
  AdminUserUpdate,
  FamilyDropdownItem,
  FilterSelectOption,
  ReferrerDropdownItem,
  UserDetail,
  UserListResponse,
  UserPasswordReset,
  UserRole,
} from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 200 };

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

const ROLE_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All roles" },
  { value: "admin", label: "Admin" },
  { value: "referrer", label: "Referrer" },
  { value: "family", label: "Family" },
  { value: "purchaser", label: "Purchaser" },
  { value: "delivery", label: "Delivery" },
];
const SORT_FILTERS: FilterSelectOption[] = [
  { value: "", label: "Default sort" },
  { value: "id", label: "ID ↑" },
  { value: "-id", label: "ID ↓" },
  { value: "display_name", label: "Name ↑" },
  { value: "-display_name", label: "Name ↓" },
  { value: "email", label: "Email ↑" },
  { value: "-email", label: "Email ↓" },
  { value: "role", label: "Role ↑" },
  { value: "-role", label: "Role ↓" },
  { value: "created_at", label: "Created ↑" },
  { value: "-created_at", label: "Created ↓" },
];

interface AdminUsersView {
  role: string;
  search: string;
  sortField: string;
}

const DEFAULT_VIEW: AdminUsersView = { role: "", search: "", sortField: "" };

const ROLES = ["admin", "donor", "referrer", "family", "purchaser", "delivery"] as const;
const USER_SORT_FIELDS = [
  "id",
  "-id",
  "display_name",
  "-display_name",
  "email",
  "-email",
  "role",
  "-role",
  "created_at",
  "-created_at",
] as const;

function sanitizeView(raw: unknown): Partial<AdminUsersView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    role: (ROLES as readonly string[]).includes(r.role as string) ? (r.role as string) : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
    sortField: (USER_SORT_FIELDS as readonly string[]).includes(r.sortField as string) ? (r.sortField as string) : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminUsers() {
  const [view, setView] = usePersistentState(listViewKey("adminUsers", "filters"), DEFAULT_VIEW, sanitizeView);
  const [restoreConfirm, setRestoreConfirm] = useState<number | null>(null);
  const [resetPasswordId, setResetPasswordId] = useState<number | null>(null);

  const pagination = usePagination({ storageKey: "adminUsers" });
  const { viewTab, isDeletedView, handleTabChange } = useCrudTabs({ pagination, storageKey: "adminUsers" });
  const queryClient = useQueryClient();
  const toast = useToast();

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminUsers");
  const { orderedKeys, reorder, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminUsers", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminUsers", STATIC_COLUMN_WIDTHS);
  const { widthClass, fitColumns } = useTableWidth("adminUsers");

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));

  function handleClearView() {
    setView(DEFAULT_VIEW);
    handleTabChange("active"); // also resets pagination to page 1
    pagination.reset(); // also resets the page size
  }

  const isViewNonDefault =
    view.role !== "" ||
    view.search !== "" ||
    view.sortField !== "" ||
    isDeletedView ||
    pagination.page !== pagination.defaultPage ||
    pagination.pageSize !== pagination.defaultPageSize;

  // Build list params from filters (no include_deleted — deleted uses separate endpoint)
  const listParams = useMemo<AdminUsersListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      roles: view.role || undefined,
      search: debouncedSearch || undefined,
      sort: view.sortField || undefined,
    }),
    [pagination.params, apiColumns, view.role, debouncedSearch, view.sortField]
  );

  // CRUD manager for users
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
  } = useCrudManager<UserListResponse, UserDetail, AdminUserCreate, AdminUsersListParams>({
    rootKey: isDeletedView ? adminDeletedUsers : adminUsers,
    listFn: isDeletedView ? adminListDeletedUsers : adminListUsers,
    listParams,
    detailFn: adminGetUser,
    createFn: isDeletedView ? undefined : adminCreateUser,
    updateFn: isDeletedView ? undefined : adminUpdateUser,
    deleteFn: isDeletedView ? undefined : adminDeleteUser,
    restoreFn: adminRestoreUser,
    invalidationKeys: [
      adminUsers,
      adminDeletedUsers,
      // Create/delete changes the role-filtered user dropdowns on the
      // family and wish pages (delivery, admin+purchaser).
      adminUsersDropdown,
      // Delete unassigns the user's wishes and delivery families (wish
      // lists, packing slips, delivery slips) and clears the families'
      // delivery columns; the user's display name also shows in the wish
      // list's Assigned-to and the families' delivery-name columns.
      adminWishes,
      adminPackingSlips,
      adminDeliverySlips,
      adminFamilies,
      adminWishCards,
    ],
    entityName: "User",
  });

  // Dropdown lookups (only active)
  const { referrers } = useReferrersDropdown();
  const { families } = useFamiliesDropdown();

  // Reset password mutation (special — not standard CRUD)
  const resetPasswordMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: UserPasswordReset }) => adminResetUserPassword(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminUsers });
      queryClient.invalidateQueries({ queryKey: adminDeletedUsers });
      setResetPasswordId(null);
      toast.success("Password reset");
    },
  });

  // Handlers — construct typed payloads from form state
  function handleCreateUser(formData: UserFormState) {
    createMut.mutate({
      email: formData.email,
      password: formData.password,
      role: formData.role,
      display_name: formData.display_name || null,
      referrer_id: formData.role === "referrer" ? formData.referrer_id : null,
      family_id: formData.role === "family" ? formData.family_id : null,
    });
  }

  function handleUpdateUser(formData: UserFormState) {
    if (editingId == null || detail == null) return;
    const payload: AdminUserUpdate = {
      display_name: formData.display_name,
      role: formData.role,
      // 0 is the backend sentinel for "set FK to NULL".
      // AdminUserUpdate types this as number | null, so 0 is a valid number.
      referrer_id: formData.role === "referrer" ? formData.referrer_id : 0,
      family_id: formData.role === "family" ? formData.family_id : 0,
    };
    // Call adminUpdateUser directly — useCrudManager's Payload is AdminUserCreate
    // which doesn't match AdminUserUpdate (missing email/password). The hook
    // still handles list invalidation and toasts via its onSuccess callback.
    updateMut.mutate({ id: editingId, data: normalizeUpdatePayload(payload, detail) as AdminUserCreate });
  }

  // Reset password form state
  const [resetForm, setResetForm] = useState({ password: "", confirmPassword: "" });
  const [resetPasswordError, setResetPasswordError] = useState("");

  function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (resetForm.password !== resetForm.confirmPassword) {
      setResetPasswordError("Passwords do not match");
      return;
    }
    if (resetPasswordId == null) return;
    setResetPasswordError("");
    resetPasswordMut.mutate({ id: resetPasswordId, data: { password: resetForm.password } });
  }

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const users = listData?.users ?? [];

  if (listLoading) return <PageSpinner />;

  // Header cells per column key.
  const userHeaders: Record<string, React.ReactNode> = {
    email: "Email",
    display_name: "Display Name",
    role: "Role",
    linked_to: "Linked To",
    created_at: "Created",
    referrer_id: "Referrer ID",
    family_id: "Family ID",
  };
  const userLabels: Record<string, string> = columnLabels(defs);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-violet-950">Manage Users</h2>
            {!isDeletedView && <Button onClick={openCreate}>+ Add user</Button>}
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
                  resourceKey="adminUsers"
                />
              )
            }
          >
            <FilterField label="Search email or name" className="min-w-56 flex-1">
              <FilterInput
                className="w-full"
                placeholder="Search email or name…"
                ariaLabel="Search email or name"
                value={view.search}
                onChange={(search) => setView((v) => ({ ...v, search }))}
              />
            </FilterField>

            <FilterField label="Role">
              <FilterSelect
                ariaLabel="Role filter"
                value={view.role}
                onChange={(role) => {
                  setView((v) => ({ ...v, role }));
                  pagination.goToPage(1);
                }}
                options={ROLE_FILTERS}
              />
            </FilterField>

            {/* Sort is a select here, so it reads as a filter */}
            <FilterField label="Sort by">
              <FilterSelect
                ariaLabel="Sort"
                value={view.sortField}
                tint={false}
                onChange={(sortField) => {
                  setView((v) => ({ ...v, sortField }));
                  pagination.goToPage(1);
                }}
                options={SORT_FILTERS}
              />
            </FilterField>
          </TableToolbar>

          {/* Tab panel content */}
          <div role="tabpanel">
            {/* Create form (active tab only) */}
            {showForm && (
              <UserForm
                title="Add User"
                initial={defaultUserForm}
                isEdit={false}
                referrers={referrers}
                families={families}
                onCreate={handleCreateUser}
                onUpdate={handleUpdateUser}
                onCancel={cancelForm}
                loading={!!createMut.isPending}
              />
            )}

            {/* Table */}
            {users.length === 0 ? (
              <Card>
                <p className="py-8 text-center text-gray-400">{isDeletedView ? "No deleted users." : "No users found."}</p>
              </Card>
            ) : (
              <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
                <TableHead>
                  {displayColumns.map((key) => (
                    <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, userLabels[key])}>
                      {userHeaders[key]}
                    </DraggableTh>
                  ))}
                  <ResizeTh {...resizeProps("actions", "Actions")}>Actions</ResizeTh>
                </TableHead>
                <TableBody>
                  {users.map((u) => {
                    const userCells: Record<string, React.ReactNode> = {
                      email: <Td className={u.deleted_at != null ? "text-gray-400" : ""}>{u.email}</Td>,
                      display_name: <Td className={u.deleted_at != null ? "text-gray-400" : ""}>{u.display_name}</Td>,
                      role: (
                        <Td>
                          <RoleBadge role={u.role} />
                        </Td>
                      ),
                      linked_to: (
                        <Td>
                          {u.referrer_id ? (
                            <Link to={route.adminReferrerFamilies(u.referrer_id)} className="text-btn-start hover:underline">
                              {u.referrer_name}
                            </Link>
                          ) : u.family_id ? (
                            <Link to={route.adminFamilyPeople(u.family_id)} className="text-btn-start hover:underline">
                              {u.family_name}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </Td>
                      ),
                      created_at: <Td className="text-xs text-gray-500">{new Date(u.created_at).toLocaleDateString()}</Td>,
                      referrer_id: <Td className="text-xs text-gray-500">{u.referrer_id ?? "—"}</Td>,
                      family_id: <Td className="text-xs text-gray-500">{u.family_id ?? "—"}</Td>,
                    };
                    return (
                      <React.Fragment key={u.id}>
                        <Tr>
                          {displayColumns.map((key) => (
                            <Fragment key={key}>{userCells[key]}</Fragment>
                          ))}
                          <Td>
                            <div className="flex flex-wrap gap-2">
                              {!isDeletedView && u.deleted_at == null && (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    className="px-3 py-1.5 text-xs"
                                    onClick={() => (editingId === u.id ? cancelForm() : openEdit(u.id))}
                                  >
                                    {editingId === u.id ? "Done" : "Edit"}
                                  </Button>
                                  <ActionsDropdown
                                    items={[
                                      {
                                        label: "Reset password",
                                        variant: "secondary" as const,
                                        onClick: () => {
                                          setResetPasswordId(u.id);
                                          setResetForm({ password: "", confirmPassword: "" });
                                        },
                                        disabled: !!editingId,
                                      },
                                      {
                                        label: "Delete",
                                        variant: "danger" as const,
                                        onClick: () => confirmDelete(u.id),
                                      },
                                    ]}
                                    disabled={deleteMut.isPending}
                                  />
                                </>
                              )}
                              {isDeletedView && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  className="px-3 py-1.5 text-xs"
                                  onClick={() => setRestoreConfirm(u.id)}
                                  disabled={restoreMut.isPending}
                                >
                                  Restore
                                </Button>
                              )}
                            </div>
                          </Td>
                        </Tr>
                        {editingId === u.id && (
                          <Tr key={`${u.id}-edit`}>
                            <Td colSpan={displayColumns.length + 1} className="!py-3">
                              <div className="rounded-xl bg-gray-50 p-4">
                                {detailLoading ? (
                                  <div className="flex items-center justify-center gap-3 py-6 text-btn-start">
                                    <Spinner size="sm" />
                                    <span className="text-sm font-medium">Loading…</span>
                                  </div>
                                ) : detail ? (
                                  <UserForm
                                    title="Edit User"
                                    initial={detail}
                                    isEdit={true}
                                    referrers={referrers}
                                    families={families}
                                    onCreate={handleCreateUser}
                                    onUpdate={handleUpdateUser}
                                    onCancel={cancelForm}
                                    loading={!!updateMut.isPending}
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

            {/* Pagination */}
            <Pagination
              page={pagination.page}
              totalPages={pageInfo.totalPages}
              total={listData?.total ?? 0}
              pageSize={pagination.pageSize}
              onPageChange={pagination.goToPage}
              onPageSizeChange={pagination.setPageSize}
            />

            {/* Delete confirmation */}
            <ConfirmDialog
              open={deleteConfirm !== null}
              title={
                <>
                  Delete user <strong>#{deleteConfirm}</strong>?
                </>
              }
              description="This will soft-delete the user. They will no longer be able to log in."
              onConfirm={() => {
                if (deleteConfirm != null) {
                  deleteMut.mutate(deleteConfirm);
                  cancelDelete();
                }
              }}
              onCancel={cancelDelete}
              loading={deleteMut.isPending}
            />

            {/* Restore confirmation */}
            <ConfirmDialog
              open={restoreConfirm !== null}
              title={
                <>
                  Restore user <strong>#{restoreConfirm}</strong>?
                </>
              }
              onConfirm={() => {
                if (restoreConfirm != null) {
                  restoreMut.mutate(restoreConfirm);
                  setRestoreConfirm(null);
                }
              }}
              onCancel={() => setRestoreConfirm(null)}
              loading={restoreMut.isPending}
              confirmLabel="Yes, restore"
              loadingLabel="Restoring…"
              confirmVariant="secondary"
            />

            {/* Reset password dialog */}
            <ResetPasswordDialog
              open={resetPasswordId !== null}
              userId={resetPasswordId}
              form={resetForm}
              setForm={setResetForm}
              onSubmit={handleResetPassword}
              onCancel={() => {
                setResetPasswordId(null);
                setResetPasswordError("");
              }}
              loading={resetPasswordMut.isPending}
              passwordError={resetPasswordError}
            />
          </div>

          {/* Errors */}
          <MutationErrors mutations={[createMut, updateMut, deleteMut, restoreMut, resetPasswordMut]} />
        </FitWidthProvider>
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* UserForm sub-component                                              */
/* ------------------------------------------------------------------ */

const defaultUserForm: UserFormState = {
  email: "",
  display_name: "",
  role: "referrer",
  password: "",
  confirmPassword: "",
  referrer_id: null,
  family_id: null,
};

/** Internal form state — mirrors the inputs the user fills in. */
interface UserFormState {
  email: string;
  display_name: string;
  role: UserRole;
  password: string;
  confirmPassword: string;
  referrer_id: number | null;
  family_id: number | null;
}

interface UserFormProps {
  title: string;
  initial: Partial<UserDetail>;
  isEdit: boolean;
  referrers: ReferrerDropdownItem[];
  families: FamilyDropdownItem[];
  onCreate: (data: UserFormState) => void;
  onUpdate: (data: UserFormState) => void;
  onCancel: () => void;
  loading: boolean;
}

function UserForm({ title, initial, isEdit, referrers, families, onCreate, onUpdate, onCancel, loading }: UserFormProps) {
  const [form, setForm] = useState<UserFormState>(() => ({
    email: initial.email ?? "",
    display_name: initial.display_name ?? "",
    role: initial.role ?? "referrer",
    password: "",
    confirmPassword: "",
    referrer_id: initial.referrer_id ?? null,
    family_id: initial.family_id ?? null,
  }));

  // Re-populate only when the *user* being edited changes, not on every new
  // `initial` object identity (background refetches of the same detail).
  const userId = initial?.id;
  const [loadedId, setLoadedId] = useState<number | undefined>(userId);
  useEffect(() => {
    if (userId === loadedId) return;
    setLoadedId(userId);
    setForm({
      email: initial.email ?? "",
      display_name: initial.display_name ?? "",
      role: initial.role ?? "referrer",
      password: "",
      confirmPassword: "",
      referrer_id: initial.referrer_id ?? null,
      family_id: initial.family_id ?? null,
    });
  }, [initial, userId, loadedId]);

  const update = (key: string, val: unknown) => setForm((p) => ({ ...p, [key]: val }));

  const [passwordError, setPasswordError] = useState("");

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setPasswordError("");

      if (!isEdit && form.password !== form.confirmPassword) {
        setPasswordError("Passwords do not match");
        return;
      }

      if (isEdit) {
        onUpdate(form);
      } else {
        onCreate(form);
      }
    },
    [form, isEdit, onCreate, onUpdate]
  );

  const isReferrer = form.role === "referrer";
  const isFamily = form.role === "family";

  return (
    <Card className="mb-6 border border-gray-200">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">{title}</h3>
      <form onSubmit={handleSubmit}>
        <div className="flex flex-col gap-4 sm:flex-row">
          <FormField
            label="Email"
            type="email"
            fieldProps={{
              value: form.email,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("email", e.target.value),
              required: true,
              disabled: isEdit,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Display Name"
            fieldProps={{
              value: form.display_name,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("display_name", e.target.value),
              maxLength: 40,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Role"
            as="select"
            fieldProps={{
              value: form.role,
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("role", e.target.value as UserRole),
            }}
          >
            <option value="admin">Admin</option>
            <option value="referrer">Referrer</option>
            <option value="family">Family</option>
            <option value="purchaser">Purchaser</option>
            <option value="delivery">Delivery</option>
          </FormField>
        </div>

        {/* Conditional FK dropdowns */}
        {isReferrer && (
          <div className="mt-4">
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Referrer</label>
            <select
              value={form.referrer_id ?? ""}
              onChange={(e) => update("referrer_id", e.target.value ? parseInt(e.target.value, 10) : null)}
              required
              className="w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20"
            >
              <option value="">Select a referrer…</option>
              {referrers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {isFamily && (
          <div className="mt-4">
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Family</label>
            <select
              value={form.family_id ?? ""}
              onChange={(e) => update("family_id", e.target.value ? parseInt(e.target.value, 10) : null)}
              required
              className="w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20"
            >
              <option value="">Select a family…</option>
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.family_name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Password fields — create only */}
        {!isEdit && (
          <div className="mt-4 flex flex-col gap-4 sm:flex-row">
            <FormField
              label="Password"
              type="password"
              reveal
              fieldProps={{
                value: form.password,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  update("password", e.target.value);
                  if (passwordError) setPasswordError("");
                },
                required: true,
                minLength: 8,
                maxLength: 72,
                placeholder: "Min 8 characters",
                autoComplete: "off",
              }}
            />
            <FormField
              label="Confirm Password"
              type="password"
              reveal
              fieldProps={{
                value: form.confirmPassword,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  update("confirmPassword", e.target.value);
                  if (passwordError) setPasswordError("");
                },
                required: true,
                minLength: 8,
                maxLength: 72,
                autoComplete: "off",
              }}
            />
          </div>
        )}

        {passwordError && <ErrorBox message={passwordError} className="mt-4" />}

        <div className="mt-4 flex gap-2">
          <Button type="submit" loading={loading}>
            {loading ? "Saving\u2026" : isEdit ? "Update" : "Create"}
          </Button>
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* ResetPasswordDialog                                                 */
/* ------------------------------------------------------------------ */

interface ResetPasswordDialogProps {
  open: boolean;
  userId: number | null;
  form: { password: string; confirmPassword: string };
  setForm: (form: { password: string; confirmPassword: string }) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
  loading: boolean;
  passwordError: string;
}

function ResetPasswordDialog({ open, userId, form, setForm, onSubmit, onCancel, loading, passwordError }: ResetPasswordDialogProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Reset password for user <strong>#{userId}</strong>
        </p>
        <form onSubmit={onSubmit} className="space-y-3">
          <FormField
            label="New password"
            type="password"
            reveal
            fieldProps={{
              value: form.password,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, password: e.target.value }),
              required: true,
              minLength: 8,
              maxLength: 72,
              placeholder: "Min 8 characters",
              autoComplete: "off",
            }}
          />
          <FormField
            label="Confirm password"
            type="password"
            reveal
            fieldProps={{
              value: form.confirmPassword,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, confirmPassword: e.target.value }),
              required: true,
              minLength: 8,
              maxLength: 72,
              autoComplete: "off",
            }}
          />
          {passwordError && <ErrorBox message={passwordError} />}
          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading}>
              {loading ? "Resetting\u2026" : "Set password"}
            </Button>
            <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* RoleBadge                                                           */
/* ------------------------------------------------------------------ */

const roleColors: Record<UserRole, string> = {
  admin: "bg-red-100 text-red-700",
  referrer: "bg-blue-100 text-blue-700",
  family: "bg-green-100 text-green-700",
  purchaser: "bg-orange-100 text-orange-700",
  delivery: "bg-teal-100 text-teal-700",
  donor: "bg-purple-100 text-purple-700",
};

function RoleBadge({ role }: { role: UserRole }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${roleColors[role] ?? "bg-gray-100 text-gray-700"}`}>{role}</span>;
}
