/**
 * Shared wrapper for parent-detail + child-CRUD pages: parent info card with
 * view/edit toggle, then a children section (optional tabs, forms, table,
 * pagination, confirm + error handling). The component owns all mutations;
 * the caller provides API functions, form components, and render callbacks.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useCrudManager } from "../hooks/useCrudManager";
import { useCrudTabs } from "../hooks/useCrudTabs";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey } from "../hooks/usePersistentState";
import { formatApiError, safeGetItem, safeSetItem } from "../lib/utils";
import type { AdminListParams } from "../types";
import type { ButtonVariant } from "./Button";
import { Button } from "./Button";
import { ClearViewButton } from "./ClearViewButton";
import { ConfirmDialog } from "./ConfirmDialog";
import { CrudTabs } from "./CrudTabs";
import { MutationErrors } from "./MutationErrors";
import { Pagination } from "./Pagination";
import { InlineSpinner } from "./Spinner";

// Types

/**
 * Callbacks passed to `child.render` for action buttons in table rows.
 */
export interface HierarchicalManageChildCallbacks {
  onEdit: (id: number) => void;
  onDelete: (id: number) => void;
  onRestore: (id: number) => void;
  isEditing: (id: number) => boolean;
  isDeleting: boolean;
  isRestoring: boolean;
  /** Id of the row being edited inline. */
  editingId?: number | null;
  detailLoading?: boolean;
  /** Edit detail data (unknown — cast in the render callback). */
  detail?: unknown;
  /** Form component to render inside the expanded row. */
  editFormComponent?: ComponentType<unknown>;
  editFormProps?: unknown;
  cancelForm?: () => void;
}

/**
 * Context passed to `child.render` so the caller can adapt row rendering.
 */
export interface HierarchicalManageRenderContext {
  isDeletedView: boolean;
  parentData?: unknown;
  /** Display-ID sort/filter for the child table's ID header; present only when
   *  `displayIdControl` is set and this is not the deleted tab. */
  displayId?: {
    sortField: string;
    filter: string;
    onSort: (field: string) => void;
    onFilterChange: (value: string) => void;
  };
}

export interface HierarchicalManageParentRenderProps<ParentDetail> {
  data: ParentDetail | null;
  isEditing: boolean;
  onToggleEdit: () => void;
  isSaving: boolean;
  onSave: (formData: unknown) => void;
}

/** Base props every child form component must accept. */
export interface HierarchicalManageBaseFormProps {
  title: string;
  initial?: Record<string, unknown>;
  isEdit?: boolean;
  onSubmit: (formData: unknown) => void;
  onCancel: () => void;
  loading?: boolean;
}

// Grouped prop interfaces

export interface HierarchicalManageParentConfig<ParentDetail, ParentPayload> {
  id: number;
  queryKey: readonly string[];
  fetchFn: (id: number) => Promise<ParentDetail>;
  updateApi: (id: number, data: ParentPayload) => Promise<ParentDetail>;
  /** Defaults to identity. */
  normaliseFn?: (formData: ParentPayload, original: ParentDetail) => ParentPayload;
  render: (props: HierarchicalManageParentRenderProps<ParentDetail>) => React.JSX.Element;
  invalidationKeys?: ReadonlyArray<string | readonly string[]>;
  /** Entity name for toasts (e.g. "Referrer"); omit to disable. */
  entityName?: string;
}

/** Children section configuration. */
export interface HierarchicalManageChildConfig<
  ListResponse,
  ChildSummary,
  ChildDetail,
  ChildPayload,
  ChildFormProps extends HierarchicalManageBaseFormProps,
> {
  queryKey: readonly string[];
  /** Pagination params plus the sort toggle's value; with pagination off only
   * `sort` is forwarded. */
  listFn: (params?: Partial<AdminListParams>) => Promise<ListResponse>;
  detailFn: (id: number) => Promise<ChildDetail>;
  createApi: (data: ChildPayload) => Promise<ChildDetail>;
  updateApi: (id: number, data: ChildPayload) => Promise<ChildDetail>;
  deleteApi: (id: number) => Promise<void>;
  restoreApi?: (id: number) => Promise<ChildDetail>;
  /** Both normalise fns default to identity. */
  createNormaliseFn?: (formData: ChildPayload) => ChildPayload;
  updateNormaliseFn?: (formData: ChildPayload, original: ChildDetail) => ChildPayload;
  formDefault: ChildPayload;
  formComponent: ComponentType<ChildFormProps>;
  formExtra?: Omit<ChildFormProps, keyof HierarchicalManageBaseFormProps>;
  render: (
    children: ChildSummary[],
    callbacks: HierarchicalManageChildCallbacks,
    context: HierarchicalManageRenderContext
  ) => React.JSX.Element;
  title: string;
  createButtonLabel: string;
  invalidationKeys: ReadonlyArray<string | readonly string[]>;
  /** Used in toasts and form titles; omit to disable toasts. */
  entityName?: string;
  /** Boolean, or a predicate on the fetched parent data (receives `undefined` until loaded). */
  isReadonly?: boolean | ((parentData: unknown) => boolean);
  /** Merged into the children list params (and thus the query key); hidden on the deleted tab. */
  sortToggle?: { label: string; value: string };
  /** Display-ID sort (asc → desc → clear) + segment-aware prefix filter on the
   *  child table's ID header; active tab only. The sort itself is mutually
   *  exclusive with sortToggle's (turning one on clears the other); the filter
   *  is independent. */
  displayIdControl?: boolean;
}

/** Optional deleted tab configuration. */
export interface HierarchicalManageTabsDeletedConfig<ListResponse> {
  queryKey: readonly string[];
  /** Same params as the child `listFn`. */
  listFn: (params?: Partial<AdminListParams>) => Promise<ListResponse>;
  /** Restore-only: disables create/edit/delete in the deleted view. */
  readonly?: boolean;
}

export interface HierarchicalManagePaginationConfig {
  enabled: boolean;
  defaultPageSize?: number;
}

export interface HierarchicalManageDialogsConfig {
  deleteDescription?: ReactNode;
  restoreDescription?: ReactNode;
  restoreConfirmLabel?: ReactNode;
  restoreLoadingLabel?: ReactNode;
  restoreVariant?: ButtonVariant;
}

// Main props interface

export interface HierarchicalManageProps<
  ParentDetail,
  ParentPayload,
  ListResponse,
  ChildSummary,
  ChildDetail,
  ChildPayload,
  ChildFormProps extends HierarchicalManageBaseFormProps,
> {
  parent: HierarchicalManageParentConfig<ParentDetail, ParentPayload>;
  child: HierarchicalManageChildConfig<ListResponse, ChildSummary, ChildDetail, ChildPayload, ChildFormProps>;
  tabs?: {
    deleted: HierarchicalManageTabsDeletedConfig<ListResponse>;
  };
  pagination?: HierarchicalManagePaginationConfig;
  dialogs?: HierarchicalManageDialogsConfig;
  /**
   * localStorage persistence for the children list view. Scope it per page
   * instance (e.g. `"<page>:<entityId>"`) so state never leaks across
   * entities. Omit to keep the view in-memory.
   */
  storageKey?: string;
}

// Component

export function HierarchicalManage<
  ParentDetail,
  ParentPayload,
  ListResponse,
  ChildSummary,
  ChildDetail,
  ChildPayload,
  ChildFormProps extends HierarchicalManageBaseFormProps,
>({
  parent,
  child: childConfig,
  tabs,
  pagination,
  dialogs,
  storageKey,
}: HierarchicalManageProps<ParentDetail, ParentPayload, ListResponse, ChildSummary, ChildDetail, ChildPayload, ChildFormProps>) {
  const queryClient = useQueryClient();
  const toast = useToast();

  /* ── Pagination ────────────────────────────────────────── */
  const usePaginationControls = pagination?.enabled ?? false;
  const paginationCtrl = usePagination({
    defaultPageSize: pagination?.defaultPageSize,
    storageKey: usePaginationControls ? storageKey : undefined,
  });

  /* ── Tab state ─────────────────────────────────────────── */
  const hasDeletedTab = !!tabs?.deleted;
  const { viewTab, isDeletedView, handleTabChange } = useCrudTabs(
    usePaginationControls || storageKey != null
      ? { pagination: usePaginationControls ? { goToPage: paginationCtrl.goToPage } : undefined, storageKey }
      : undefined
  );

  /* ── Sort toggle (optional, children header) ───────────── */
  const [sortOn, setSortOn] = useState(false);
  const sortValue = !isDeletedView && sortOn && childConfig.sortToggle ? childConfig.sortToggle.value : undefined;

  const handleSortToggle = useCallback(() => {
    setSortOn((v) => !v);
    setDisplayIdSort("");
    if (usePaginationControls) paginationCtrl.goToPage(1);
  }, [usePaginationControls, paginationCtrl.goToPage]);

  /* ── Display-ID sort/filter (optional, children ID header) ── */
  // Persisted with the children view when storageKey is set (same
  // `kim:listView:<storageKey>:filters` slot the flat pages use); in-memory otherwise.
  const displayIdKey = childConfig.displayIdControl && storageKey != null ? listViewKey(storageKey, "filters") : null;
  const [displayIdSort, setDisplayIdSort] = useState(() => readStoredDisplayIdView(displayIdKey).sort);
  const [displayIdFilter, setDisplayIdFilter] = useState(() => readStoredDisplayIdView(displayIdKey).filter);
  useEffect(() => {
    if (displayIdKey != null) safeSetItem(displayIdKey, JSON.stringify({ displayIdSort, displayIdFilter }));
  }, [displayIdKey, displayIdSort, displayIdFilter]);
  const debouncedDisplayIdFilter = useDebouncedState(displayIdFilter, 1000, () => {
    if (usePaginationControls) paginationCtrl.goToPage(1);
  });
  const handleDisplayIdSort = useCallback(
    (field: string) => {
      setDisplayIdSort((prev) => (prev === field ? `-${field}` : prev === `-${field}` ? "" : field));
      setSortOn(false);
      if (usePaginationControls) paginationCtrl.goToPage(1);
    },
    [usePaginationControls, paginationCtrl.goToPage]
  );

  /* ── Children view persistence (opt-in via storageKey) ──── */
  // The page size is a display preference, so it never counts as a non-default view.
  const childViewNonDefault =
    storageKey != null &&
    ((hasDeletedTab && isDeletedView) ||
      (usePaginationControls && paginationCtrl.page !== paginationCtrl.defaultPage) ||
      (Boolean(childConfig.displayIdControl) && (displayIdSort !== "" || displayIdFilter !== "")));

  function handleClearChildView() {
    if (hasDeletedTab) handleTabChange("active");
    if (usePaginationControls) paginationCtrl.resetPage();
    setSortOn(false);
    setDisplayIdSort("");
    setDisplayIdFilter("");
  }

  /* ── Derived CRUD config based on active tab ───────────── */
  const deletedTab = tabs?.deleted;
  const currentRootKey = isDeletedView && deletedTab ? deletedTab.queryKey : childConfig.queryKey;
  const currentListFn = isDeletedView && deletedTab ? deletedTab.listFn : childConfig.listFn;

  /* ── Parent query ──────────────────────────────────────── */
  const {
    data: parentData,
    isLoading: parentLoading,
    isError: parentIsError,
    error: parentError,
  } = useQuery({
    queryKey: parent.queryKey as string[],
    queryFn: () => parent.fetchFn(parent.id),
  });

  /* ── Derived readonly state (may depend on the parent data) ── */
  const childReadonly =
    typeof childConfig.isReadonly === "function" ? childConfig.isReadonly(parentData) : (childConfig.isReadonly ?? false);
  const isReadonly = (isDeletedView && deletedTab ? (deletedTab.readonly ?? false) : false) || childReadonly;

  /* ── Parent update mutation ────────────────────────────── */
  const parentUpdateMut = useMutation({
    mutationFn: (formData: ParentPayload) => {
      const payload = parentData ? (parent.normaliseFn ?? defaultNormalise)(formData, parentData as unknown as ParentDetail) : formData;
      return parent.updateApi(parent.id, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: parent.queryKey as string[] });
      (parent.invalidationKeys ?? []).forEach((k) => queryClient.invalidateQueries({ queryKey: Array.isArray(k) ? k : [k] }));
      setShowEditParent(false);
      if (parent.entityName) toast.success(`${parent.entityName} updated`);
    },
  });

  const [showEditParent, setShowEditParent] = useState(false);

  /* ── Children CRUD ─────────────────────────────────────── */
  const displayIdParams =
    childConfig.displayIdControl && !isDeletedView
      ? {
          ...(displayIdSort ? { sort: displayIdSort } : {}),
          ...(debouncedDisplayIdFilter ? { display_id: debouncedDisplayIdFilter } : {}),
        }
      : {};
  const childListParams = usePaginationControls
    ? { ...paginationCtrl.params, ...(sortValue ? { sort: sortValue } : {}), ...displayIdParams }
    : Object.keys(displayIdParams).length > 0 || sortValue
      ? { ...(sortValue ? { sort: sortValue } : {}), ...displayIdParams }
      : undefined;

  const crud = useCrudManager({
    rootKey: currentRootKey as string[],
    listParams: childListParams,
    listFn: currentListFn,
    detailFn: childConfig.detailFn,
    createFn: isReadonly ? undefined : childConfig.createApi,
    updateFn: isReadonly ? undefined : childConfig.updateApi,
    deleteFn: isReadonly ? undefined : childConfig.deleteApi,
    restoreFn: childConfig.restoreApi,
    invalidationKeys: childConfig.invalidationKeys as (string | string[])[],
    entityName: childConfig.entityName,
  });

  /* ── Restore confirmation state ────────────────────────── */
  const [restoreConfirm, setRestoreConfirm] = useState<number | null>(null);

  /* ── Derived state ─────────────────────────────────────── */
  const childrenList = extractChildrenArray(crud.listData) as ChildSummary[];

  /* ── Pagination info ───────────────────────────────────── */
  const listTotal = (crud.listData as { total?: number } | undefined)?.total ?? 0;
  const pageInfo = useMemo(
    () => getPaginationInfo(listTotal, paginationCtrl.page, paginationCtrl.pageSize),
    [listTotal, paginationCtrl.page, paginationCtrl.pageSize]
  );

  // A persisted page can be stale (the list shrank) — clamp once the total is known.
  // Skipped when pagination is disabled.
  usePageClamp(usePaginationControls ? pageInfo.totalPages : 0, paginationCtrl.page, paginationCtrl.goToPage);

  /* ── Child form handlers ───────────────────────────────── */
  function handleChildCreate(formData: ChildPayload) {
    const payload = (childConfig.createNormaliseFn ?? defaultNormalise)(formData) as ChildPayload;
    crud.createMut?.mutate(payload);
  }

  function handleChildUpdate(formData: ChildPayload) {
    if (crud.editingId == null || crud.detail == null) return;
    const detail = crud.detail as ChildDetail;
    const payload = (childConfig.updateNormaliseFn ?? defaultNormalise)(formData, detail);
    crud.updateMut?.mutate({ id: crud.editingId, data: payload as ChildPayload });
  }

  /* ── Child form props (built internally) ───────────────── */
  const childCreateFormProps: ChildFormProps = {
    title: childConfig.entityName ? `Add ${childConfig.entityName}` : childConfig.createButtonLabel.replace(/^\+ /, ""),
    initial: childConfig.formDefault as unknown as Record<string, unknown>,
    isEdit: false,
    onSubmit: (formData: unknown) => handleChildCreate(formData as ChildPayload),
    onCancel: crud.cancelForm,
    loading: crud.createMut?.isPending ?? false,
    ...(childConfig.formExtra ?? {}),
  } as ChildFormProps;

  const childEditFormProps: ChildFormProps =
    crud.detail != null
      ? ({
          title: childConfig.entityName ? `Edit ${childConfig.entityName}` : "Edit",
          initial: crud.detail as unknown as Record<string, unknown>,
          isEdit: true,
          onSubmit: (formData: unknown) => handleChildUpdate(formData as ChildPayload),
          onCancel: crud.cancelForm,
          loading: crud.updateMut?.isPending ?? false,
          ...(childConfig.formExtra ?? {}),
        } as ChildFormProps)
      : ({} as ChildFormProps);

  /* ── Child callbacks for child.render ──────────────────── */
  const childCallbacks: HierarchicalManageChildCallbacks = {
    onEdit: crud.openEdit,
    onDelete: crud.confirmDelete,
    onRestore: (id: number) => setRestoreConfirm(id),
    isEditing: (id: number) => crud.editingId === id,
    isDeleting: crud.deleteMut?.isPending ?? false,
    isRestoring: crud.restoreMut?.isPending ?? false,
    editingId: crud.editingId,
    detailLoading: crud.detailLoading,
    detail: crud.detail,
    editFormComponent: childConfig.formComponent as ComponentType<unknown>,
    editFormProps: childEditFormProps,
    cancelForm: crud.cancelForm,
  };

  /* ── Render context ────────────────────────────────────── */
  const renderContext: HierarchicalManageRenderContext = {
    isDeletedView,
    parentData: parentData,
    ...(childConfig.displayIdControl && !isDeletedView
      ? {
          displayId: {
            sortField: displayIdSort,
            filter: displayIdFilter,
            onSort: handleDisplayIdSort,
            onFilterChange: setDisplayIdFilter,
          },
        }
      : {}),
  };

  /* ── Parent render props ───────────────────────────────── */
  const parentRenderProps: HierarchicalManageParentRenderProps<ParentDetail> = {
    data: parentData ?? null,
    isEditing: showEditParent,
    onToggleEdit: () => setShowEditParent((v) => !v),
    isSaving: parentUpdateMut.isPending,
    onSave: (formData: unknown) => parentUpdateMut.mutate(formData as ParentPayload),
  };

  /* ── Loading gate ──────────────────────────────────────── */
  if (parentLoading || crud.listLoading) {
    return <InlineSpinner />;
  }

  // Otherwise a failed parent fetch would render a blank card with no explanation
  if (parentIsError || !parentData) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
        <p className="text-gray-500">{formatApiError(parentError, `Unable to load ${parent.entityName ?? "data"}. Please try again.`)}</p>
      </div>
    );
  }

  /* ── Render ────────────────────────────────────────────── */
  return (
    <div>
      {/* ── Parent section ────────────────────────────────── */}
      {parent.render(parentRenderProps)}

      {/* ── Children section header ───────────────────────── */}
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-gray-900">{childConfig.title}</h3>
        <div className="flex items-center gap-3">
          <ClearViewButton isNonDefault={childViewNonDefault} onClear={handleClearChildView} />
          {childConfig.sortToggle && !isDeletedView && (
            <Button type="button" variant={sortOn ? "primary" : "secondary"} aria-pressed={sortOn} onClick={handleSortToggle}>
              {childConfig.sortToggle.label}
            </Button>
          )}
          {!isReadonly && <Button onClick={crud.openCreate}>{childConfig.createButtonLabel}</Button>}
        </div>
      </div>

      {/* ── Tabs (optional) ───────────────────────────────── */}
      {hasDeletedTab && <CrudTabs viewTab={viewTab} onChange={handleTabChange} />}

      {/* ── Tab panel content ─────────────────────────────── */}
      <div role="tabpanel">
        {/* Create form */}
        {crud.showForm && <childConfig.formComponent {...childCreateFormProps} />}

        {/* Children table — edit form renders inline inside expanded rows */}
        {childConfig.render(childrenList, childCallbacks, renderContext)}

        {/* Pagination (optional) */}
        {usePaginationControls && (
          <Pagination
            page={paginationCtrl.page}
            totalPages={pageInfo.totalPages}
            total={listTotal}
            pageSize={paginationCtrl.pageSize}
            onPageChange={(page) => {
              paginationCtrl.goToPage(page);
            }}
            onPageSizeChange={paginationCtrl.setPageSize}
          />
        )}
      </div>

      {/* ── Delete confirmation ───────────────────────────── */}
      <ConfirmDialog
        open={crud.deleteConfirm !== null}
        title={
          <>
            Delete item <strong>#{crud.deleteConfirm}</strong>?
          </>
        }
        description={dialogs?.deleteDescription}
        onConfirm={() => {
          if (crud.deleteConfirm != null) {
            crud.deleteMut?.mutate(crud.deleteConfirm);
            crud.cancelDelete();
          }
        }}
        onCancel={crud.cancelDelete}
        loading={crud.deleteMut?.isPending ?? false}
      />

      {/* ── Restore confirmation ──────────────────────────── */}
      <ConfirmDialog
        open={restoreConfirm !== null}
        title={
          <>
            Restore item <strong>#{restoreConfirm}</strong>?
          </>
        }
        description={dialogs?.restoreDescription}
        onConfirm={() => {
          if (restoreConfirm != null) {
            crud.restoreMut?.mutate(restoreConfirm);
            setRestoreConfirm(null);
          }
        }}
        onCancel={() => setRestoreConfirm(null)}
        loading={crud.restoreMut?.isPending ?? false}
        confirmLabel={dialogs?.restoreConfirmLabel ?? "Yes, restore"}
        loadingLabel={dialogs?.restoreLoadingLabel ?? "Restoring…"}
        confirmVariant={dialogs?.restoreVariant ?? "secondary"}
      />

      {/* ── Errors ────────────────────────────────────────── */}
      <MutationErrors
        mutations={[parentUpdateMut, crud.createMut, crud.updateMut, crud.deleteMut, crud.restoreMut].filter(
          (m): m is NonNullable<typeof m> => m != null
        )}
      />
    </div>
  );
}

// Helpers

/** Sanitized display-ID view state from storage (defaults when absent or malformed). */
function readStoredDisplayIdView(key: string | null): { sort: string; filter: string } {
  if (key == null) return { sort: "", filter: "" };
  const raw = safeGetItem(key);
  if (!raw) return { sort: "", filter: "" };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { sort: "", filter: "" };
    const record = parsed as Record<string, unknown>;
    return {
      sort: record.displayIdSort === "display_id" || record.displayIdSort === "-display_id" ? record.displayIdSort : "",
      filter: typeof record.displayIdFilter === "string" ? record.displayIdFilter : "",
    };
  } catch {
    return { sort: "", filter: "" };
  }
}

function defaultNormalise<T, O = unknown>(data: T, _original?: O): T {
  return data;
}

/** Extract the children array from a list response: known child keys first, then any array field. */
function extractChildrenArray<ListResponse>(listData: ListResponse | undefined): unknown[] {
  if (!listData) return [];
  const data = listData as Record<string, unknown>;
  for (const key of ["people", "families", "referrers", "items", "children"]) {
    if (Array.isArray(data[key])) return data[key] as unknown[];
  }
  const firstArray = Object.values(data).find((v) => Array.isArray(v));
  return firstArray ?? [];
}
