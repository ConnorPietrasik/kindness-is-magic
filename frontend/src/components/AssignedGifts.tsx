/**
 * AssignedGiftsView — shared "assigned gifts" wish list.
 *
 * Used by AdminAssignedGifts (scoped to the current admin via the admin
 * endpoint's `assigned_to_id` filter) and PurchaserAssignedGifts (scoped to
 * the current purchaser by the purchaser endpoint itself). Owns the list
 * query (via useCrudManager, update-only), checkbox selection, the
 * mark-purchased, mark-received and mark-printed mutations (single + batch,
 * mark-received batch-only) and dialogs, and the inline edit form for the
 * purchase-tracking fields (purchaser note, received at). The page supplies
 * the chrome (HeaderBar, <main> — including the useTableWidth width class,
 * which syncs with the view's ColumnToggle via window events), config (API
 * functions, query keys, heading/copy, the column resource key, the family
 * column), and the family cell renderer.
 *
 * Spreadsheet columns mirror the admin Manage Wishes pattern: per-column
 * filter inputs in the headers, click-to-sort (asc → desc → clear),
 * drag/arrow-key column rearranging with per-user persistence, and the
 * column-visibility menu in Table settings. Each page persists under its own resource key.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { useColumnWidths } from "../hooks/useColumnWidths";
import { useContentColumnWidth } from "../hooks/useContentColumnWidth";
import { useCrudManager } from "../hooks/useCrudManager";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import { formatDateTime, formatDay, normalizeUpdatePayload } from "../lib/utils";
import {
  type PersonRole,
  PRINTED_FILTERS,
  PURCHASED_FILTERS,
  personRoleLabel,
  WISH_TYPE_FILTERS,
  type WishApprovalStatus,
  type WishBatchMarkPurchased,
  type WishBatchPrintMark,
  type WishBatchReceivedMark,
  type WishDetail,
  type WishPurchaseMark,
  type WishType,
} from "../types";
import type { ColumnDef } from "../types/columns";
import { ActionsDropdown } from "./ActionsDropdown";
import { BatchMarkPurchasedDialog } from "./BatchMarkPurchasedDialog";
import { BatchMarkReceivedDialog } from "./BatchMarkReceivedDialog";
import { BulkActionsBar } from "./BulkActionsBar";
import { Button } from "./Button";
import { Card } from "./Card";
import { Checkbox } from "./Checkbox";
import { ColumnHeader } from "./ColumnHeader";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateField } from "./DateField";
import { DisplayId } from "./DisplayId";
import { DraggableTh } from "./DraggableTh";
import { FilterInput } from "./FilterInput";
import { FilterSelect } from "./FilterSelect";
import { MarkPurchasedDialog, type MarkPurchasedDialogWish } from "./MarkPurchasedDialog";
import { MutationErrors } from "./MutationErrors";
import { OptionalLabel } from "./OptionalLabel";
import { Pagination } from "./Pagination";
import { ResizeTh } from "./ResizeTh";
import { InlineSpinner, Spinner } from "./Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "./Table";
import { FilterField, TableToolbar, ViewControls } from "./TableToolbar";
import { WishApprovalBadge } from "./WishApprovalBadge";
import { WishTypeBadge } from "./WishTypeBadge";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/**
 * Minimal wish shape required by the assigned-gifts table and dialogs
 * (satisfied by both WishListSummary and PurchaserWishSummary). Context
 * fields are optional: each response only carries its own (the purchaser
 * response has no family PII or assignee name; the admin response has no
 * family_display_id / wish_approval_status).
 */
export interface AssignedGiftRow extends MarkPurchasedDialogWish {
  id: number;
  display_id: string | null;
  /**
   * Family DB id — both variants carry it (the purchaser response uses it for
   * the public wishlist link). Drives the DisplayId family link in the admin
   * variant; the purchaser variant renders the cell as plain text.
   */
  family_id?: number;
  type: WishType;
  description: string;
  size: string | null;
  color: string | null;
  // Person context (null for family wishes)
  person_role?: PersonRole | null;
  person_age?: number | null;
  person_note?: string | null;
  // Family context — admin rows carry the PII fields, purchaser rows don't
  family_name?: string | null;
  family_contact_name?: string | null;
  family_phone_number?: string | null;
  family_address?: string | null;
  family_bio?: string | null;
  family_referrer_notes?: string | null;
  family_cash_only?: boolean | null;
  family_wish_approval_status?: WishApprovalStatus | null;
  // Purchaser-only: family identified by display ID, approval status gates
  // the public wishlist link
  family_display_id?: string;
  wish_approval_status?: WishApprovalStatus | null;
  // Referrer context (purchaser rows carry the pickup window only)
  referrer_name?: string | null;
  referrer_phone_number?: string | null;
  referrer_pickup_window?: string | null;
  // Assignee (admin rows only — purchaser responses carry no name)
  assigned_to_name?: string | null;
  created_at?: string | null;
  /** When the wish card was last marked printed (row Mark/Unmark printed actions). */
  printed_at: string | null;
}

/** List params built by this component (filters only — scoping is up to the page's listFn). */
export interface AssignedGiftsListParams {
  page: number;
  page_size: number;
  purchased?: string;
  /** "true" = printed, "false" = not printed; omitted/"all" = no filter. */
  printed?: string;
  search?: string;
  wish_type?: string;
  sort?: string;
  // Per-column text search
  description?: string;
  size?: string;
  color?: string;
  person_given_name?: string;
  person_role?: string;
  person_age?: string;
  person_note?: string;
  family_name?: string;
  family_contact_name?: string;
  family_phone_number?: string;
  family_address?: string;
  family_bio?: string;
  family_referrer_notes?: string;
  referrer_name?: string;
  referrer_phone_number?: string;
  assigned_to_name?: string;
  purchased_where?: string;
  purchaser_note?: string;
  // Per-column date ranges (YYYY-MM-DD). purchased_at / received_at are
  // pure dates — inclusive calendar-day comparison; the datetime columns use
  // inclusive Pacific-day boundaries (fixed UTC-8).
  purchased_at_from?: string;
  purchased_at_to?: string;
  received_at_from?: string;
  received_at_to?: string;
  printed_at_from?: string;
  printed_at_to?: string;
  created_at_from?: string;
  created_at_to?: string;
  referrer_pickup_window_from?: string;
  referrer_pickup_window_to?: string;
  // Column selection (admin instance only — the self-service endpoint has
  // no `columns` param)
  columns?: string[];
}

/** Internal form state — only the purchase-tracking fields this view edits. */
export interface AssignedGiftsEditFormState {
  purchaser_note: string;
  received_at: string;
}

export interface AssignedGiftsViewProps<
  ListResponse extends { wishes: AssignedGiftRow[]; total: number } = { wishes: AssignedGiftRow[]; total: number },
> {
  /** Page heading. */
  title: string;
  /** Empty-state text. */
  emptyMessage: string;
  /** Query key for the list (from `queryKeys.ts`). */
  rootKey: readonly string[];
  /** Query keys to invalidate after mutations. */
  invalidationKeys: (string | readonly string[])[];
  /**
   * Fetch the list. The page wraps its API function to add scoping
   * (e.g. admin: `{ ...params, assigned_to_id: user.id }`).
   */
  listFn: (params: AssignedGiftsListParams) => Promise<ListResponse>;
  /**
   * Column registry key for visibility/order/width persistence —
   * "adminAssignedGifts" or "purchaserAssignedGifts" (separate entries: the
   * family column key differs per page).
   */
  columnResourceKey: "adminAssignedGifts" | "purchaserAssignedGifts";
  /**
   * Per-column search map for this instance (column key → input kind) —
   * mirrors the backend search params the instance's list endpoint
   * supports. Pass ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH or
   * PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH.
   */
  columnSearch: Record<string, "text" | "date">;
  /**
   * Backend sort whitelist for this instance's list endpoint — persisted
   * sort values outside it are dropped on rehydration (they'd be sent and
   * silently ignored). Pass ADMIN_ASSIGNED_GIFT_SORT_FIELDS or
   * PURCHASER_ASSIGNED_GIFT_SORT_FIELDS.
   */
  sortFields: readonly string[];
  /**
   * Family column config. Admin: key "family_name", text filter + sort.
   * Purchaser: key "family_display_id", no filter, no sort (presentational
   * only — purchaser responses carry no family PII).
   */
  familyColumn: { key: string; sortable: boolean };
  /**
   * Admin: display IDs are flat hierarchical IDs and the admin can open the
   * linked pages, so the cell renders them with clickable referrer/family
   * parts. Purchaser: plain text (the links point at admin pages the
   * purchaser can't open).
   */
  linkDisplayIds: boolean;
  /** Fetch a single wish by id (for the inline edit form). */
  detailFn: (id: number) => Promise<WishDetail>;
  /** Update the purchase-tracking fields on a wish. */
  updateFn: (id: number, data: Partial<AssignedGiftsEditFormState>) => Promise<WishDetail>;
  /** Mark a single wish as purchased. */
  markPurchasedFn: (id: number, data: WishPurchaseMark) => Promise<WishDetail>;
  /** Undo mark-purchased on a single wish (confirmation-gated in the view). */
  unmarkPurchasedFn: (id: number) => Promise<WishDetail>;
  /** Batch-mark selected wishes as purchased. */
  batchMarkPurchasedFn: (payload: WishBatchMarkPurchased) => Promise<{ marked_count: number }>;
  /** Batch-mark selected wishes as received (received_at only — purchase fields untouched). */
  batchMarkReceivedFn: (payload: WishBatchReceivedMark) => Promise<{ received_count: number }>;
  /** Mark a single wish as printed (printed_at defaults to now). */
  markPrintedFn: (id: number) => Promise<WishDetail>;
  /** Undo mark-printed on a single wish (clears printed_at). */
  unmarkPrintedFn: (id: number) => Promise<WishDetail>;
  /** Batch-mark selected wishes as printed. */
  batchMarkPrintedFn: (payload: WishBatchPrintMark) => Promise<{ printed_count: number }>;
  /** Batch-clear the printed mark on selected wishes (count = wishes actually cleared). */
  batchUnmarkPrintedFn: (payload: WishBatchPrintMark) => Promise<{ unprinted_count: number }>;
  /**
   * Print wish cards for the given wishes (row kebab + batch button) —
   * navigates to this page's wish-card sheet with `?wish_ids=`.
   */
  onPrintWishCards: (wishIds: number[]) => void;
  /**
   * Print the whole-assignment sheet (no `wish_ids`) — the header action
   * that replaces the old header-bar "Wish Cards" link.
   */
  onPrintAllWishCards: () => void;
  /**
   * Family cell (admin: link to the admin family people page;
   * purchaser: link to the public wishlist when admin-locked).
   */
  renderFamilyCell: (wish: ListResponse["wishes"][number]) => React.ReactNode;
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

const DEFAULT_PAGE_SIZE = 50;

/**
 * Per-column search for the assigned-gifts table, per instance: column key
 * → input kind. The two instances differ — the purchaser endpoint supports
 * only its non-PII fields, and family_cash_only / family_wish_approval_status
 * get no per-column search on either (parity with Manage Wishes, where those
 * are filter dropdowns). Keys absent from the map get no search input ("type"
 * is sortable only, the purchaser family column is presentational only);
 * "display_id" is neither searchable nor sortable. Text inputs filter via the
 * list-param field of the same name; date columns send `<field>_from` /
 * `<field>_to`.
 */
// Mirrors the admin Manage Wishes column search, minus family_verification_status
// (the page has no such column).
export const ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH: Record<string, "text" | "date"> = {
  person_given_name: "text",
  person_role: "text",
  person_age: "text",
  person_note: "text",
  family_name: "text",
  family_contact_name: "text",
  family_phone_number: "text",
  family_address: "text",
  family_bio: "text",
  family_referrer_notes: "text",
  referrer_name: "text",
  referrer_phone_number: "text",
  referrer_pickup_window: "date",
  description: "text",
  size: "text",
  color: "text",
  assigned_to: "text",
  purchased_at: "date",
  created_at: "date",
  purchased_where: "text",
  received_at: "date",
  purchaser_note: "text",
  printed_at: "date",
};
// Only the fields the purchaser endpoint supports — no family PII, no
// referrer identity.
export const PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH: Record<string, "text" | "date"> = {
  person_given_name: "text",
  person_role: "text",
  person_age: "text",
  person_note: "text",
  family_bio: "text",
  description: "text",
  size: "text",
  color: "text",
  referrer_pickup_window: "date",
  purchased_at: "date",
  created_at: "date",
  purchased_where: "text",
  received_at: "date",
  purchaser_note: "text",
  printed_at: "date",
};

/** List-param field for a column key (assigned_to → assigned_to_name — the
 * backend has no `assigned_to` field or param). */
function fieldFor(key: string): string {
  return key === "assigned_to" ? "assigned_to_name" : key;
}

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

/** Actions-column fallback width until the first content measurement lands. */
const ACTIONS_FALLBACK_WIDTH = 300;

interface AssignedGiftsView {
  purchased: string;
  printed: string;
  wishType: string;
  search: string;
  sortField: string;
  columnSearch: Record<string, string>;
}

const DEFAULT_VIEW: AssignedGiftsView = {
  purchased: "all",
  printed: "all",
  wishType: "",
  search: "",
  sortField: "",
  columnSearch: {},
};

const PURCHASED_VALUES = ["all", "true", "false"] as const;
const PRINTED_VALUES = ["all", "true", "false"] as const;
const WISH_TYPES = ["", "adult", "practical", "fun", "family"] as const;

/**
 * Allowed sort fields per instance — each mirrors the backend whitelist of
 * the list endpoint that instance fetches (an unknown field would only
 * silently fall back to the default sort, so stale values are dropped).
 * The two differ: the purchaser list supports a strict subset.
 */
// Mirrors the backend's WISH_SORT_FIELDS (admin wishes list), minus
// family_verification_status — the page has no such column.
export const ADMIN_ASSIGNED_GIFT_SORT_FIELDS = [
  "description",
  "type",
  "id",
  "size",
  "color",
  "purchased_at",
  "purchased_where",
  "received_at",
  "purchaser_note",
  "created_at",
  "printed_at",
  "person_given_name",
  "person_role",
  "person_age",
  "person_note",
  "family_name",
  "family_contact_name",
  "family_phone_number",
  "family_address",
  "family_bio",
  "family_referrer_notes",
  "family_cash_only",
  "family_wish_approval_status",
  "referrer_name",
  "referrer_phone_number",
  "referrer_pickup_window",
  "assigned_to_name",
] as const;
// Mirrors the backend's PURCHASER_WISH_SORT_FIELDS (purchaser list).
export const PURCHASER_ASSIGNED_GIFT_SORT_FIELDS = [
  "type",
  "description",
  "size",
  "color",
  "person_given_name",
  "person_role",
  "person_age",
  "person_note",
  "family_bio",
  "family_cash_only",
  "family_wish_approval_status",
  "referrer_pickup_window",
  "purchased_at",
  "purchased_where",
  "received_at",
  "purchaser_note",
  "created_at",
  "printed_at",
] as const;

function knownColumnSearchKeys(columnSearch: Record<string, "text" | "date">): Set<string> {
  const keys = new Set<string>();
  for (const [key, kind] of Object.entries(columnSearch)) {
    const field = fieldFor(key);
    if (kind === "text") keys.add(field);
    else {
      keys.add(`${field}_from`);
      keys.add(`${field}_to`);
    }
  }
  return keys;
}

export function sanitizeAssignedGiftsView(
  raw: unknown,
  sortFields: readonly string[],
  columnSearch: Record<string, "text" | "date">
): Partial<AssignedGiftsView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const columnSearchValues: Record<string, string> = {};
  if (typeof r.columnSearch === "object" && r.columnSearch !== null && !Array.isArray(r.columnSearch)) {
    const known = knownColumnSearchKeys(columnSearch);
    for (const [k, v] of Object.entries(r.columnSearch)) {
      if (known.has(k) && typeof v === "string") columnSearchValues[k] = v;
    }
  }
  let sortField: string | undefined;
  if (typeof r.sortField === "string" && r.sortField !== "") {
    const field = r.sortField.startsWith("-") ? r.sortField.slice(1) : r.sortField;
    if (sortFields.includes(field)) sortField = r.sortField;
  }
  return {
    purchased: (PURCHASED_VALUES as readonly string[]).includes(r.purchased as string) ? (r.purchased as string) : undefined,
    printed: (PRINTED_VALUES as readonly string[]).includes(r.printed as string) ? (r.printed as string) : undefined,
    wishType: (WISH_TYPES as readonly string[]).includes(r.wishType as string) ? (r.wishType as string) : undefined,
    search: typeof r.search === "string" ? r.search : undefined,
    sortField,
    columnSearch: Object.keys(columnSearchValues).length > 0 ? columnSearchValues : undefined,
  };
}

export function AssignedGiftsView<
  ListResponse extends { wishes: AssignedGiftRow[]; total: number } = { wishes: AssignedGiftRow[]; total: number },
>({
  title,
  emptyMessage,
  rootKey,
  invalidationKeys,
  listFn,
  columnResourceKey,
  columnSearch,
  sortFields,
  familyColumn,
  linkDisplayIds,
  detailFn,
  updateFn,
  markPurchasedFn,
  unmarkPurchasedFn,
  batchMarkPurchasedFn,
  batchMarkReceivedFn,
  markPrintedFn,
  unmarkPrintedFn,
  batchMarkPrintedFn,
  batchUnmarkPrintedFn,
  onPrintWishCards,
  onPrintAllWishCards,
  renderFamilyCell,
}: AssignedGiftsViewProps<ListResponse>) {
  const [view, setView] = usePersistentState(listViewKey(columnResourceKey, "filters"), DEFAULT_VIEW, (raw) =>
    sanitizeAssignedGiftsView(raw, sortFields, columnSearch)
  );
  // Ephemeral selection / dialog state (not part of the saved view)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchMarkOpen, setBatchMarkOpen] = useState(false);
  const [batchMarkReceivedOpen, setBatchMarkReceivedOpen] = useState(false);
  const [markPurchasedId, setMarkPurchasedId] = useState<number | null>(null);
  const [unmarkId, setUnmarkId] = useState<number | null>(null);

  const pagination = usePagination({ storageKey: columnResourceKey, defaultPageSize: DEFAULT_PAGE_SIZE });
  const queryClient = useQueryClient();
  const toast = useToast();

  // Debounce search so the list doesn't refetch on every keystroke
  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));
  const debouncedColumnSearch = useDebouncedState(view.columnSearch, 1000, () => pagination.goToPage(1));

  const updateColumnSearch = useCallback(
    (key: string, value: string) => {
      setView((prev) => ({ ...prev, columnSearch: { ...prev.columnSearch, [key]: value } }));
    },
    [setView]
  );

  // Sort: clicking a column header cycles asc → desc → clear (grouped-by-family default)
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
    pagination.reset();
  }

  const isViewNonDefault =
    view.purchased !== "all" ||
    view.printed !== "all" ||
    view.wishType !== "" ||
    view.search !== "" ||
    view.sortField !== "" ||
    Object.values(view.columnSearch).some((v) => v !== "") ||
    pagination.page !== pagination.defaultPage ||
    pagination.pageSize !== pagination.defaultPageSize;

  // Column visibility + user column order (each page persists under its own
  // key). apiColumns carries the essential always-include fields (e.g. the
  // mark-purchased dialog's prefill fields) — see useColumnVisibility.
  const { visibleColumns, defs, apiColumns } = useColumnVisibility(columnResourceKey);
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder(columnResourceKey, visibleColumns);
  // Actions column: default to the widest row's one-line content (tight fit,
  // no wrapped ⋮ menu); a user drag overrides the measurement.
  const { cellRef: actionsCellRef, width: actionsWidth } = useContentColumnWidth();
  const staticWidths = useMemo(() => ({ actions: actionsWidth ?? ACTIONS_FALLBACK_WIDTH }), [actionsWidth]);
  const { widthFor, resizeProps } = useColumnWidths(columnResourceKey, staticWidths);
  const { fitColumns } = useTableWidth(columnResourceKey);

  // Visible columns in the user's custom order — that order is the sheet
  // layout, and the body cells render in it too.
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);
  const defByKey = useMemo(() => {
    const map: Record<string, ColumnDef> = {};
    for (const d of defs) map[d.key] = d;
    return map;
  }, [defs]);

  // Drop filters for columns that are no longer visible, so a hidden column
  // can't keep filtering the list with no input left to clear it.
  useEffect(() => {
    setView((prev) => {
      const visibleKeys = new Set<string>();
      for (const d of defs) {
        if (!visibleColumns.includes(d.key)) continue;
        const kind = columnSearch[d.key];
        const field = fieldFor(d.key);
        if (kind === "text") visibleKeys.add(field);
        else if (kind === "date") {
          visibleKeys.add(`${field}_from`);
          visibleKeys.add(`${field}_to`);
        }
      }
      const kept = Object.fromEntries(Object.entries(prev.columnSearch).filter(([key]) => visibleKeys.has(key)));
      return Object.keys(kept).length === Object.keys(prev.columnSearch).length ? prev : { ...prev, columnSearch: kept };
    });
  }, [visibleColumns, defs, columnSearch, setView]);

  // Per-column search params — non-empty entries only (empty → omitted)
  const columnSearchParams = useMemo(() => {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(debouncedColumnSearch)) {
      if (value) params[key] = value;
    }
    return params;
  }, [debouncedColumnSearch]);

  // Build list params from filters
  const listParams = useMemo<AssignedGiftsListParams>(
    () => ({
      ...pagination.params,
      ...columnSearchParams,
      // Column selection is admin-instance only — the self-service endpoint
      // has no `columns` param. Essential fields (the mark-purchased dialog's
      // prefill set) are always included by useColumnVisibility.
      columns: columnResourceKey === "adminAssignedGifts" ? apiColumns : undefined,
      purchased: view.purchased !== "all" ? view.purchased : undefined,
      printed: view.printed !== "all" ? view.printed : undefined,
      search: debouncedSearch || undefined,
      wish_type: view.wishType || undefined,
      sort: view.sortField || undefined,
    }),
    [
      pagination.params,
      columnSearchParams,
      columnResourceKey,
      apiColumns,
      view.purchased,
      view.printed,
      debouncedSearch,
      view.wishType,
      view.sortField,
    ]
  );

  // CRUD manager — list/detail/update only (no create/delete for wishes)
  const { listData, listLoading, detail, detailLoading, updateMut, editingId, openEdit, cancelForm } = useCrudManager<
    ListResponse,
    WishDetail,
    Partial<AssignedGiftsEditFormState>,
    AssignedGiftsListParams
  >({
    rootKey,
    // useCrudManager's listFn param is optional; this view always passes
    // concrete listParams, so the fallback is unreachable.
    listFn: (params) => listFn(params ?? { page: 1, page_size: DEFAULT_PAGE_SIZE }),
    listParams,
    detailFn,
    updateFn,
    invalidationKeys,
    entityName: "Wish",
  });

  // Mark-purchased mutation
  const markPurchasedMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: WishPurchaseMark }) => markPurchasedFn(id, data),
    onSuccess: () => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setMarkPurchasedId(null);
      toast.success("Wish marked as purchased");
    },
  });

  // Unmark-purchased mutation (undo — opens only after confirmation)
  const unmarkMut = useMutation({
    mutationFn: (id: number) => unmarkPurchasedFn(id),
    onSuccess: () => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setUnmarkId(null);
      toast.success("Wish unmarked as purchased");
    },
  });

  // Batch mark-purchased mutation
  const batchMarkMut = useMutation({
    mutationFn: (payload: WishBatchMarkPurchased) => batchMarkPurchasedFn(payload),
    onSuccess: (data) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setSelectedIds(new Set());
      setBatchMarkOpen(false);
      toast.success(`${data.marked_count} wish${data.marked_count > 1 ? "es" : ""} marked as purchased`);
    },
  });

  // Batch mark-received mutation (received_at only — the purchase fields survive)
  const batchMarkReceivedMut = useMutation({
    mutationFn: (payload: WishBatchReceivedMark) => batchMarkReceivedFn(payload),
    onSuccess: (data, payload) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setSelectedIds(new Set());
      setBatchMarkReceivedOpen(false);
      // A cleared date submits "" and un-marks the batch — don't call that "marked"
      toast.success(
        payload.received_at === ""
          ? `${data.received_count} received date${data.received_count > 1 ? "s" : ""} cleared`
          : `${data.received_count} wish${data.received_count > 1 ? "es" : ""} marked as received`
      );
    },
  });

  // Mark-printed mutation (row kebab — no dialog; the field is low-risk and
  // reversible via Mark unprinted)
  const markPrintedMut = useMutation({
    mutationFn: (id: number) => markPrintedFn(id),
    onSuccess: (_data) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      toast.success("Wish marked as printed");
    },
  });

  // Unmark-printed mutation (row kebab)
  const unmarkPrintedMut = useMutation({
    mutationFn: (id: number) => unmarkPrintedFn(id),
    onSuccess: (_data) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      toast.success("Wish marked unprinted");
    },
  });

  // Batch mark-printed mutation (header button, empty-selection disabled)
  const batchMarkPrintedMut = useMutation({
    mutationFn: (wishIds: number[]) => batchMarkPrintedFn({ wish_ids: wishIds }),
    onSuccess: (data) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setSelectedIds(new Set());
      toast.success(`${data.printed_count} wish${data.printed_count > 1 ? "es" : ""} marked as printed`);
    },
  });

  // Batch unmark-printed mutation (header button; clears only marked wishes)
  const batchUnmarkPrintedMut = useMutation({
    mutationFn: (wishIds: number[]) => batchUnmarkPrintedFn({ wish_ids: wishIds }),
    onSuccess: (data) => {
      invalidationKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] }));
      setSelectedIds(new Set());
      toast.success(`${data.unprinted_count} wish${data.unprinted_count > 1 ? "es" : ""} marked unprinted`);
    },
  });

  // Update handler — build typed payload from form state
  function handleUpdateWish(formData: AssignedGiftsEditFormState) {
    if (editingId == null || detail == null) return;
    // Cleared fields keep "" — the backend's sentinel for clearing.
    const payload = normalizeUpdatePayload(formData, detail);
    updateMut.mutate({ id: editingId, data: payload });
  }

  const wishes = listData?.wishes ?? [];

  // Checkbox selection helpers
  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const allSelected = wishes.every((w) => prev.has(w.id));
      if (allSelected) {
        return new Set<number>();
      }
      return new Set(wishes.map((w) => w.id));
    });
  }, [wishes]);

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  // Selection belongs to the rows on screen, so it resets when they change.
  // `columns` is excluded: it decides which fields come back, not which rows.
  const rowSetKey = useMemo(() => JSON.stringify({ ...listParams, columns: undefined }), [listParams]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: rowSetKey tracks the fetched rows; selection must reset when they change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [rowSetKey]);

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  // Reset page on filter change
  const resetPage = () => {
    pagination.goToPage(1);
  };

  if (listLoading) return <InlineSpinner />;

  return (
    <>
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-violet-950">{title}</h2>
        <Button onClick={onPrintAllWishCards}>Print all assigned</Button>
      </div>

      {/* Filters + view controls */}
      <TableToolbar
        clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
        actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey={columnResourceKey} />}
      >
        <FilterField label="Purchased">
          <FilterSelect
            ariaLabel="Purchased filter"
            value={view.purchased}
            onChange={(purchased) => {
              setView((v) => ({ ...v, purchased }));
              resetPage();
            }}
            options={PURCHASED_FILTERS}
          />
        </FilterField>

        <FilterField label="Printed">
          <FilterSelect
            ariaLabel="Printed filter"
            value={view.printed}
            onChange={(printed) => {
              setView((v) => ({ ...v, printed }));
              resetPage();
            }}
            options={PRINTED_FILTERS}
          />
        </FilterField>

        <FilterField label="Gift type">
          <FilterSelect
            ariaLabel="Gift type filter"
            value={view.wishType}
            onChange={(wishType) => {
              setView((v) => ({ ...v, wishType }));
              resetPage();
            }}
            options={WISH_TYPE_FILTERS}
          />
        </FilterField>

        <FilterField label="Search every column" className="min-w-56 flex-1">
          <FilterInput
            className="w-full"
            placeholder="Search every column…"
            ariaLabel="Search every column"
            value={view.search}
            onChange={(search) => {
              setView((v) => ({ ...v, search }));
            }}
          />
        </FilterField>
      </TableToolbar>

      {/* Bulk actions */}
      <BulkActionsBar count={selectedIds.size} onClear={() => setSelectedIds(new Set())}>
        <Button onClick={() => setBatchMarkOpen(true)} disabled={selectedIds.size === 0 || batchMarkMut.isPending}>
          Mark purchased ({selectedIds.size})
        </Button>
        <Button
          variant="secondary"
          onClick={() => setBatchMarkReceivedOpen(true)}
          disabled={selectedIds.size === 0 || batchMarkReceivedMut.isPending}
        >
          Mark received ({selectedIds.size})
        </Button>
        <Button
          variant="secondary"
          onClick={() => batchMarkPrintedMut.mutate(Array.from(selectedIds))}
          disabled={selectedIds.size === 0 || batchMarkPrintedMut.isPending}
        >
          Mark printed ({selectedIds.size})
        </Button>
        <Button
          variant="secondary"
          onClick={() => batchUnmarkPrintedMut.mutate(Array.from(selectedIds))}
          disabled={selectedIds.size === 0 || batchUnmarkPrintedMut.isPending}
        >
          Mark unprinted ({selectedIds.size})
        </Button>
        <Button variant="secondary" onClick={() => onPrintWishCards(Array.from(selectedIds))} disabled={selectedIds.size === 0}>
          Print wish cards ({selectedIds.size})
        </Button>
      </BulkActionsBar>

      {/* Table */}
      {wishes.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-gray-400">{emptyMessage}</p>
        </Card>
      ) : (
        <Table columns={[34, ...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
          <TableHead>
            <Th bare>
              <Checkbox
                checked={wishes.length > 0 && wishes.every((w) => selectedIds.has(w.id))}
                onChange={toggleSelectAll}
                aria-label="Select all wishes on this page"
              />
            </Th>
            {displayColumns.map((key) => (
              <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, defByKey[key]?.label)}>
                {key === "display_id" ? (
                  <span>ID</span>
                ) : key === familyColumn.key && !familyColumn.sortable ? (
                  <span>{defByKey[key]?.label ?? key}</span>
                ) : (
                  <ColumnHeader
                    label={defByKey[key]?.label ?? key}
                    field={fieldFor(key)}
                    searchKind={columnSearch[key]}
                    sortField={view.sortField}
                    columnSearch={view.columnSearch}
                    onSort={handleSortClick}
                    onSearchChange={updateColumnSearch}
                  />
                )}
              </DraggableTh>
            ))}
            <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
              Actions
            </ResizeTh>
          </TableHead>
          <TableBody>
            {wishes.map((w) => {
              // Body cells in the user's column order — the family cell is
              // keyed per page (admin: family_name, purchaser: family_display_id).
              // The approval cell renders from the field its instance carries
              // (admin: family_wish_approval_status, purchaser: wish_approval_status).
              const approvalStatus = w.family_wish_approval_status ?? w.wish_approval_status;
              const wishCells: Record<string, React.ReactNode> = {
                display_id: (
                  <Td className="font-mono text-xs">
                    {linkDisplayIds ? <DisplayId displayId={w.display_id} familyId={w.family_id ?? 0} /> : (w.display_id ?? "—")}
                  </Td>
                ),
                person_given_name: <Td>{w.person_given_name ?? "Family"}</Td>,
                person_role: <Td>{w.person_role ? personRoleLabel(w.person_role) : "—"}</Td>,
                person_age: <Td>{w.person_age ?? "—"}</Td>,
                person_note: <Td className="text-xs">{w.person_note || "—"}</Td>,
                [familyColumn.key]: <Td>{renderFamilyCell(w)}</Td>,
                family_contact_name: <Td>{w.family_contact_name ?? "—"}</Td>,
                family_phone_number: <Td>{w.family_phone_number ?? "—"}</Td>,
                family_address: <Td>{w.family_address ?? "—"}</Td>,
                family_bio: <Td>{w.family_bio ?? "—"}</Td>,
                family_referrer_notes: <Td className="text-xs">{w.family_referrer_notes || "—"}</Td>,
                family_cash_only: (
                  <Td>
                    {w.family_cash_only ? (
                      <span title="Cash only" role="img" aria-label="Cash only">
                        ✅
                      </span>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </Td>
                ),
                family_wish_approval_status: <Td>{approvalStatus ? <WishApprovalBadge status={approvalStatus} /> : "—"}</Td>,
                referrer_name: <Td>{w.referrer_name ?? "—"}</Td>,
                referrer_phone_number: <Td>{w.referrer_phone_number ?? "—"}</Td>,
                referrer_pickup_window: (
                  <Td className="text-xs">{w.referrer_pickup_window ? new Date(w.referrer_pickup_window).toLocaleDateString() : "—"}</Td>
                ),
                type: (
                  <Td>
                    <WishTypeBadge type={w.type} />
                  </Td>
                ),
                description: <Td>{w.description}</Td>,
                size: <Td>{w.size ?? "—"}</Td>,
                color: <Td>{w.color ?? "—"}</Td>,
                assigned_to: <Td>{w.assigned_to_name ?? "—"}</Td>,
                purchased_at: (
                  <Td>
                    {w.purchased_at ? (
                      <span className="text-xs text-green-700">✓ {formatDay(w.purchased_at)}</span>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </Td>
                ),
                printed_at: (
                  <Td>
                    {w.printed_at ? (
                      <span className="text-xs text-green-700" title={formatDateTime(w.printed_at)}>
                        ✓ {formatDateTime(w.printed_at)}
                      </span>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </Td>
                ),
                created_at: <Td className="text-xs text-gray-500">{w.created_at ? formatDateTime(w.created_at) : "—"}</Td>,
                purchased_where: <Td className="text-xs">{w.purchased_where || "—"}</Td>,
                received_at: <Td className="text-xs text-gray-500">{w.received_at ? formatDay(w.received_at) : "—"}</Td>,
                purchaser_note: <Td className="text-xs">{w.purchaser_note || "—"}</Td>,
              };
              return (
                <React.Fragment key={w.id}>
                  <Tr className={w.received_at != null ? "bg-green-50" : undefined}>
                    <Td bare>
                      <Checkbox
                        checked={selectedIds.has(w.id)}
                        onChange={() => toggleSelect(w.id)}
                        aria-label={`Select wish for ${w.person_given_name ?? "Family"}`}
                      />
                    </Td>
                    {displayColumns.map((key) => (
                      <React.Fragment key={key}>{wishCells[key]}</React.Fragment>
                    ))}
                    <Td ref={actionsCellRef(w.id)}>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          className="px-3 py-1.5 text-xs"
                          onClick={() => (editingId === w.id ? cancelForm() : openEdit(w.id))}
                        >
                          {editingId === w.id ? "Done" : "Edit"}
                        </Button>
                        {w.purchased_at != null ? (
                          <Button
                            variant="warning-soft"
                            size="sm"
                            className="px-3 py-1.5 text-xs"
                            onClick={() => setUnmarkId(w.id)}
                            disabled={unmarkMut.isPending}
                          >
                            Unmark purchased
                          </Button>
                        ) : (
                          <Button
                            variant="success-soft"
                            size="sm"
                            className="px-3 py-1.5 text-xs"
                            onClick={() => setMarkPurchasedId(w.id)}
                            disabled={markPurchasedMut.isPending}
                          >
                            Mark purchased
                          </Button>
                        )}
                        <ActionsDropdown
                          items={[
                            { label: "Print wish card", onClick: () => onPrintWishCards([w.id]) },
                            w.printed_at == null
                              ? { label: "Mark printed", onClick: () => markPrintedMut.mutate(w.id), disabled: markPrintedMut.isPending }
                              : {
                                  label: "Mark unprinted",
                                  onClick: () => unmarkPrintedMut.mutate(w.id),
                                  disabled: unmarkPrintedMut.isPending,
                                },
                          ]}
                        />
                      </div>
                    </Td>
                  </Tr>
                  {editingId === w.id && (
                    <Tr key={`${w.id}-edit`}>
                      <Td colSpan={displayColumns.length + 2} className="!py-3">
                        <div className="rounded-xl bg-gray-50 p-4">
                          {detailLoading ? (
                            <div className="flex items-center justify-center gap-3 py-6 text-btn-start">
                              <Spinner size="sm" />
                              <span className="text-sm font-medium">Loading…</span>
                            </div>
                          ) : detail ? (
                            <AssignedGiftsEditForm
                              wish={detail}
                              onSave={handleUpdateWish}
                              onCancel={cancelForm}
                              loading={updateMut.isPending}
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

      {/* Mark-purchased dialog — the list row already carries all fields */}
      <MarkPurchasedDialog
        open={markPurchasedId !== null}
        wish={wishes.find((w) => w.id === markPurchasedId) ?? null}
        onSubmit={(data) => {
          if (markPurchasedId != null) {
            markPurchasedMut.mutate({ id: markPurchasedId, data });
          }
        }}
        onCancel={() => setMarkPurchasedId(null)}
        loading={markPurchasedMut.isPending}
      />

      {/* Batch mark-purchased dialog */}
      <BatchMarkPurchasedDialog
        open={batchMarkOpen}
        wishIds={Array.from(selectedIds)}
        // The dialog's Received At picker opens empty, which submits the clear
        // sentinel — it confirms before wiping those dates, and needs the count
        // to know whether the batch has any. Selection only ever holds rows
        // from the loaded page (it resets whenever the list params change).
        receivedDateCount={wishes.filter((w) => selectedIds.has(w.id) && w.received_at != null).length}
        onSubmit={(data) => batchMarkMut.mutate(data)}
        onCancel={() => setBatchMarkOpen(false)}
        loading={batchMarkMut.isPending}
      />

      {/* Batch mark-received dialog */}
      <BatchMarkReceivedDialog
        open={batchMarkReceivedOpen}
        wishIds={Array.from(selectedIds)}
        onSubmit={(data) => batchMarkReceivedMut.mutate(data)}
        onCancel={() => setBatchMarkReceivedOpen(false)}
        loading={batchMarkReceivedMut.isPending}
      />

      {/* Unmark-purchased confirmation — destructive (clears purchase details) */}
      <ConfirmDialog
        open={unmarkId !== null}
        title="Unmark this wish as purchased?"
        description="The purchased date, location and received date will be cleared. The purchaser note is kept."
        confirmLabel="Yes, unmark"
        loadingLabel="Unmarking…"
        loading={unmarkMut.isPending}
        onConfirm={() => {
          if (unmarkId != null) unmarkMut.mutate(unmarkId);
        }}
        onCancel={() => setUnmarkId(null)}
      />

      {/* Errors */}
      <MutationErrors
        mutations={[
          updateMut,
          markPurchasedMut,
          unmarkMut,
          batchMarkMut,
          batchMarkReceivedMut,
          markPrintedMut,
          unmarkPrintedMut,
          batchMarkPrintedMut,
          batchUnmarkPrintedMut,
        ]}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* AssignedGiftsEditForm — inline edit for purchaser_note + received_at */
/* ------------------------------------------------------------------ */

interface AssignedGiftsEditFormProps {
  wish: WishDetail;
  onSave: (data: AssignedGiftsEditFormState) => void;
  onCancel: () => void;
  loading: boolean;
}

function AssignedGiftsEditForm({ wish, onSave, onCancel, loading }: AssignedGiftsEditFormProps) {
  const [form, setForm] = useState<AssignedGiftsEditFormState>(() => ({
    purchaser_note: wish.purchaser_note ?? "",
    received_at: wish.received_at ?? "",
  }));

  useEffect(() => {
    setForm({
      purchaser_note: wish.purchaser_note ?? "",
      received_at: wish.received_at ?? "",
    });
  }, [wish]);

  const update = (key: string, val: unknown) => setForm((p) => ({ ...p, [key]: val }));

  return (
    <Card className="mb-6 border border-gray-200">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">Edit — Gift for {wish.person_given_name ?? "Family"}</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(form);
        }}
      >
        <div className="space-y-4">
          <DateField label="Received At" isOptional value={form.received_at} onChange={(val) => update("received_at", val)} />

          <div>
            <OptionalLabel text="Purchaser Note" />
            <textarea
              value={form.purchaser_note}
              onChange={(e) => update("purchaser_note", e.target.value)}
              maxLength={400}
              rows={3}
              autoComplete="off"
              className="w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20"
            />
          </div>
        </div>

        <div className="mt-4 flex gap-2">
          <Button type="submit" loading={loading}>
            {loading ? "Saving…" : "Update"}
          </Button>
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
