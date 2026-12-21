/** Admin — Manage Wishes */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ActionsDropdown } from "../components/ActionsDropdown";
import { ApprovalBadge } from "../components/ApprovalBadge";
import { BatchAssignDialog } from "../components/BatchAssignDialog";
import { BatchMarkPurchasedDialog } from "../components/BatchMarkPurchasedDialog";
import { BatchMarkReceivedDialog } from "../components/BatchMarkReceivedDialog";
import { BulkActionsBar } from "../components/BulkActionsBar";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Checkbox } from "../components/Checkbox";
import { CommitmentIcon, commitmentKind } from "../components/ClaimBadge";
import { ColumnHeader } from "../components/ColumnHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DateField } from "../components/DateField";
import { DisplayId } from "../components/DisplayId";
import { DraggableTh } from "../components/DraggableTh";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { FormField } from "../components/FormField";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { MarkPurchasedDialog } from "../components/MarkPurchasedDialog";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner, Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { FilterField, TableToolbar, ViewControls } from "../components/TableToolbar";
import { WISH_APPROVAL_STATUS_LABELS, WishApprovalBadge } from "../components/WishApprovalBadge";
import { WishTypeBadge } from "../components/WishTypeBadge";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { useColumnWidths } from "../hooks/useColumnWidths";
import { useContentColumnWidth } from "../hooks/useContentColumnWidth";
import { useCrudManager } from "../hooks/useCrudManager";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { useUsersDropdown } from "../hooks/useDropdowns";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import {
  adminBatchAssignWishes,
  adminBatchMarkPurchased,
  adminBatchMarkReceived,
  adminBatchUnmarkPrinted,
  adminGetWish,
  adminListClaimSponsors,
  adminListWishes,
  adminMarkPrinted,
  adminMarkPurchased,
  adminUnmarkPrinted,
  adminUnmarkPurchased,
  adminUpdateWish,
} from "../lib/api";
import { adminClaimSponsors, adminPackingSlips, adminWishCards, adminWishDetail, adminWishes } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";
import { formatDateTime, formatDay, normalizeUpdatePayload } from "../lib/utils";
import {
  type AdminWishBatchMarkPurchased,
  type AdminWishesListParams,
  type AdminWishPurchaseMark,
  type AdminWishUpdate,
  type FilterSelectOption,
  PRINTED_FILTERS,
  PURCHASED_FILTERS,
  personRoleLabel,
  RECEIVED_FILTERS,
  type UserDropdownItem,
  WISH_TYPE_FILTERS,
  type WishApprovalStatus,
  type WishBatchAssign,
  type WishBatchReceivedMark,
  type WishDetail,
  type WishListResponse,
  type WishType,
} from "../types";
import type { ColumnDef } from "../types/columns";

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

/** Actions-column fallback width until the first content measurement lands. */
const ACTIONS_FALLBACK_WIDTH = 300;

const CASH_ONLY_FILTERS: FilterSelectOption[] = [
  { value: "all", label: "Any" },
  { value: "true", label: "Cash only" },
  { value: "false", label: "Not cash only" },
];
const WISH_APPROVAL_STATUS_FILTERS: FilterSelectOption[] = [
  // The caption above the select already says "Family approval"
  { value: "", label: "All statuses" },
  ...(Object.keys(WISH_APPROVAL_STATUS_LABELS) as WishApprovalStatus[]).map((level) => ({
    value: level,
    label: WISH_APPROVAL_STATUS_LABELS[level],
  })),
];
const SPONSORSHIP_TYPE_FILTERS: FilterSelectOption[] = [
  // The caption above the select already says "Sponsorship type"
  { value: "", label: "Any" },
  { value: "gifts", label: "Gift commitment" },
  { value: "cash", label: "Cash commitment" },
];

/** Sponsorship-filter selections that don't name a donor — everything else in the dropdown is a donor's user id. */
const SPONSORSHIP_FILTER_TOKENS = new Set(["none", "needs_gift", "sponsored", "any"]);

function isDonorIdValue(value: string): boolean {
  return !SPONSORSHIP_FILTER_TOKENS.has(value) && Number.isInteger(Number(value)) && Number(value) > 0;
}

// The backend rejects a commitment type alongside either token.
function sponsorshipTypeSelectable(sponsoredBy: string): boolean {
  return sponsoredBy !== "none" && sponsoredBy !== "needs_gift";
}

interface AdminWishesView {
  assignedTo: number | null;
  purchased: string;
  printed: string;
  received: string;
  wishType: string;
  cashOnly: string;
  approvalStatus: string;
  /** "needs_gift" (default: unsponsored or cash) | "none" | "sponsored" | "any" | sponsor user id as string. */
  sponsoredBy: string;
  /** "" (any) | "gifts" | "cash". */
  sponsorshipType: string;
  sortField: string;
  search: string;
  columnSearch: Record<string, string>;
}

const DEFAULT_VIEW: AdminWishesView = {
  assignedTo: null,
  purchased: "all",
  printed: "all",
  received: "all",
  wishType: "",
  cashOnly: "all",
  approvalStatus: "",
  sponsoredBy: "needs_gift",
  sponsorshipType: "",
  sortField: "",
  search: "",
  columnSearch: {},
};

const PURCHASED_VALUES = ["all", "true", "false"] as const;
const PRINTED_VALUES = ["all", "true", "false"] as const;
const RECEIVED_VALUES = ["all", "true", "false"] as const;
const CASH_ONLY_VALUES = ["all", "true", "false"] as const;
const APPROVAL_VALUES = ["", "entering_wishes", "waiting_referrer", "waiting_admin", "fully_approved"] as const;
const WISH_TYPES = ["", "adult", "practical", "fun", "family"] as const;
// "display_id" is the backend's special display-ID hierarchy order, not a registry column
const WISH_SORT_FIELDS = [
  "description",
  "type",
  "id",
  "display_id",
  "size",
  "color",
  "purchased_at",
  "purchased_where",
  "received_at",
  "purchaser_note",
  "printed_at",
  "created_at",
  "person_given_name",
  "person_role",
  "person_age",
  "person_note",
  "family_name",
  "family_contact_name",
  "family_phone_number",
  "family_address",
  "family_verification_status",
  "family_bio",
  "family_referrer_notes",
  "family_cash_only",
  "family_sponsored",
  "family_wish_approval_status",
  "referrer_name",
  "referrer_phone_number",
  "referrer_pickup_window",
  "assigned_to_name",
] as const;

// WISH_COLUMN_SEARCH is defined at the bottom of this file; sanitize runs after module evaluation
function knownColumnSearchKeys(): Set<string> {
  const keys = new Set<string>();
  for (const [key, kind] of Object.entries(WISH_COLUMN_SEARCH)) {
    const field = searchFieldFor(key);
    if (kind === "text") keys.add(field);
    else {
      keys.add(`${field}_from`);
      keys.add(`${field}_to`);
    }
  }
  return keys;
}

function sanitizeView(raw: unknown): Partial<AdminWishesView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const columnSearch: Record<string, string> = {};
  if (typeof r.columnSearch === "object" && r.columnSearch !== null && !Array.isArray(r.columnSearch)) {
    const known = knownColumnSearchKeys();
    for (const [k, v] of Object.entries(r.columnSearch)) {
      if (known.has(k) && typeof v === "string") columnSearch[k] = v;
    }
  }
  let sortField: string | undefined;
  if (typeof r.sortField === "string" && r.sortField !== "") {
    const field = r.sortField.startsWith("-") ? r.sortField.slice(1) : r.sortField;
    if ((WISH_SORT_FIELDS as readonly string[]).includes(field)) sortField = r.sortField;
  }
  const rawSponsoredBy = typeof r.sponsoredBy === "string" ? r.sponsoredBy : "";
  const sponsoredBy = SPONSORSHIP_FILTER_TOKENS.has(rawSponsoredBy) || isDonorIdValue(rawSponsoredBy) ? rawSponsoredBy : undefined;
  return {
    // 0 is the unassigned sentinel (no user has id 0)
    assignedTo: typeof r.assignedTo === "number" && Number.isInteger(r.assignedTo) && r.assignedTo >= 0 ? r.assignedTo : null,
    purchased: (PURCHASED_VALUES as readonly string[]).includes(r.purchased as string) ? (r.purchased as string) : undefined,
    printed: (PRINTED_VALUES as readonly string[]).includes(r.printed as string) ? (r.printed as string) : undefined,
    received: (RECEIVED_VALUES as readonly string[]).includes(r.received as string) ? (r.received as string) : undefined,
    wishType: (WISH_TYPES as readonly string[]).includes(r.wishType as string) ? (r.wishType as string) : undefined,
    cashOnly: (CASH_ONLY_VALUES as readonly string[]).includes(r.cashOnly as string) ? (r.cashOnly as string) : undefined,
    approvalStatus: (APPROVAL_VALUES as readonly string[]).includes(r.approvalStatus as string) ? (r.approvalStatus as string) : undefined,
    sponsoredBy,
    // A commitment type only applies when gift-sponsored families are in scope,
    // so "none"/"needs_gift" makes the pair self-contradictory — drop the saved type.
    sponsorshipType:
      sponsoredBy !== undefined && sponsorshipTypeSelectable(sponsoredBy) && (r.sponsorshipType === "gifts" || r.sponsorshipType === "cash")
        ? r.sponsorshipType
        : undefined,
    sortField,
    search: typeof r.search === "string" ? r.search : undefined,
    columnSearch: Object.keys(columnSearch).length > 0 ? columnSearch : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminWishes() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [view, setView] = usePersistentState(listViewKey("adminWishes", "filters"), DEFAULT_VIEW, sanitizeView);
  // Ephemeral selection / dialog state (not part of the saved view)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [markPurchasedId, setMarkPurchasedId] = useState<number | null>(null);
  const [unmarkId, setUnmarkId] = useState<number | null>(null);
  const [batchAssignOpen, setBatchAssignOpen] = useState(false);
  const [batchMarkOpen, setBatchMarkOpen] = useState(false);
  const [batchMarkReceivedOpen, setBatchMarkReceivedOpen] = useState(false);
  // Confirm gates for overwriting an assignment — each snapshots what the dialog
  // needs at open time, so a list refetch can't change the wording mid-confirm.
  const [pendingAssign, setPendingAssign] = useState<{ payload: WishBatchAssign; overwriteCount: number } | null>(null);
  const [pendingUnassign, setPendingUnassign] = useState<{ wishId: number; assigneeName: string | null } | null>(null);
  // Takeover offer for marking a wish purchased. Both buttons submit the
  // snapshot payload, with or without the flag; ``assigneeId`` is the
  // pre-mark assignee the success toast compares the response against.
  const [pendingSelfAssign, setPendingSelfAssign] = useState<{
    wishId: number;
    assigneeId: number | null;
    assigneeName: string | null;
    data: AdminWishPurchaseMark;
  } | null>(null);
  // Same offer for a batch mark-purchased; the count is what it would move.
  const [pendingBatchSelfAssign, setPendingBatchSelfAssign] = useState<{
    wishIds: number[];
    takeoverCount: number;
    data: AdminWishBatchMarkPurchased;
  } | null>(null);
  const [pendingEditAssign, setPendingEditAssign] = useState<{ payload: Partial<AdminWishUpdate>; assigneeName: string | null } | null>(
    null
  );

  const pagination = usePagination({ storageKey: "adminWishes" });
  const queryClient = useQueryClient();
  const toast = useToast();

  const sponsorsQuery = useQuery({ queryKey: adminClaimSponsors, queryFn: adminListClaimSponsors });
  const sponsoredByOptions = useMemo<FilterSelectOption[]>(() => {
    const sponsors = sponsorsQuery.data?.sponsors ?? [];
    const options: FilterSelectOption[] = [
      { value: "needs_gift", label: "Needs a gift" },
      { value: "none", label: "Unsponsored" },
      { value: "sponsored", label: "Sponsored" },
      { value: "any", label: "Sponsored or not" },
      ...sponsors.map((s) => ({ value: String(s.user_id), label: `${s.display_name} (${s.email})` })),
    ];
    // A failed fetch can't confirm a saved sponsor id — render it explicitly so the select isn't blank.
    const savedIsSponsorId = isDonorIdValue(view.sponsoredBy) && !sponsors.some((s) => String(s.user_id) === view.sponsoredBy);
    if (sponsorsQuery.isError && savedIsSponsorId) {
      options.push({ value: view.sponsoredBy, label: "Sponsors unavailable" });
    }
    return options;
  }, [sponsorsQuery.data, sponsorsQuery.isError, view.sponsoredBy]);

  // Drop a saved sponsor id once the sponsor list loads if it no longer has claims
  // (a failed fetch is NOT evidence — keep the value; never drop the tokens).
  useEffect(() => {
    if (sponsorsQuery.isLoading || sponsorsQuery.isError) return;
    const sponsorIds = new Set((sponsorsQuery.data?.sponsors ?? []).map((s) => String(s.user_id)));
    setView((prev) =>
      isDonorIdValue(prev.sponsoredBy) && !sponsorIds.has(prev.sponsoredBy)
        ? { ...prev, sponsoredBy: "needs_gift", sponsorshipType: "" }
        : prev
    );
  }, [sponsorsQuery.data, sponsorsQuery.isLoading, sponsorsQuery.isError, setView]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));
  const debouncedColumnSearch = useDebouncedState(view.columnSearch, 1000, () => pagination.goToPage(1));

  const updateColumnSearch = useCallback(
    (key: string, value: string) => {
      setView((prev) => ({ ...prev, columnSearch: { ...prev.columnSearch, [key]: value } }));
    },
    [setView]
  );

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

  // Column sort survives; the page resets because the result set widened
  function handleShowAllWishes() {
    setView((prev) => ({ ...DEFAULT_VIEW, sponsoredBy: "any", sortField: prev.sortField }));
    pagination.goToPage(1);
  }

  const isNarrowedByFilter =
    view.assignedTo !== null ||
    view.purchased !== "all" ||
    view.printed !== "all" ||
    view.received !== "all" ||
    view.wishType !== "" ||
    view.cashOnly !== "all" ||
    view.approvalStatus !== "" ||
    view.sponsorshipType !== "" ||
    view.search !== "" ||
    Object.values(view.columnSearch).some((v) => v !== "");

  const offersShowAllWishes = view.sponsoredBy !== "any" || isNarrowedByFilter;

  const isViewNonDefault =
    view.assignedTo !== null ||
    view.purchased !== "all" ||
    view.printed !== "all" ||
    view.received !== "all" ||
    view.wishType !== "" ||
    view.cashOnly !== "all" ||
    view.approvalStatus !== "" ||
    view.sponsoredBy !== "needs_gift" ||
    view.sponsorshipType !== "" ||
    view.sortField !== "" ||
    view.search !== "" ||
    Object.values(view.columnSearch).some((v) => v !== "") ||
    pagination.page !== pagination.defaultPage;

  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminWishes");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminWishes", visibleColumns);
  // Default to the widest row's one-line content; a user drag overrides the measurement
  const { cellRef: actionsCellRef, width: actionsWidth } = useContentColumnWidth();
  const staticWidths = useMemo(() => ({ actions: actionsWidth ?? ACTIONS_FALLBACK_WIDTH }), [actionsWidth]);
  const { widthFor, resizeProps } = useColumnWidths("adminWishes", staticWidths);
  const { widthClass, fitColumns } = useTableWidth("adminWishes");

  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);
  const defByKey = useMemo(() => {
    const map: Record<string, ColumnDef> = {};
    for (const d of defs) map[d.key] = d;
    return map;
  }, [defs]);

  // Drop filters for hidden columns — no input left to clear them
  useEffect(() => {
    setView((prev) => {
      const visibleKeys = new Set<string>();
      for (const d of defs) {
        if (!visibleColumns.includes(d.key)) continue;
        const field = searchFieldFor(d.key);
        const kind = WISH_COLUMN_SEARCH[d.key];
        if (kind === "text") visibleKeys.add(field);
        else if (kind === "date") {
          visibleKeys.add(`${field}_from`);
          visibleKeys.add(`${field}_to`);
        }
      }
      const kept = Object.fromEntries(Object.entries(prev.columnSearch).filter(([key]) => visibleKeys.has(key)));
      return Object.keys(kept).length === Object.keys(prev.columnSearch).length ? prev : { ...prev, columnSearch: kept };
    });
  }, [visibleColumns, defs, setView]);

  const columnSearchParams = useMemo(() => {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(debouncedColumnSearch)) {
      if (value) params[key] = value;
    }
    return params;
  }, [debouncedColumnSearch]);

  const listParams = useMemo<AdminWishesListParams>(() => {
    // A commitment type replaces the sponsored flag — the backend rejects that pair
    const type = view.sponsorshipType === "gifts" || view.sponsorshipType === "cash" ? view.sponsorshipType : undefined;
    const unsponsoredOnly = view.sponsoredBy === "none";
    const needsGiftOnly = view.sponsoredBy === "needs_gift";
    return {
      ...pagination.params,
      ...columnSearchParams,
      columns: apiColumns,
      person_id: undefined,
      assigned_to_id: view.assignedTo ?? undefined,
      purchased: view.purchased !== "all" ? view.purchased : undefined,
      printed: view.printed !== "all" ? view.printed : undefined,
      received: view.received !== "all" ? view.received : undefined,
      family_cash_only: view.cashOnly === "true" ? true : view.cashOnly === "false" ? false : undefined,
      family_sponsored: unsponsoredOnly ? false : view.sponsoredBy === "sponsored" && !type ? true : undefined,
      family_sponsored_by: isDonorIdValue(view.sponsoredBy) ? Number(view.sponsoredBy) : undefined,
      family_gift_sponsored: needsGiftOnly ? false : undefined,
      family_sponsorship_type: sponsorshipTypeSelectable(view.sponsoredBy) ? type : undefined,
      family_wish_approval_status: view.approvalStatus || undefined,
      search: debouncedSearch || undefined,
      wish_type: view.wishType || undefined,
      sort: view.sortField || undefined,
    };
  }, [
    pagination.params,
    columnSearchParams,
    apiColumns,
    view.assignedTo,
    view.purchased,
    view.printed,
    view.received,
    view.cashOnly,
    view.sponsoredBy,
    view.sponsorshipType,
    view.approvalStatus,
    debouncedSearch,
    view.wishType,
    view.sortField,
  ]);

  // CRUD manager — no create/delete (wishes managed via person CRUD)
  const { listData, listLoading, detail, detailLoading, updateMut, editingId, openEdit, cancelForm } = useCrudManager<
    WishListResponse,
    WishDetail,
    Partial<AdminWishUpdate>,
    AdminWishesListParams
  >({
    rootKey: adminWishes,
    listFn: adminListWishes,
    listParams,
    detailFn: adminGetWish,
    createFn: undefined,
    updateFn: adminUpdateWish,
    deleteFn: undefined,
    invalidationKeys: [adminWishes, adminPackingSlips, adminWishCards],
    entityName: "Wish",
  });

  const { users, usersLoading, usersError } = useUsersDropdown("admin,purchaser");

  // Drop a saved assigned-to id once the dropdown loads if the user is gone
  // (a failed fetch is NOT evidence — keep the value; never drop the 0 sentinel).
  useEffect(() => {
    if (usersLoading || usersError) return;
    setView((prev) =>
      prev.assignedTo != null && prev.assignedTo > 0 && !users.some((u) => u.id === prev.assignedTo) ? { ...prev, assignedTo: null } : prev
    );
  }, [users, usersLoading, usersError, setView]);

  // Prefill from the full wish detail — the list response is column-filtered
  const markWishQuery = useQuery({
    queryKey: adminWishDetail(markPurchasedId ?? 0),
    queryFn: () => adminGetWish(markPurchasedId ?? 0),
    enabled: markPurchasedId != null,
  });

  const markPurchasedMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: AdminWishPurchaseMark; prevAssigneeId: number | null }) => adminMarkPurchased(id, data),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      setMarkPurchasedId(null);
      setPendingSelfAssign(null);
      // The backend claims unassigned wishes whether or not the flag was sent,
      // so the response's assignee — not the flag — decides the wording.
      const claimed = data.assigned_to_id != null && data.assigned_to_id !== variables.prevAssigneeId;
      toast.success(claimed ? "Wish marked as purchased and assigned to you" : "Wish marked as purchased");
    },
  });

  const unmarkMut = useMutation({
    mutationFn: (id: number) => adminUnmarkPurchased(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      setUnmarkId(null);
      toast.success("Wish unmarked as purchased");
    },
  });

  const batchMarkPurchasedMut = useMutation({
    mutationFn: (data: AdminWishBatchMarkPurchased) => adminBatchMarkPurchased(data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      setBatchMarkOpen(false);
      setPendingBatchSelfAssign(null);
      setSelectedIds(new Set());
      const count = data.marked_count;
      const assigned = data.assigned_count;
      toast.success(
        assigned > 0
          ? `${count} wish${count > 1 ? "es" : ""} marked as purchased, ${assigned} assigned to you`
          : `${count} wish${count > 1 ? "es" : ""} marked as purchased`
      );
    },
  });

  const markPrintedMut = useMutation({
    mutationFn: (id: number) => adminMarkPrinted(id),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      toast.success("Wish marked as printed");
    },
  });

  const unmarkPrintedMut = useMutation({
    mutationFn: (id: number) => adminUnmarkPrinted(id),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      toast.success("Wish marked unprinted");
    },
  });

  const batchUnmarkPrintedMut = useMutation({
    mutationFn: (wishIds: number[]) => adminBatchUnmarkPrinted({ wish_ids: wishIds }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      setSelectedIds(new Set());
      toast.success(`${data.unprinted_count} wish${data.unprinted_count > 1 ? "es" : ""} marked unprinted`);
    },
  });

  const batchMarkReceivedMut = useMutation({
    mutationFn: (payload: WishBatchReceivedMark) => adminBatchMarkReceived(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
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

  const batchAssignMut = useMutation({
    mutationFn: (payload: WishBatchAssign) => adminBatchAssignWishes(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminWishes });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      setSelectedIds(new Set());
      setBatchAssignOpen(false);
      setPendingAssign(null);
      setPendingUnassign(null);
      const verb = payload.assigned_to_id === 0 ? "unassigned" : "assigned";
      toast.success(`${data.assigned_count} wish${data.assigned_count > 1 ? "es" : ""} ${verb}`);
    },
  });

  function handleUpdateWish(formData: WishFormState) {
    if (editingId == null || detail == null) return;
    const payload: Record<string, unknown> = normalizeUpdatePayload(formData, detail);
    if ("assigned_to_id" in payload && payload.assigned_to_id === null) {
      payload.assigned_to_id = 0;
    }
    const typed = payload as Partial<AdminWishUpdate>;
    // The confirm gate reads the wish detail, never the column-filtered list row
    if ("assigned_to_id" in payload && detail.assigned_to_id != null && typed.assigned_to_id !== detail.assigned_to_id) {
      setPendingEditAssign({ payload: typed, assigneeName: assigneeNameFor(editingId, detail.assigned_to_id) });
      return;
    }
    updateMut.mutate({ id: editingId, data: typed });
  }

  const wishes = listData?.wishes ?? [];

  /** Assignee name only while the row's `assigned_to_id` still matches; otherwise null, so the confirm uses generic wording. */
  const assigneeNameFor = (wishId: number, assigneeId: number): string | null => {
    const row = wishes.find((w) => w.id === wishId);
    return row != null && row.assigned_to_id === assigneeId ? (row.assigned_to_name ?? null) : null;
  };

  /** How many of `wishIds` hold an assignee other than `targetId` — the count that would be overwritten (or cleared, for target 0). */
  const overwritingAssignees = (wishIds: number[], targetId: number): number => {
    const ids = new Set(wishIds);
    return wishes.filter((w) => ids.has(w.id) && w.assigned_to_id != null && w.assigned_to_id !== targetId).length;
  };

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

  const resetPage = () => {
    pagination.goToPage(1);
  };

  if (listLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackLink to={ROUTES.DASHBOARD} label="Dashboard" />} />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-violet-950">Manage Wishes</h2>
            {offersShowAllWishes && (
              <Button
                variant="success-soft"
                type="button"
                onClick={handleShowAllWishes}
                title="Reset every filter to its default and include sponsored families too — your sort and table settings are kept"
              >
                Show all wishes
              </Button>
            )}
          </div>

          {/* Filters + view controls */}
          <TableToolbar
            clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
            actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminWishes" />}
          >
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

            <FilterField label="Assigned to">
              <FilterSelect
                ariaLabel="Assigned to filter"
                value={view.assignedTo != null ? String(view.assignedTo) : ""}
                onChange={(value) => {
                  setView((v) => ({ ...v, assignedTo: value ? parseInt(value, 10) : null }));
                  resetPage();
                }}
                options={[
                  { value: "", label: "All assignees" },
                  { value: "0", label: "Unassigned" },
                  ...users.map((u) => ({ value: String(u.id), label: u.display_name })),
                ]}
              />
            </FilterField>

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

            <FilterField label="Received">
              <FilterSelect
                ariaLabel="Received filter"
                value={view.received}
                onChange={(received) => {
                  setView((v) => ({ ...v, received }));
                  resetPage();
                }}
                options={RECEIVED_FILTERS}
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

            <FilterField label="Family approval">
              <FilterSelect
                ariaLabel="Family approval filter"
                value={view.approvalStatus}
                onChange={(approvalStatus) => {
                  setView((v) => ({ ...v, approvalStatus }));
                  resetPage();
                }}
                options={WISH_APPROVAL_STATUS_FILTERS}
              />
            </FilterField>

            <FilterField label="Cash-only families">
              <FilterSelect
                ariaLabel="Cash only filter"
                value={view.cashOnly}
                onChange={(cashOnly) => {
                  setView((v) => ({ ...v, cashOnly }));
                  resetPage();
                }}
                options={CASH_ONLY_FILTERS}
              />
            </FilterField>

            <FilterField label="Sponsorship">
              <FilterSelect
                ariaLabel="Sponsorship filter"
                value={view.sponsoredBy}
                onChange={(sponsoredBy) => {
                  setView((v) => ({ ...v, sponsoredBy, sponsorshipType: sponsorshipTypeSelectable(sponsoredBy) ? v.sponsorshipType : "" }));
                  resetPage();
                }}
                options={sponsoredByOptions}
              />
            </FilterField>

            <FilterField label="Sponsorship type">
              <FilterSelect
                ariaLabel="Sponsorship type filter"
                value={view.sponsorshipType}
                onChange={(sponsorshipType) => {
                  setView((v) => ({ ...v, sponsorshipType }));
                  resetPage();
                }}
                options={SPONSORSHIP_TYPE_FILTERS}
                disabled={!sponsorshipTypeSelectable(view.sponsoredBy)}
                disabledTitle={'Pick a "Sponsorship" filter first'}
              />
            </FilterField>
          </TableToolbar>

          {/* Bulk actions */}
          <BulkActionsBar count={selectedIds.size} onClear={() => setSelectedIds(new Set())}>
            <Button onClick={() => setBatchAssignOpen(true)} disabled={selectedIds.size === 0 || batchAssignMut.isPending}>
              Batch assign ({selectedIds.size})
            </Button>
            <Button
              variant="secondary"
              onClick={() => setBatchMarkOpen(true)}
              disabled={selectedIds.size === 0 || batchMarkPurchasedMut.isPending}
            >
              Mark purchased ({selectedIds.size})
            </Button>
            <Button
              variant="secondary"
              onClick={() => navigate(route.adminWishesWishCards(Array.from(selectedIds)))}
              disabled={selectedIds.size === 0}
            >
              Print wish cards ({selectedIds.size})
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
              onClick={() => batchUnmarkPrintedMut.mutate(Array.from(selectedIds))}
              disabled={selectedIds.size === 0 || batchUnmarkPrintedMut.isPending}
            >
              Mark unprinted ({selectedIds.size})
            </Button>
          </BulkActionsBar>

          {/* Table */}
          {wishes.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-gray-400">No wishes found.</p>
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
                    <ColumnHeader
                      label={defByKey[key]?.label ?? key}
                      field={searchFieldFor(key)}
                      searchKind={WISH_COLUMN_SEARCH[key]}
                      sortField={view.sortField}
                      columnSearch={view.columnSearch}
                      onSort={handleSortClick}
                      onSearchChange={updateColumnSearch}
                    />
                  </DraggableTh>
                ))}
                <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
                  Actions
                </ResizeTh>
              </TableHead>
              <TableBody>
                {wishes.map((w) => {
                  const wishCells: Record<string, React.ReactNode> = {
                    display_id: (
                      <Td className="font-mono text-xs">
                        <DisplayId displayId={w.display_id} familyId={w.family_id} />
                      </Td>
                    ),
                    // The raw database key, de-emphasized next to the display ID
                    id: <Td className="font-mono text-xs text-gray-500">{w.id}</Td>,
                    person_given_name: (
                      <Td>
                        {w.person_given_name == null ? (
                          <span className="font-medium">Family</span>
                        ) : (
                          <Link to={route.adminFamilyPeople(w.family_id)} className="text-btn-start hover:underline">
                            {w.person_given_name}
                          </Link>
                        )}
                      </Td>
                    ),
                    person_role: <Td>{w.person_role ? personRoleLabel(w.person_role) : "—"}</Td>,
                    person_age: <Td>{w.person_age ?? "—"}</Td>,
                    person_note: <Td className="text-xs">{w.person_note || "—"}</Td>,
                    family_name: (
                      <Td>
                        <Link to={route.adminFamilyPeople(w.family_id)} className="text-btn-start hover:underline">
                          {w.family_name ?? `Family #${w.family_id}`}
                        </Link>
                      </Td>
                    ),
                    family_contact_name: <Td>{w.family_contact_name ?? "—"}</Td>,
                    family_phone_number: <Td>{w.family_phone_number ?? "—"}</Td>,
                    family_address: <Td>{w.family_address ?? "—"}</Td>,
                    family_verification_status: (
                      <Td>{w.family_verification_status ? <ApprovalBadge status={w.family_verification_status} /> : "—"}</Td>
                    ),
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
                    family_sponsored: (
                      <Td>
                        {w.family_sponsored ? (
                          <Link
                            to={route.donorClaimDetail(w.family_sponsored.claim_id)}
                            title={`${commitmentKind(w.family_sponsored.commitment_type)}-sponsored — view sponsorship`}
                            className="hover:underline"
                          >
                            <CommitmentIcon commitmentType={w.family_sponsored.commitment_type} />
                          </Link>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </Td>
                    ),
                    family_wish_approval_status: (
                      <Td>{w.family_wish_approval_status ? <WishApprovalBadge status={w.family_wish_approval_status} /> : "—"}</Td>
                    ),
                    referrer_name: <Td>{w.referrer_name ?? "—"}</Td>,
                    referrer_phone_number: <Td>{w.referrer_phone_number ?? "—"}</Td>,
                    referrer_pickup_window: (
                      <Td className="text-xs">
                        {w.referrer_pickup_window ? new Date(w.referrer_pickup_window).toLocaleDateString() : "—"}
                      </Td>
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
                    created_at: <Td className="text-xs text-gray-500">{formatDateTime(w.created_at)}</Td>,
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
                    purchased_where: <Td className="text-xs">{w.purchased_where || "—"}</Td>,
                    received_at: <Td className="text-xs text-gray-500">{w.received_at ? formatDay(w.received_at) : "—"}</Td>,
                    purchaser_note: <Td className="text-xs">{w.purchaser_note || "—"}</Td>,
                  };
                  // Grouped/ascending display-ID layouts put the family wish first in its block
                  const groupedLayout = view.sortField === "" || view.sortField === "display_id";
                  const isFamilyStart = groupedLayout && w.type === "family";
                  const rowClasses = [
                    isFamilyStart ? "border-t-2 border-t-gray-800" : undefined,
                    w.received_at != null ? "bg-green-50" : undefined,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <React.Fragment key={w.id}>
                      <Tr key={w.id} className={rowClasses || undefined}>
                        <Td bare>
                          <Checkbox
                            checked={selectedIds.has(w.id)}
                            onChange={() => toggleSelect(w.id)}
                            aria-label={`Select wish for ${w.person_given_name ?? "Family"}`}
                          />
                        </Td>
                        {displayColumns.map((key) => (
                          <Fragment key={key}>{wishCells[key]}</Fragment>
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
                                {
                                  label: "Print wish card",
                                  variant: "secondary" as const,
                                  onClick: () => navigate(route.adminWishesWishCards([w.id])),
                                },
                                w.printed_at == null
                                  ? {
                                      label: "Mark printed",
                                      variant: "secondary" as const,
                                      onClick: () => markPrintedMut.mutate(w.id),
                                      disabled: markPrintedMut.isPending,
                                    }
                                  : {
                                      label: "Mark unprinted",
                                      variant: "secondary" as const,
                                      onClick: () => unmarkPrintedMut.mutate(w.id),
                                      disabled: unmarkPrintedMut.isPending,
                                    },
                                {
                                  label: "Assign…",
                                  variant: "secondary" as const,
                                  onClick: () => {
                                    setSelectedIds(new Set([w.id]));
                                    setBatchAssignOpen(true);
                                  },
                                  disabled: batchAssignMut.isPending,
                                },
                                ...(w.assigned_to_id != null
                                  ? [
                                      {
                                        label: "Unassign",
                                        variant: "secondary" as const,
                                        onClick: () => setPendingUnassign({ wishId: w.id, assigneeName: w.assigned_to_name ?? null }),
                                        disabled: batchAssignMut.isPending || editingId != null,
                                      },
                                    ]
                                  : []),
                              ]}
                              disabled={updateMut.isPending}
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
                                <WishEditForm
                                  wish={detail}
                                  users={users}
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

          {/* Mark-purchased dialog — opens immediately; shows a spinner while
            the detail loads and an error (with retry) if the fetch fails */}
          <MarkPurchasedDialog
            open={markPurchasedId !== null}
            wish={markWishQuery.data ?? null}
            error={markWishQuery.isError && !markWishQuery.isFetching ? markWishQuery.error : undefined}
            onRetry={() => markWishQuery.refetch()}
            onSubmit={(data) => {
              if (markPurchasedId == null) return;
              // Same rule as the edit gate: the freshly-fetched detail decides
              // whether a takeover is owed; the row only lends its name.
              const assigneeId = markWishQuery.data?.assigned_to_id ?? null;
              if (user && assigneeId != null && assigneeId !== user.id) {
                setPendingSelfAssign({
                  wishId: markPurchasedId,
                  assigneeId,
                  assigneeName: assigneeNameFor(markPurchasedId, assigneeId),
                  data,
                });
                return;
              }
              // Unassigned is claimed outright by the backend — nobody to ask
              markPurchasedMut.mutate({ id: markPurchasedId, data, prevAssigneeId: assigneeId });
            }}
            onCancel={() => setMarkPurchasedId(null)}
            loading={markPurchasedMut.isPending}
          />

          {/* Takeover offer — rendered after the purchase dialog: both overlays
            are `fixed inset-0 z-50`, so the later sibling stacks on top. */}
          <ConfirmDialog
            open={pendingSelfAssign !== null}
            title="Assign this wish to yourself?"
            description={
              pendingSelfAssign !== null
                ? pendingSelfAssign.assigneeName != null
                  ? `It's assigned to ${pendingSelfAssign.assigneeName}. Reassign it to yourself so the purchase is on your record?`
                  : "It's assigned to someone else. Reassign it to yourself so the purchase is on your record?"
                : undefined
            }
            confirmLabel="Yes, assign to me"
            cancelLabel={pendingSelfAssign?.assigneeName != null ? `Leave it with ${pendingSelfAssign.assigneeName}` : "Leave it assigned"}
            loadingLabel="Marking…"
            confirmVariant="warning-soft"
            loading={markPurchasedMut.isPending}
            onDismiss={() => setPendingSelfAssign(null)}
            onConfirm={() => {
              if (pendingSelfAssign != null) {
                markPurchasedMut.mutate({
                  id: pendingSelfAssign.wishId,
                  data: { ...pendingSelfAssign.data, assign_to_self: true },
                  prevAssigneeId: pendingSelfAssign.assigneeId,
                });
              }
            }}
            onCancel={() => {
              if (pendingSelfAssign != null) {
                markPurchasedMut.mutate({
                  id: pendingSelfAssign.wishId,
                  data: pendingSelfAssign.data,
                  prevAssigneeId: pendingSelfAssign.assigneeId,
                });
              }
            }}
          />

          {/* Batch mark-received dialog — bulk bar */}
          <BatchMarkReceivedDialog
            open={batchMarkReceivedOpen}
            wishIds={Array.from(selectedIds)}
            onSubmit={(data) => batchMarkReceivedMut.mutate(data)}
            onCancel={() => setBatchMarkReceivedOpen(false)}
            loading={batchMarkReceivedMut.isPending}
          />

          {/* Batch mark-purchased dialog — bulk bar */}
          <BatchMarkPurchasedDialog
            open={batchMarkOpen}
            wishIds={Array.from(selectedIds)}
            receivedDateCount={wishes.filter((w) => selectedIds.has(w.id) && w.received_at != null).length}
            onSubmit={(data) => {
              // Only wishes someone else holds need asking — unassigned ones are claimed outright
              const takeoverCount =
                user == null
                  ? 0
                  : wishes.filter((w) => selectedIds.has(w.id) && w.assigned_to_id != null && w.assigned_to_id !== user.id).length;
              if (takeoverCount > 0) {
                setPendingBatchSelfAssign({ wishIds: Array.from(selectedIds), takeoverCount, data });
                return;
              }
              batchMarkPurchasedMut.mutate(data);
            }}
            onCancel={() => setBatchMarkOpen(false)}
            loading={batchMarkPurchasedMut.isPending}
          />

          {/* Batch takeover offer — same shape as the single one. Rendered after
            the batch dialog (and its inner confirm) so it stacks on top. */}
          <ConfirmDialog
            open={pendingBatchSelfAssign !== null}
            title="Assign these wishes to yourself?"
            description={
              pendingBatchSelfAssign != null
                ? `${pendingBatchSelfAssign.takeoverCount} of the ${pendingBatchSelfAssign.wishIds.length} selected wish${
                    pendingBatchSelfAssign.wishIds.length > 1 ? "es" : ""
                  } ${pendingBatchSelfAssign.takeoverCount === 1 ? "is" : "are"} assigned to someone else. Hand ${
                    pendingBatchSelfAssign.takeoverCount === 1 ? "it" : "them"
                  } to yourself so the purchase${pendingBatchSelfAssign.takeoverCount === 1 ? "" : "s"} ${
                    pendingBatchSelfAssign.takeoverCount === 1 ? "is" : "are"
                  } on your record?`
                : undefined
            }
            confirmLabel="Yes, assign to me"
            cancelLabel={pendingBatchSelfAssign?.takeoverCount === 1 ? "Leave it with its assignee" : "Leave them with their assignees"}
            loadingLabel="Marking…"
            confirmVariant="warning-soft"
            loading={batchMarkPurchasedMut.isPending}
            onDismiss={() => setPendingBatchSelfAssign(null)}
            onConfirm={() => {
              if (pendingBatchSelfAssign != null) {
                batchMarkPurchasedMut.mutate({ ...pendingBatchSelfAssign.data, assign_to_self: true });
              }
            }}
            onCancel={() => {
              if (pendingBatchSelfAssign != null) {
                batchMarkPurchasedMut.mutate(pendingBatchSelfAssign.data);
              }
            }}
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

          {/* Overwrite-assignment confirm gates — every path that would
            replace or clear an existing assignee confirms first. Non-
            destructive overwrites confirm in amber (warning-soft); clearing
            an assignee keeps the danger styling. */}
          <ConfirmDialog
            open={pendingUnassign != null}
            title="Unassign this wish?"
            description={
              pendingUnassign != null
                ? `It's assigned to ${pendingUnassign.assigneeName ?? "someone"}. Unassigning clears the assignee.`
                : undefined
            }
            confirmLabel="Yes, unassign"
            loadingLabel="Unassigning…"
            loading={batchAssignMut.isPending}
            onConfirm={() => {
              // 0 is the backend's clear-FK sentinel — the batch endpoint unassigns
              if (pendingUnassign != null) batchAssignMut.mutate({ wish_ids: [pendingUnassign.wishId], assigned_to_id: 0 });
            }}
            onCancel={() => setPendingUnassign(null)}
          />

          <ConfirmDialog
            open={pendingEditAssign != null}
            title={pendingEditAssign?.payload.assigned_to_id ? "Re-assign this wish?" : "Clear this wish's assignee?"}
            description={
              pendingEditAssign != null && editingId != null
                ? `It's assigned to ${pendingEditAssign.assigneeName ?? "someone else"}. Saving will ${
                    pendingEditAssign.payload.assigned_to_id
                      ? `assign it to ${users.find((u) => u.id === pendingEditAssign.payload.assigned_to_id)?.display_name ?? "another user"}.`
                      : "clear the assignee."
                  }`
                : undefined
            }
            confirmLabel="Yes, save"
            loadingLabel="Saving…"
            loading={updateMut.isPending}
            confirmVariant={pendingEditAssign?.payload.assigned_to_id ? "warning-soft" : "danger"}
            onConfirm={() => {
              // mutateAsync (not the CRUD manager's mutate) so the gate closes only on success
              if (pendingEditAssign != null && editingId != null) {
                updateMut
                  .mutateAsync({ id: editingId, data: pendingEditAssign.payload })
                  .then(() => setPendingEditAssign(null))
                  .catch(() => {});
              }
            }}
            onCancel={() => setPendingEditAssign(null)}
          />

          {/* Batch-assign dialog */}
          <BatchAssignDialog
            open={batchAssignOpen}
            label="Assign to"
            count={selectedIds.size}
            itemOne="wish"
            itemMany="wishes"
            options={users.map((u) => ({ id: u.id, label: u.display_name }))}
            optionsLoading={usersLoading}
            unassignLabel="Unassigned"
            onSubmit={(userId) => {
              const payload: WishBatchAssign = { wish_ids: Array.from(selectedIds), assigned_to_id: userId };
              // Snapshot the count so the dialog wording can't drift if the list refetches
              const overwriteCount = overwritingAssignees(payload.wish_ids, payload.assigned_to_id);
              if (overwriteCount > 0) {
                setPendingAssign({ payload, overwriteCount });
                return;
              }
              batchAssignMut.mutate(payload);
            }}
            onCancel={() => setBatchAssignOpen(false)}
            loading={batchAssignMut.isPending}
          />

          {/* Batch-assign overwrite confirm — must render AFTER the batch
            dialog above: both are `fixed inset-0 z-50`, so the later sibling
            wins stacking, and rendering it first would bury the confirm under
            the batch dialog's backdrop where clicks can't reach it. Stays open
            (spinner) while the mutation runs; the mutation's onSuccess closes
            it, an error leaves it open for retry/cancel. */}
          <ConfirmDialog
            open={pendingAssign != null}
            title="Some of these wishes are already assigned"
            description={
              pendingAssign != null
                ? `${pendingAssign.overwriteCount} of ${pendingAssign.payload.wish_ids.length} selected wish${
                    pendingAssign.payload.wish_ids.length > 1 ? "es" : ""
                  } ${pendingAssign.overwriteCount === 1 ? "is" : "are"} ${
                    pendingAssign.payload.assigned_to_id === 0
                      ? "assigned and will be unassigned."
                      : "assigned to someone else and will be re-assigned."
                  }`
                : undefined
            }
            confirmLabel={pendingAssign?.payload.assigned_to_id === 0 ? "Yes, unassign" : "Yes, assign"}
            loadingLabel={pendingAssign?.payload.assigned_to_id === 0 ? "Unassigning…" : "Assigning…"}
            loading={batchAssignMut.isPending}
            confirmVariant={pendingAssign?.payload.assigned_to_id === 0 ? "danger" : "warning-soft"}
            onConfirm={() => {
              if (pendingAssign != null) batchAssignMut.mutate(pendingAssign.payload);
            }}
            onCancel={() => setPendingAssign(null)}
          />

          {/* Errors */}
          <MutationErrors
            mutations={[
              updateMut,
              markPurchasedMut,
              unmarkMut,
              batchMarkPurchasedMut,
              batchAssignMut,
              batchMarkReceivedMut,
              markPrintedMut,
              unmarkPrintedMut,
              batchUnmarkPrintedMut,
            ]}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* WishEditForm — inline edit form for wish fields                     */
/* ------------------------------------------------------------------ */

interface WishEditFormProps {
  wish: WishDetail;
  users: UserDropdownItem[];
  onSave: (data: WishFormState) => void;
  onCancel: () => void;
  loading: boolean;
}

/** Internal form state — mirrors the wish detail fields. */
interface WishFormState {
  type: WishType;
  description: string;
  size: string;
  color: string;
  assigned_to_id: number | null;
  purchased_where: string;
  received_at: string;
  purchaser_note: string;
}

function WishEditForm({ wish, users, onSave, onCancel, loading }: WishEditFormProps) {
  const [form, setForm] = useState<WishFormState>(() => ({
    type: wish.type,
    description: wish.description,
    size: wish.size ?? "",
    color: wish.color ?? "",
    assigned_to_id: wish.assigned_to_id,
    purchased_where: wish.purchased_where ?? "",
    received_at: wish.received_at ?? "",
    purchaser_note: wish.purchaser_note ?? "",
  }));

  useEffect(() => {
    setForm({
      type: wish.type,
      description: wish.description,
      size: wish.size ?? "",
      color: wish.color ?? "",
      assigned_to_id: wish.assigned_to_id,
      purchased_where: wish.purchased_where ?? "",
      received_at: wish.received_at ?? "",
      purchaser_note: wish.purchaser_note ?? "",
    });
  }, [wish]);

  const update = (key: string, val: unknown) => setForm((p) => ({ ...p, [key]: val }));

  return (
    <Card className="mb-6 border border-gray-200">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">Edit Wish</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(form);
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField
            label="Description"
            className="sm:col-span-2 lg:col-span-2"
            fieldProps={{
              value: form.description,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("description", e.target.value),
              required: true,
              maxLength: 100,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Type"
            className="max-w-[10rem]"
            fieldProps={{
              value: form.type,
              disabled: true,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Size"
            className="max-w-xs"
            fieldProps={{
              value: form.size,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("size", e.target.value),
              maxLength: 20,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Color"
            className="max-w-xs"
            fieldProps={{
              value: form.color,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("color", e.target.value),
              maxLength: 20,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Assigned To"
            as="select"
            fieldProps={{
              value: form.assigned_to_id ?? "",
              onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                update("assigned_to_id", e.target.value ? parseInt(e.target.value, 10) : null),
            }}
          >
            <option value="">Unassigned</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name}
              </option>
            ))}
          </FormField>

          <FormField
            label="Purchased Where"
            className="sm:col-span-2 lg:col-span-2"
            fieldProps={{
              value: form.purchased_where,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("purchased_where", e.target.value),
              maxLength: 200,
              autoComplete: "off",
            }}
          />
          <DateField
            className="max-w-[16rem]"
            label="Received At"
            isOptional
            value={form.received_at}
            onChange={(val) => update("received_at", val)}
          />

          <FormField
            label="Purchaser Note"
            labelSuffix="(optional)"
            as="textarea"
            className="sm:col-span-2 lg:col-span-3"
            fieldProps={{
              value: form.purchaser_note,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("purchaser_note", e.target.value),
              maxLength: 400,
              rows: 3,
              autoComplete: "off",
            }}
          />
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

/* ------------------------------------------------------------------ */
/* Per-column search                                                   */
/* ------------------------------------------------------------------ */

/** Column key → input kind; keys absent from the map get no search input. Date columns send `<field>_from` / `<field>_to`. */
const WISH_COLUMN_SEARCH: Record<string, "text" | "date"> = {
  person_given_name: "text",
  person_role: "text",
  person_age: "text",
  person_note: "text",
  family_name: "text",
  family_contact_name: "text",
  family_phone_number: "text",
  family_address: "text",
  family_verification_status: "text",
  family_bio: "text",
  family_referrer_notes: "text",
  referrer_name: "text",
  referrer_phone_number: "text",
  referrer_pickup_window: "date",
  description: "text",
  size: "text",
  color: "text",
  display_id: "text",
  assigned_to: "text",
  purchased_at: "date",
  created_at: "date",
  purchased_where: "text",
  received_at: "date",
  printed_at: "date",
  purchaser_note: "text",
};

/** List-param field for a column key (assigned_to → assigned_to_name). */
function searchFieldFor(key: string): string {
  return key === "assigned_to" ? "assigned_to_name" : key;
}
