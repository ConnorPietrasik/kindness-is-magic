/** Admin — Manage Families */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AdminEmailComposer } from "../components/AdminEmailComposer";
import { BatchAssignDialog } from "../components/BatchAssignDialog";
import { BatchDeliveryMethodDialog } from "../components/BatchDeliveryMethodDialog";
import { BatchDeliveryScheduleDialog } from "../components/BatchDeliveryScheduleDialog";
import { BatchHandedOffDialog } from "../components/BatchHandedOffDialog";
import { BulkActionsBar } from "../components/BulkActionsBar";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";
import { ColumnHeader } from "../components/ColumnHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CrudTabs } from "../components/CrudTabs";
import { DraggableTh } from "../components/DraggableTh";
import { defaultFamilyForm } from "../components/defaults";
import { FamilyForm } from "../components/FamilyForm";
import { FamilyTableRow } from "../components/FamilyTableRow";
import { FilterInput } from "../components/FilterInput";
import { FilterSelect } from "../components/FilterSelect";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HandedOffDialog } from "../components/HandedOffDialog";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Pagination } from "../components/Pagination";
import { ResizeTh } from "../components/ResizeTh";
import { PageSpinner, Spinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { FilterField, FilterGroup, FilterHint, TableToolbar, ViewControls } from "../components/TableToolbar";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useCrudManager } from "../hooks/useCrudManager";
import { useCrudTabs } from "../hooks/useCrudTabs";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { useDeliveryUsers } from "../hooks/useDeliveryUsers";
import { useReferrersDropdown } from "../hooks/useDropdowns";
import { getPaginationInfo, usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { useTableWidth } from "../hooks/useTableWidth";
import { useWishLockActions } from "../hooks/useWishLockActions";
import {
  adminBatchAssignFamilyDelivery,
  adminBatchSetFamilyDeliveryMethod,
  adminBatchSetFamilyDeliverySchedule,
  adminBatchSetFamilyHandedOff,
  adminCreateFamily,
  adminDeleteFamily,
  adminGetFamily,
  adminListDeletedFamilies,
  adminListFamilies,
  adminRestoreFamily,
  adminUpdateFamily,
} from "../lib/api";
import { DELIVERY_METHODS, DELIVERY_TIMES } from "../lib/constants";
import {
  adminDeletedFamilies,
  adminDeletedPeople,
  adminDeletedReferrerFamiliesAll,
  adminDeletedUsers,
  adminDeliverySlips,
  adminFamilies,
  adminFamiliesDropdown,
  adminPackingSlips,
  adminPeople,
  adminReferrerFamiliesAll,
  adminReferrers,
  adminReviewQueue,
  adminUsers,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import { route } from "../lib/routes";
import {
  deliveryMethodLabel,
  deliveryTimeLabel,
  getApprovalStatusRowClass,
  normalizeUpdatePayload,
  parseNonNegativeInt,
  sanitizeNonNegativeInt,
} from "../lib/utils";
import type {
  AdminFamiliesListParams,
  DeliveryMethod,
  FamilyBatchAssignDelivery,
  FamilyBatchSetDeliveryMethod,
  FamilyBatchSetDeliverySchedule,
  FamilyBatchSetHandedOff,
  FamilyDetail,
  FamilyPayload,
  FilterSelectOption,
} from "../types";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 230 };
/** Not registered with `useColumnWidths` — the column has no resize handle. */
const SELECTION_COLUMN_WIDTH = 34;

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

interface AdminFamiliesView {
  search: string;
  searchName: string;
  searchContact: string;
  searchPhone: string;
  searchAddress: string;
  searchWish: string;
  searchDisplayId: string;
  minPersonCount: string;
  maxPersonCount: string;
  verificationStatus: string;
  approvalStatus: string;
  cashOnly: string;
  deliveryMethod: string;
  deliveryPerson: string;
  deliveryDateFrom: string;
  deliveryDateTo: string;
  deliveryTime: string;
  handedOff: string;
  handedOffFrom: string;
  handedOffTo: string;
  sortField: string | null;
  newestFirst: boolean;
}

const DEFAULT_VIEW: AdminFamiliesView = {
  search: "",
  searchName: "",
  searchContact: "",
  searchPhone: "",
  searchAddress: "",
  searchWish: "",
  searchDisplayId: "",
  minPersonCount: "",
  maxPersonCount: "",
  verificationStatus: "",
  approvalStatus: "",
  cashOnly: "",
  deliveryMethod: "",
  deliveryPerson: "",
  deliveryDateFrom: "",
  deliveryDateTo: "",
  deliveryTime: "",
  handedOff: "",
  handedOffFrom: "",
  handedOffTo: "",
  sortField: null,
  newestFirst: false,
};

const VERIFICATION_STATUSES = ["pending", "verified", "rejected"] as const;
const APPROVAL_STATUSES = ["entering_wishes", "waiting_referrer", "waiting_admin", "fully_approved"] as const;
const VERIFICATION_STATUS_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
];
const APPROVAL_STATUS_FILTERS: FilterSelectOption[] = [
  // The caption above the select already says "Wish approval"
  { value: "", label: "All statuses" },
  { value: "entering_wishes", label: "Entering wishes" },
  { value: "waiting_referrer", label: "Waiting referrer" },
  { value: "waiting_admin", label: "Waiting admin" },
  { value: "fully_approved", label: "Fully approved" },
];
// Stored as "" | "true" | "false" — mapped to the boolean query param on the request
const CASH_ONLY_STATUSES = ["", "true", "false"] as const;
const CASH_ONLY_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All" },
  { value: "true", label: "Cash only" },
  { value: "false", label: "Not cash only" },
];
const DELIVERY_METHOD_VALUES = ["", ...DELIVERY_METHODS, "unset"] as const;
const DELIVERY_METHOD_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All" },
  ...DELIVERY_METHODS.map((method) => ({ value: method, label: deliveryMethodLabel(method) })),
  { value: "unset", label: "Unset" },
];
const DELIVERY_TIME_VALUES = ["", ...DELIVERY_TIMES, "unset"] as const;
const DELIVERY_TIME_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All" },
  ...DELIVERY_TIMES.map((time) => ({ value: time, label: deliveryTimeLabel(time) })),
  { value: "unset", label: "Unset" },
];
// Stored as "" | "true" | "false" — mapped to the boolean query param on the request
const HANDED_OFF_STATUSES = ["", "true", "false"] as const;
const HANDED_OFF_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All" },
  { value: "true", label: "Handed off" },
  { value: "false", label: "Not handed off" },
];
const SORT_FIELDS = [
  "person_count",
  "-person_count",
  "display_id",
  "-display_id",
  "delivery_method",
  "-delivery_method",
  "delivery_user_name",
  "-delivery_user_name",
  "delivery_date",
  "-delivery_date",
  "delivery_time",
  "-delivery_time",
  "handed_off_at",
  "-handed_off_at",
  "address",
  "-address",
] as const;

/** Delivery-person filter selections that name a person — everything else is a token ("" / "assigned" / "unassigned"). */
function isDeliveryPersonIdValue(value: string): boolean {
  return /^\d+$/.test(value);
}

/** Real calendar date in YYYY-MM-DD form — shape alone would let "2026-02-30" through to a 422. */
function isDateString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return (
    parsed.getUTCFullYear() === Number(match[1]) &&
    parsed.getUTCMonth() === Number(match[2]) - 1 &&
    parsed.getUTCDate() === Number(match[3])
  );
}

function sanitizeView(raw: unknown): Partial<AdminFamiliesView> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  return {
    search: str(r.search),
    searchName: str(r.searchName),
    searchContact: str(r.searchContact),
    searchPhone: str(r.searchPhone),
    searchAddress: str(r.searchAddress),
    searchWish: str(r.searchWish),
    searchDisplayId: str(r.searchDisplayId),
    minPersonCount: sanitizeNonNegativeInt(r.minPersonCount),
    maxPersonCount: sanitizeNonNegativeInt(r.maxPersonCount),
    verificationStatus: (VERIFICATION_STATUSES as readonly string[]).includes(r.verificationStatus as string)
      ? (r.verificationStatus as string)
      : undefined,
    approvalStatus: (APPROVAL_STATUSES as readonly string[]).includes(r.approvalStatus as string)
      ? (r.approvalStatus as string)
      : undefined,
    cashOnly: (CASH_ONLY_STATUSES as readonly string[]).includes(r.cashOnly as string) ? (r.cashOnly as string) : undefined,
    deliveryMethod: (DELIVERY_METHOD_VALUES as readonly string[]).includes(r.deliveryMethod as string)
      ? (r.deliveryMethod as string)
      : undefined,
    deliveryPerson:
      r.deliveryPerson === "" ||
      r.deliveryPerson === "assigned" ||
      r.deliveryPerson === "unassigned" ||
      (typeof r.deliveryPerson === "string" && isDeliveryPersonIdValue(r.deliveryPerson))
        ? (r.deliveryPerson as string)
        : undefined,
    deliveryDateFrom: isDateString(r.deliveryDateFrom) ? r.deliveryDateFrom : undefined,
    deliveryDateTo: isDateString(r.deliveryDateTo) ? r.deliveryDateTo : undefined,
    deliveryTime: (DELIVERY_TIME_VALUES as readonly string[]).includes(r.deliveryTime as string) ? (r.deliveryTime as string) : undefined,
    handedOff: (HANDED_OFF_STATUSES as readonly string[]).includes(r.handedOff as string) ? (r.handedOff as string) : undefined,
    handedOffFrom: isDateString(r.handedOffFrom) ? r.handedOffFrom : undefined,
    handedOffTo: isDateString(r.handedOffTo) ? r.handedOffTo : undefined,
    sortField: (SORT_FIELDS as readonly string[]).includes(r.sortField as string) ? (r.sortField as string) : null,
    newestFirst: r.newestFirst === true,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminFamilies() {
  const navigate = useNavigate();
  const pagination = usePagination({ storageKey: "adminFamilies" });
  const { viewTab, isDeletedView, handleTabChange } = useCrudTabs({ pagination, storageKey: "adminFamilies" });
  const [view, setView] = usePersistentState(listViewKey("adminFamilies", "filters"), DEFAULT_VIEW, sanitizeView);
  const [restoreConfirm, setRestoreConfirm] = useState<number | null>(null);
  const [lockEditConfirm, setLockEditConfirm] = useState<boolean>(false);
  // Row whose "Send email" action was chosen (drives the page-level composer)
  const [sendEmailFamily, setSendEmailFamily] = useState<FamilyDetail | null>(null);
  const [handedOffTarget, setHandedOffTarget] = useState<FamilyDetail | null>(null);
  const pendingPayload = useRef<FamilyPayload | null>(null);
  // Active-tab row selection for the bulk delivery assignment
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchDeliveryOpen, setBatchDeliveryOpen] = useState(false);
  const [batchDeliveryMethodOpen, setBatchDeliveryMethodOpen] = useState(false);
  const [batchDeliveryScheduleOpen, setBatchDeliveryScheduleOpen] = useState(false);
  const [batchHandedOffOpen, setBatchHandedOffOpen] = useState(false);
  // Snapshot of a bulk assignment that would replace/clear an existing driver —
  // the mutation only fires after the admin confirms.
  const [pendingAssign, setPendingAssign] = useState<{ payload: FamilyBatchAssignDelivery; overwriteCount: number } | null>(null);
  // Same gate for a bulk delivery-method set that would replace/clear an existing method.
  const [pendingDeliveryMethod, setPendingDeliveryMethod] = useState<{
    payload: FamilyBatchSetDeliveryMethod;
    overwriteCount: number;
  } | null>(null);
  // Same gate for a bulk delivery-schedule set that would replace/clear an existing schedule.
  const [pendingDeliverySchedule, setPendingDeliverySchedule] = useState<{
    payload: FamilyBatchSetDeliverySchedule;
    overwriteCount: number;
  } | null>(null);
  // Same gate for a bulk handed-off set that would replace/clear an existing hand-off.
  const [pendingHandedOff, setPendingHandedOff] = useState<{
    payload: FamilyBatchSetHandedOff;
    overwriteCount: number;
  } | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminFamilies");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminFamilies", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminFamilies", STATIC_COLUMN_WIDTHS);
  const { widthClass, fitColumns } = useTableWidth("adminFamilies");

  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(view.search, 1000, () => pagination.goToPage(1));
  const debouncedSearchName = useDebouncedState(view.searchName, 1000, () => pagination.goToPage(1));
  const debouncedSearchContact = useDebouncedState(view.searchContact, 1000, () => pagination.goToPage(1));
  const debouncedSearchPhone = useDebouncedState(view.searchPhone, 1000, () => pagination.goToPage(1));
  const debouncedSearchAddress = useDebouncedState(view.searchAddress, 1000, () => pagination.goToPage(1));
  const debouncedSearchWish = useDebouncedState(view.searchWish, 1000, () => pagination.goToPage(1));
  const debouncedSearchDisplayId = useDebouncedState(view.searchDisplayId, 1000, () => pagination.goToPage(1));
  const debouncedMinPersonCount = useDebouncedState(view.minPersonCount, 1000, () => pagination.goToPage(1));
  const debouncedMaxPersonCount = useDebouncedState(view.maxPersonCount, 1000, () => pagination.goToPage(1));
  const debouncedDeliveryDateFrom = useDebouncedState(view.deliveryDateFrom, 1000, () => pagination.goToPage(1));
  const debouncedDeliveryDateTo = useDebouncedState(view.deliveryDateTo, 1000, () => pagination.goToPage(1));
  const debouncedHandedOffFrom = useDebouncedState(view.handedOffFrom, 1000, () => pagination.goToPage(1));
  const debouncedHandedOffTo = useDebouncedState(view.handedOffTo, 1000, () => pagination.goToPage(1));

  function handleSortClick(field: string) {
    setView((prev) => {
      if (prev.sortField === field) return { ...prev, newestFirst: false, sortField: `-${field}` };
      if (prev.sortField === `-${field}`) return { ...prev, newestFirst: false, sortField: null };
      return { ...prev, newestFirst: false, sortField: field };
    });
    pagination.goToPage(1);
  }

  function handleNewestToggle() {
    setView((prev) => ({ ...prev, newestFirst: !prev.newestFirst, sortField: null }));
    pagination.goToPage(1);
  }

  function handleClearView() {
    setView(DEFAULT_VIEW);
    handleTabChange("active"); // also resets pagination to page 1
    pagination.resetPage();
  }

  const isViewNonDefault =
    view.search !== "" ||
    view.searchName !== "" ||
    view.searchContact !== "" ||
    view.searchPhone !== "" ||
    view.searchAddress !== "" ||
    view.searchWish !== "" ||
    view.searchDisplayId !== "" ||
    view.minPersonCount !== "" ||
    view.maxPersonCount !== "" ||
    view.verificationStatus !== "" ||
    view.approvalStatus !== "" ||
    view.cashOnly !== "" ||
    view.deliveryMethod !== "" ||
    view.deliveryPerson !== "" ||
    view.deliveryDateFrom !== "" ||
    view.deliveryDateTo !== "" ||
    view.deliveryTime !== "" ||
    view.handedOff !== "" ||
    view.handedOffFrom !== "" ||
    view.handedOffTo !== "" ||
    view.sortField !== null ||
    view.newestFirst ||
    isDeletedView ||
    pagination.page !== pagination.defaultPage;

  const listParams = useMemo<AdminFamiliesListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      search_name: debouncedSearchName || undefined,
      search_contact: debouncedSearchContact || undefined,
      search_phone: debouncedSearchPhone || undefined,
      search_address: debouncedSearchAddress || undefined,
      search_wish: debouncedSearchWish || undefined,
      verification_status: view.verificationStatus || undefined,
      wish_approval_status: view.approvalStatus || undefined,
      min_person_count: parseNonNegativeInt(debouncedMinPersonCount),
      max_person_count: parseNonNegativeInt(debouncedMaxPersonCount),
      cash_only: view.cashOnly === "" ? undefined : view.cashOnly === "true",
      delivery_method: view.deliveryMethod || undefined,
      delivery_person: view.deliveryPerson || undefined,
      delivery_date_from: debouncedDeliveryDateFrom || undefined,
      delivery_date_to: debouncedDeliveryDateTo || undefined,
      delivery_time: view.deliveryTime || undefined,
      handed_off: view.handedOff === "" ? undefined : view.handedOff === "true",
      handed_off_at_from: debouncedHandedOffFrom || undefined,
      handed_off_at_to: debouncedHandedOffTo || undefined,
      sort: view.newestFirst
        ? "-created_at"
        : isDeletedView && (view.sortField === "display_id" || view.sortField === "-display_id")
          ? undefined
          : view.sortField || undefined,
      display_id: !isDeletedView && debouncedSearchDisplayId ? debouncedSearchDisplayId : undefined,
    }),
    [
      pagination.params,
      apiColumns,
      debouncedSearch,
      debouncedSearchName,
      debouncedSearchContact,
      debouncedSearchPhone,
      debouncedSearchAddress,
      debouncedSearchWish,
      debouncedMinPersonCount,
      debouncedMaxPersonCount,
      view.verificationStatus,
      view.approvalStatus,
      view.cashOnly,
      view.deliveryMethod,
      view.deliveryPerson,
      debouncedDeliveryDateFrom,
      debouncedDeliveryDateTo,
      view.deliveryTime,
      view.handedOff,
      debouncedHandedOffFrom,
      debouncedHandedOffTo,
      view.sortField,
      view.newestFirst,
      isDeletedView,
      debouncedSearchDisplayId,
    ]
  );

  // Selection belongs to the rows on screen, so it resets when they change.
  // `columns` is excluded: it decides which fields come back, not which rows.
  const rowSetKey = useMemo(() => JSON.stringify({ ...listParams, columns: undefined }), [listParams]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: rowSetKey tracks the fetched rows; selection must reset when they change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [rowSetKey]);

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
    rootKey: isDeletedView ? adminDeletedFamilies : adminFamilies,
    listFn: isDeletedView ? adminListDeletedFamilies : adminListFamilies,
    listParams,
    detailFn: adminGetFamily,
    createFn: isDeletedView ? undefined : adminCreateFamily,
    updateFn: isDeletedView ? undefined : adminUpdateFamily,
    deleteFn: isDeletedView ? undefined : adminDeleteFamily,
    restoreFn: adminRestoreFamily,
    invalidationKeys: [
      adminFamilies,
      adminDeletedFamilies,
      adminPeople,
      adminDeletedPeople,
      // Cascades to the family's user account(s); moves it in/out of the review queue.
      adminUsers,
      adminDeletedUsers,
      adminPackingSlips,
      adminDeliverySlips,
      adminWishes,
      adminWishCards,
      adminReviewQueue,
      adminFamiliesDropdown,
      // Also moves the family in/out of referrer-scoped lists and changes
      // referrer family counts.
      adminReferrerFamiliesAll,
      adminDeletedReferrerFamiliesAll,
      adminReferrers,
    ],
    entityName: "Family",
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(pageInfo.totalPages, pagination.page, pagination.goToPage);

  const handedOffMut = useMutation({
    mutationFn: ({ id, handed_off_at }: { id: number; handed_off_at: string }) => adminUpdateFamily(id, { handed_off_at }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminFamilies });
      void queryClient.invalidateQueries({ queryKey: adminDeletedFamilies });
      void queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      setHandedOffTarget(null);
      toast.success("Handed off saved");
    },
  });

  const { referrerMap, referrersLoading } = useReferrersDropdown();

  const { deliveryUserMap, deliveryUsersLoading, deliveryUsersError } = useDeliveryUsers();

  // Drop a saved person id once the dropdown loads if the person is gone
  // (a failed fetch is NOT evidence — keep the value; never drop the tokens).
  useEffect(() => {
    if (deliveryUsersLoading || deliveryUsersError) return;
    setView((prev) =>
      isDeliveryPersonIdValue(prev.deliveryPerson) && !(prev.deliveryPerson in deliveryUserMap) ? { ...prev, deliveryPerson: "" } : prev
    );
  }, [deliveryUserMap, deliveryUsersLoading, deliveryUsersError, setView]);

  const deliveryPersonFilters: FilterSelectOption[] = [
    { value: "", label: "All" },
    { value: "assigned", label: "Has a delivery person" },
    { value: "unassigned", label: "No delivery person" },
    ...Object.entries(deliveryUserMap).map(([id, name]) => ({ value: id, label: name })),
  ];
  // A failed fetch can't confirm a saved person id — render it explicitly so the select isn't blank.
  if (deliveryUsersError && isDeliveryPersonIdValue(view.deliveryPerson) && !(view.deliveryPerson in deliveryUserMap)) {
    deliveryPersonFilters.push({ value: view.deliveryPerson, label: "Delivery people unavailable" });
  }

  const { resetMut, fullyApproveMut, onResetLock, onFullyApprove, confirmDialogs } = useWishLockActions();

  function handleCreate(formData: FamilyPayload) {
    createMut?.mutate(formData);
  }

  function handleUpdate(formData: FamilyPayload) {
    if (!editingId) return;
    const payload = normalizeUpdatePayload(formData, detail as FamilyDetail) as FamilyPayload;
    if (detail?.wish_approval_status === "fully_approved") {
      pendingPayload.current = payload;
      setLockEditConfirm(true);
      return;
    }
    updateMut?.mutate({ id: editingId, data: payload });
  }

  function handleUpdateConfirmed() {
    setLockEditConfirm(false);
    if (editingId && pendingPayload.current) {
      updateMut?.mutate({ id: editingId, data: pendingPayload.current });
      pendingPayload.current = null;
    }
  }

  const families = listData?.families ?? [];

  function toggleSelect(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) =>
      families.length > 0 && families.every((f) => prev.has(f.id)) ? new Set<number>() : new Set(families.map((f) => f.id))
    );
  }

  /** How many of `familyIds` sit with a driver other than `targetId` — the count the bulk assign would overwrite (or clear, for target 0). */
  const overwritingAssignees = (familyIds: number[], targetId: number): number => {
    const ids = new Set(familyIds);
    return families.filter((f) => ids.has(f.id) && f.delivery_user_id != null && f.delivery_user_id !== targetId).length;
  };

  /** How many of `familyIds` already carry a delivery method other than `target` — the count the bulk set would overwrite (or clear, for target null). Unset families don't gate, like unassigned ones don't for delivery persons. */
  const overwritingDeliveryMethods = (familyIds: number[], target: DeliveryMethod | null): number => {
    const ids = new Set(familyIds);
    return families.filter((f) => ids.has(f.id) && f.delivery_method != null && f.delivery_method !== target).length;
  };

  /** How many of `familyIds` already carry a delivery schedule other than `target` — the count the bulk set would overwrite (or clear, for both-null target). Families with no schedule don't gate. */
  const overwritingDeliverySchedules = (familyIds: number[], target: FamilyBatchSetDeliverySchedule): number => {
    const ids = new Set(familyIds);
    return families.filter(
      (f) =>
        ids.has(f.id) &&
        (f.delivery_date != null || f.delivery_time != null) &&
        (f.delivery_date !== target.delivery_date || f.delivery_time !== target.delivery_time)
    ).length;
  };

  /** How many of `familyIds` already carry a handed-off time other than `target` — the count the bulk set would overwrite (or clear, for target null). Compared by instant, so the same time in a different representation doesn't gate. */
  const overwritingHandedOff = (familyIds: number[], target: string | null): number => {
    const ids = new Set(familyIds);
    return families.filter(
      (f) => ids.has(f.id) && f.handed_off_at != null && (target === null || Date.parse(f.handed_off_at) !== Date.parse(target))
    ).length;
  };

  // One request for the whole selection (0 unassigns); the slips page refetches with the list.
  const batchDeliveryMut = useMutation({
    mutationFn: (payload: FamilyBatchAssignDelivery) => adminBatchAssignFamilyDelivery(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      queryClient.invalidateQueries({ queryKey: adminDeletedFamilies });
      queryClient.invalidateQueries({ queryKey: adminDeliverySlips });
      queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      setSelectedIds(new Set());
      setBatchDeliveryOpen(false);
      setPendingAssign(null);
      const cleared = payload.delivery_user_id === 0;
      const count = data.assigned_count;
      toast.success(
        cleared
          ? `Delivery person cleared for ${count} famil${count > 1 ? "ies" : "y"}`
          : `${count} famil${count > 1 ? "ies" : "y"} assigned`
      );
    },
  });

  // One request for the whole selection (nulls clear each field); the slips page refetches with the list.
  const batchDeliveryScheduleMut = useMutation({
    mutationFn: (payload: FamilyBatchSetDeliverySchedule) => adminBatchSetFamilyDeliverySchedule(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      queryClient.invalidateQueries({ queryKey: adminDeliverySlips });
      setSelectedIds(new Set());
      setBatchDeliveryScheduleOpen(false);
      setPendingDeliverySchedule(null);
      const cleared = payload.delivery_date === null && payload.delivery_time === null;
      const count = data.updated_count;
      toast.success(
        cleared
          ? `Delivery schedule cleared for ${count} famil${count > 1 ? "ies" : "y"}`
          : `Delivery schedule set for ${count} famil${count > 1 ? "ies" : "y"}`
      );
    },
  });

  // One request for the whole selection (null clears); the slips page refetches with the list.
  const batchDeliveryMethodMut = useMutation({
    mutationFn: (payload: FamilyBatchSetDeliveryMethod) => adminBatchSetFamilyDeliveryMethod(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      queryClient.invalidateQueries({ queryKey: adminDeliverySlips });
      setSelectedIds(new Set());
      setBatchDeliveryMethodOpen(false);
      setPendingDeliveryMethod(null);
      const cleared = payload.delivery_method === null;
      const count = data.updated_count;
      toast.success(
        cleared
          ? `Delivery method cleared for ${count} famil${count > 1 ? "ies" : "y"}`
          : `Delivery method set for ${count} famil${count > 1 ? "ies" : "y"}`
      );
    },
  });

  // One request for the whole selection (null clears).
  const batchHandedOffMut = useMutation({
    mutationFn: (payload: FamilyBatchSetHandedOff) => adminBatchSetFamilyHandedOff(payload),
    onSuccess: (data, payload) => {
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      queryClient.invalidateQueries({ queryKey: adminDeletedFamilies });
      queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      setSelectedIds(new Set());
      setBatchHandedOffOpen(false);
      setPendingHandedOff(null);
      const cleared = payload.handed_off_at === null;
      const count = data.updated_count;
      toast.success(
        cleared
          ? `Handed-off time cleared for ${count} famil${count > 1 ? "ies" : "y"}`
          : `Handed off saved for ${count} famil${count > 1 ? "ies" : "y"}`
      );
    },
  });

  // The composer's prefill needs the row's fields, not just the id
  function handleSendEmail(id: number) {
    const fam = families.find((f) => f.id === id);
    if (fam) setSendEmailFamily(fam);
  }

  if (listLoading) return <PageSpinner />;

  const columnSearch = {
    display_id: view.searchDisplayId,
    family_name: view.searchName,
    family_wish: view.searchWish,
    contact_name: view.searchContact,
    phone_number: view.searchPhone,
    address: view.searchAddress,
    delivery_date_from: view.deliveryDateFrom,
    delivery_date_to: view.deliveryDateTo,
    handed_off_at_from: view.handedOffFrom,
    handed_off_at_to: view.handedOffTo,
  };
  const setColumnSearch = (key: string, value: string) => {
    if (key === "display_id") setView((v) => ({ ...v, searchDisplayId: value }));
    else if (key === "family_name") setView((v) => ({ ...v, searchName: value }));
    else if (key === "family_wish") setView((v) => ({ ...v, searchWish: value }));
    else if (key === "contact_name") setView((v) => ({ ...v, searchContact: value }));
    else if (key === "phone_number") setView((v) => ({ ...v, searchPhone: value }));
    else if (key === "address") setView((v) => ({ ...v, searchAddress: value }));
    else if (key === "delivery_date_from") setView((v) => ({ ...v, deliveryDateFrom: value }));
    else if (key === "delivery_date_to") setView((v) => ({ ...v, deliveryDateTo: value }));
    else if (key === "handed_off_at_from") setView((v) => ({ ...v, handedOffFrom: value }));
    else if (key === "handed_off_at_to") setView((v) => ({ ...v, handedOffTo: value }));
  };
  const familyHeaders: Record<string, React.ReactNode> = {
    display_id: isDeletedView ? (
      "ID"
    ) : (
      <ColumnHeader
        label="ID"
        field="display_id"
        searchKind="text"
        sortField={view.sortField ?? ""}
        columnSearch={columnSearch}
        onSort={handleSortClick}
        onSearchChange={setColumnSearch}
      />
    ),
    family_name: (
      <ColumnHeader
        label="Family Name"
        field="family_name"
        searchKind="text"
        sortable={false}
        columnSearch={columnSearch}
        onSearchChange={setColumnSearch}
      />
    ),
    family_wish: (
      <ColumnHeader
        label="Family Wish"
        field="family_wish"
        searchKind="text"
        sortable={false}
        columnSearch={columnSearch}
        onSearchChange={setColumnSearch}
      />
    ),
    bio: "Bio",
    contact_name: (
      <ColumnHeader
        label="Contact"
        field="contact_name"
        searchKind="text"
        sortable={false}
        columnSearch={columnSearch}
        onSearchChange={setColumnSearch}
      />
    ),
    referrer_id: "Referrer",
    delivery: (
      <ColumnHeader
        label="Delivery Person"
        field="delivery_user_name"
        sortField={view.sortField ?? ""}
        columnSearch={{}}
        onSort={handleSortClick}
        onSearchChange={() => {}}
      />
    ),
    delivery_method: (
      <ColumnHeader
        label="Delivery Method"
        field="delivery_method"
        sortField={view.sortField ?? ""}
        columnSearch={{}}
        onSort={handleSortClick}
        onSearchChange={() => {}}
      />
    ),
    delivery_date: (
      <ColumnHeader
        label="Delivery Date"
        field="delivery_date"
        searchKind="date"
        sortField={view.sortField ?? ""}
        columnSearch={columnSearch}
        onSort={handleSortClick}
        onSearchChange={setColumnSearch}
      />
    ),
    delivery_time: (
      <ColumnHeader
        label="Delivery Time"
        field="delivery_time"
        sortField={view.sortField ?? ""}
        columnSearch={{}}
        onSort={handleSortClick}
        onSearchChange={() => {}}
      />
    ),
    handed_off_at: (
      <ColumnHeader
        label="Handed Off"
        field="handed_off_at"
        searchKind="date"
        sortField={view.sortField ?? ""}
        columnSearch={columnSearch}
        onSort={handleSortClick}
        onSearchChange={setColumnSearch}
      />
    ),
    claim: "Sponsorship",
    cash_only: "Cash Only",
    referrer_notes: "Referrer Notes",
    phone_number: (
      <ColumnHeader
        label="Phone"
        field="phone_number"
        searchKind="text"
        sortable={false}
        columnSearch={columnSearch}
        onSearchChange={setColumnSearch}
      />
    ),
    address: (
      <ColumnHeader
        label="Address"
        field="address"
        searchKind="text"
        sortField={view.sortField ?? ""}
        columnSearch={columnSearch}
        onSort={handleSortClick}
        onSearchChange={setColumnSearch}
      />
    ),
    person_count: (
      <ColumnHeader
        label="Person Count"
        field="person_count"
        sortField={view.sortField ?? ""}
        columnSearch={{}}
        onSort={handleSortClick}
        onSearchChange={() => {}}
      />
    ),
    verification_status: "Verification",
    wish_approval_status: "Wish Approval",
    wish_review_requested_at: "Review Requested",
    wish_rejection_reason: "Rejection Reason",
  };
  const familyLabels: Record<string, string> = columnLabels(defs);

  // The checkbox column exists only on the active tab; everything that counts
  // cells follows it.
  const showSelection = !isDeletedView;
  const columnCount = displayColumns.length + 1 + (showSelection ? 1 : 0);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className={`mx-auto px-4 py-8 sm:px-6 ${widthClass}`}>
        <FitWidthProvider>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-violet-950">Manage Families</h2>
            {!isDeletedView && <Button onClick={openCreate}>+ Add family</Button>}
          </div>

          {/* Tabs */}
          <CrudTabs
            viewTab={viewTab}
            onChange={(tab) => {
              setSelectedIds(new Set());
              handleTabChange(tab);
            }}
          />

          {/* Filters + view controls (deleted tab: escape hatch above, no cluster) */}
          <TableToolbar
            clearView={{ isNonDefault: isViewNonDefault, onClear: handleClearView }}
            actions={
              isDeletedView ? undefined : (
                <ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminFamilies">
                  <Button
                    type="button"
                    variant={view.newestFirst ? "primary" : "secondary"}
                    aria-pressed={view.newestFirst}
                    onClick={handleNewestToggle}
                  >
                    Newest first
                  </Button>
                </ViewControls>
              )
            }
          >
            {!isDeletedView && (
              <>
                <FilterField label="Search families and people" className="min-w-56 flex-1">
                  <FilterInput
                    className="w-full"
                    placeholder="Search families and people…"
                    ariaLabel="Search families and people"
                    value={view.search}
                    onChange={(search) => setView((v) => ({ ...v, search }))}
                  />
                </FilterField>

                <FilterField label="Verification">
                  <FilterSelect
                    ariaLabel="Verification status filter"
                    value={view.verificationStatus}
                    options={VERIFICATION_STATUS_FILTERS}
                    onChange={(verificationStatus) => {
                      setView((v) => ({ ...v, verificationStatus }));
                      pagination.goToPage(1);
                    }}
                  />
                </FilterField>

                <FilterField label="Wish approval">
                  <FilterSelect
                    ariaLabel="Wish approval status filter"
                    value={view.approvalStatus}
                    onChange={(approvalStatus) => {
                      setView((v) => ({ ...v, approvalStatus }));
                      pagination.goToPage(1);
                    }}
                    options={APPROVAL_STATUS_FILTERS}
                  />
                </FilterField>

                <FilterField label="Cash only">
                  <FilterSelect
                    ariaLabel="Cash only status filter"
                    value={view.cashOnly}
                    onChange={(cashOnly) => {
                      setView((v) => ({ ...v, cashOnly }));
                      pagination.goToPage(1);
                    }}
                    options={CASH_ONLY_FILTERS}
                  />
                </FilterField>

                <FilterField label="Delivery method">
                  <FilterSelect
                    ariaLabel="Delivery method filter"
                    value={view.deliveryMethod}
                    onChange={(deliveryMethod) => {
                      setView((v) => ({ ...v, deliveryMethod }));
                      pagination.goToPage(1);
                    }}
                    options={DELIVERY_METHOD_FILTERS}
                  />
                </FilterField>

                <FilterField label="Delivery person">
                  <FilterSelect
                    ariaLabel="Delivery person filter"
                    value={view.deliveryPerson}
                    onChange={(deliveryPerson) => {
                      setView((v) => ({ ...v, deliveryPerson }));
                      pagination.goToPage(1);
                    }}
                    options={deliveryPersonFilters}
                  />
                </FilterField>

                <FilterField label="Delivery time">
                  <FilterSelect
                    ariaLabel="Delivery time filter"
                    value={view.deliveryTime}
                    onChange={(deliveryTime) => {
                      setView((v) => ({ ...v, deliveryTime }));
                      pagination.goToPage(1);
                    }}
                    options={DELIVERY_TIME_FILTERS}
                  />
                </FilterField>

                <FilterField label="Handed off">
                  <FilterSelect
                    ariaLabel="Handed off filter"
                    value={view.handedOff}
                    onChange={(handedOff) => {
                      setView((v) => ({ ...v, handedOff }));
                      pagination.goToPage(1);
                    }}
                    options={HANDED_OFF_FILTERS}
                  />
                </FilterField>

                <FilterField label="People" hint="min — max">
                  <FilterGroup>
                    <FilterInput
                      className="w-16"
                      type="number"
                      min={0}
                      compact
                      placeholder="Min"
                      ariaLabel="Minimum people"
                      value={view.minPersonCount}
                      onChange={(minPersonCount) => setView((v) => ({ ...v, minPersonCount }))}
                    />
                    <FilterHint>—</FilterHint>
                    <FilterInput
                      className="w-16"
                      type="number"
                      min={0}
                      compact
                      placeholder="Max"
                      ariaLabel="Maximum people"
                      value={view.maxPersonCount}
                      onChange={(maxPersonCount) => setView((v) => ({ ...v, maxPersonCount }))}
                    />
                  </FilterGroup>
                </FilterField>
              </>
            )}
          </TableToolbar>

          {/* Tab panel content */}
          <div role="tabpanel">
            {/* Create form (active tab only) */}
            {showForm && (
              <FamilyForm
                title="Add Family"
                initial={defaultFamilyForm}
                isEdit={false}
                referrerMap={referrerMap}
                referrerOptionsLoading={referrersLoading}
                deliveryUserMap={deliveryUserMap}
                deliveryUsersLoading={deliveryUsersLoading}
                showReferrerNotes
                showCashOnly
                showDeliveryMethod
                showDeliverySchedule
                showHandedOff
                onSubmit={handleCreate}
                onCancel={cancelForm}
                loading={!!createMut?.isPending}
              />
            )}

            {/* Bulk actions — active tab only */}
            {showSelection && (
              <BulkActionsBar count={selectedIds.size} onClear={() => setSelectedIds(new Set())}>
                <Button onClick={() => setBatchDeliveryOpen(true)} disabled={selectedIds.size === 0 || batchDeliveryMut.isPending}>
                  Assign delivery person ({selectedIds.size})
                </Button>
                <Button
                  onClick={() => setBatchDeliveryMethodOpen(true)}
                  disabled={selectedIds.size === 0 || batchDeliveryMethodMut.isPending}
                >
                  Set delivery method ({selectedIds.size})
                </Button>
                <Button
                  onClick={() => setBatchDeliveryScheduleOpen(true)}
                  disabled={selectedIds.size === 0 || batchDeliveryScheduleMut.isPending}
                >
                  Set delivery schedule ({selectedIds.size})
                </Button>
                <Button onClick={() => setBatchHandedOffOpen(true)} disabled={selectedIds.size === 0 || batchHandedOffMut.isPending}>
                  Mark handed off ({selectedIds.size})
                </Button>
                <Button onClick={() => navigate(route.adminDeliverySlips(Array.from(selectedIds)))} disabled={selectedIds.size === 0}>
                  Print delivery slips ({selectedIds.size})
                </Button>
                <Button onClick={() => navigate(route.adminPackingSlips(Array.from(selectedIds)))} disabled={selectedIds.size === 0}>
                  Print packing slips ({selectedIds.size})
                </Button>
              </BulkActionsBar>
            )}

            {/* Table — always rendered so column headers / filters stay visible */}
            <Table
              columns={[
                ...(showSelection ? [SELECTION_COLUMN_WIDTH] : []),
                ...displayColumns.map((key) => widthFor(key)),
                widthFor("actions"),
              ]}
              fit={fitColumns}
            >
              <TableHead>
                {showSelection && (
                  <Th bare>
                    <Checkbox
                      checked={families.length > 0 && families.every((f) => selectedIds.has(f.id))}
                      onChange={toggleSelectAll}
                      aria-label="Select all families on this page"
                    />
                  </Th>
                )}
                {displayColumns.map((key) => (
                  <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, familyLabels[key])}>
                    {familyHeaders[key]}
                  </DraggableTh>
                ))}
                <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
                  Actions
                </ResizeTh>
              </TableHead>
              <TableBody>
                {families.length === 0 ? (
                  <Tr>
                    <Td colSpan={columnCount} className="!text-center !text-gray-400 py-12">
                      {isDeletedView ? "No deleted families." : "No families yet."}
                    </Td>
                  </Tr>
                ) : (
                  families.map((f) => (
                    <React.Fragment key={f.id}>
                      <Tr data-id={f.id} className={getApprovalStatusRowClass(f)}>
                        {showSelection && (
                          <Td bare>
                            <Checkbox
                              checked={selectedIds.has(f.id)}
                              onChange={() => toggleSelect(f.id)}
                              aria-label={`Select ${f.family_name}`}
                            />
                          </Td>
                        )}
                        <FamilyTableRow
                          family={f}
                          visibleColumns={displayColumns}
                          isDeletedView={isDeletedView}
                          isEditing={editingId === f.id}
                          referrerMap={referrerMap}
                          showPackingSlipAction
                          showDeliverySlipAction
                          showHandedOffAction
                          onHandedOff={(fam) => setHandedOffTarget(fam)}
                          onSendEmail={handleSendEmail}
                          onEdit={(id) => (editingId === id ? cancelForm() : openEdit(id))}
                          onDelete={(id) => confirmDelete(id)}
                          onRestore={(id) => setRestoreConfirm(id)}
                          onResetLock={onResetLock}
                          onFullyApprove={onFullyApprove}
                          onViewPackingSlip={(id) => navigate(route.adminPackingSlips([id]))}
                          onViewDeliverySlip={(id) => navigate(route.adminDeliverySlips([id]))}
                          isDeleting={deleteMut?.isPending ?? false}
                          isRestoring={restoreMut.isPending}
                          isLockActionPending={resetMut.isPending || fullyApproveMut.isPending}
                        />
                      </Tr>
                      {editingId === f.id && (
                        <Tr key={`${f.id}-edit`}>
                          <Td colSpan={columnCount} className="!py-3">
                            <div className="rounded-xl bg-gray-50 p-4">
                              {detailLoading ? (
                                <div className="flex items-center justify-center gap-3 py-6 text-btn-start">
                                  <Spinner size="sm" />
                                  <span className="text-sm font-medium">Loading…</span>
                                </div>
                              ) : detail ? (
                                <FamilyForm
                                  title={`Edit Family #${detail.display_id}`}
                                  initial={detail}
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
                  ))
                )}
              </TableBody>
            </Table>

            {/* Delete confirmation */}
            <ConfirmDialog
              open={deleteConfirm !== null}
              title={
                <>
                  Delete family <strong>#{deleteConfirm}</strong>?
                </>
              }
              description="This will also soft-delete all people in the family."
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
                  Restore family <strong>#{restoreConfirm}</strong>?
                </>
              }
              description="This will also restore all people in the family."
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

            {/* Bulk delivery assignment — one dialog for the whole selection */}
            <BatchAssignDialog
              open={batchDeliveryOpen}
              label="Delivery Person"
              count={selectedIds.size}
              itemOne="family"
              itemMany="families"
              options={Object.entries(deliveryUserMap).map(([id, name]) => ({ id: Number(id), label: `${name} (ID ${id})` }))}
              optionsLoading={deliveryUsersLoading}
              unassignLabel="No delivery person assigned"
              onSubmit={(userId) => {
                const payload: FamilyBatchAssignDelivery = { family_ids: Array.from(selectedIds), delivery_user_id: userId };
                const overwriteCount = overwritingAssignees(payload.family_ids, userId);
                if (overwriteCount > 0) {
                  setPendingAssign({ payload, overwriteCount });
                  return;
                }
                batchDeliveryMut.mutate(payload);
              }}
              onCancel={() => setBatchDeliveryOpen(false)}
              loading={batchDeliveryMut.isPending}
            />

            {/* Overwrite confirm — must render AFTER the dialog above: both
              are `fixed inset-0 z-50`, so the later sibling wins stacking. */}
            <ConfirmDialog
              open={pendingAssign != null}
              title="Some of these families are already assigned"
              description={
                pendingAssign != null
                  ? `${pendingAssign.overwriteCount} of ${pendingAssign.payload.family_ids.length} selected famil${
                      pendingAssign.payload.family_ids.length > 1 ? "ies" : "y"
                    } ${pendingAssign.overwriteCount === 1 ? "is" : "are"} ${
                      pendingAssign.payload.delivery_user_id === 0
                        ? "assigned and will be unassigned."
                        : "assigned to someone else and will be re-assigned."
                    }`
                  : undefined
              }
              confirmLabel={pendingAssign?.payload.delivery_user_id === 0 ? "Yes, unassign" : "Yes, assign"}
              loadingLabel={pendingAssign?.payload.delivery_user_id === 0 ? "Unassigning…" : "Assigning…"}
              loading={batchDeliveryMut.isPending}
              confirmVariant={pendingAssign?.payload.delivery_user_id === 0 ? "danger" : "warning-soft"}
              onConfirm={() => {
                if (pendingAssign != null) batchDeliveryMut.mutate(pendingAssign.payload);
              }}
              onCancel={() => setPendingAssign(null)}
            />

            {/* Bulk delivery method — one dialog for the whole selection */}
            <BatchDeliveryMethodDialog
              open={batchDeliveryMethodOpen}
              count={selectedIds.size}
              itemOne="family"
              itemMany="families"
              onSubmit={(method) => {
                const payload: FamilyBatchSetDeliveryMethod = { family_ids: Array.from(selectedIds), delivery_method: method };
                const overwriteCount = overwritingDeliveryMethods(payload.family_ids, method);
                if (overwriteCount > 0) {
                  setPendingDeliveryMethod({ payload, overwriteCount });
                  return;
                }
                batchDeliveryMethodMut.mutate(payload);
              }}
              onCancel={() => setBatchDeliveryMethodOpen(false)}
              loading={batchDeliveryMethodMut.isPending}
            />

            {/* Overwrite confirm — must render AFTER the dialog above: both
              are `fixed inset-0 z-50`, so the later sibling wins stacking. */}
            <ConfirmDialog
              open={pendingDeliveryMethod != null}
              title="Some of these families already have a delivery method"
              description={
                pendingDeliveryMethod != null
                  ? `${pendingDeliveryMethod.overwriteCount} of ${pendingDeliveryMethod.payload.family_ids.length} selected famil${
                      pendingDeliveryMethod.payload.family_ids.length > 1 ? "ies" : "y"
                    } ${pendingDeliveryMethod.overwriteCount === 1 ? "has" : "have"} ${
                      pendingDeliveryMethod.payload.delivery_method === null
                        ? "a delivery method and will be cleared."
                        : "a different delivery method and will be changed."
                    }`
                  : undefined
              }
              confirmLabel={pendingDeliveryMethod?.payload.delivery_method === null ? "Yes, clear" : "Yes, set"}
              loadingLabel={pendingDeliveryMethod?.payload.delivery_method === null ? "Clearing…" : "Setting…"}
              loading={batchDeliveryMethodMut.isPending}
              confirmVariant={pendingDeliveryMethod?.payload.delivery_method === null ? "danger" : "warning-soft"}
              onConfirm={() => {
                if (pendingDeliveryMethod != null) batchDeliveryMethodMut.mutate(pendingDeliveryMethod.payload);
              }}
              onCancel={() => setPendingDeliveryMethod(null)}
            />

            {/* Bulk delivery schedule — one dialog for the whole selection */}
            <BatchDeliveryScheduleDialog
              open={batchDeliveryScheduleOpen}
              count={selectedIds.size}
              itemOne="family"
              itemMany="families"
              onSubmit={(schedule) => {
                const payload: FamilyBatchSetDeliverySchedule = { family_ids: Array.from(selectedIds), ...schedule };
                const overwriteCount = overwritingDeliverySchedules(payload.family_ids, payload);
                if (overwriteCount > 0) {
                  setPendingDeliverySchedule({ payload, overwriteCount });
                  return;
                }
                batchDeliveryScheduleMut.mutate(payload);
              }}
              onCancel={() => setBatchDeliveryScheduleOpen(false)}
              loading={batchDeliveryScheduleMut.isPending}
            />

            {/* Overwrite confirm — must render AFTER the dialog above: both
              are `fixed inset-0 z-50`, so the later sibling wins stacking. */}
            <ConfirmDialog
              open={pendingDeliverySchedule != null}
              title="Some of these families already have a delivery schedule"
              description={
                pendingDeliverySchedule != null
                  ? `${pendingDeliverySchedule.overwriteCount} of ${pendingDeliverySchedule.payload.family_ids.length} selected famil${
                      pendingDeliverySchedule.payload.family_ids.length > 1 ? "ies" : "y"
                    } ${pendingDeliverySchedule.overwriteCount === 1 ? "has" : "have"} ${
                      pendingDeliverySchedule.payload.delivery_date === null && pendingDeliverySchedule.payload.delivery_time === null
                        ? "a delivery schedule and will be cleared."
                        : "a different delivery schedule and will be changed."
                    }`
                  : undefined
              }
              confirmLabel={
                pendingDeliverySchedule?.payload.delivery_date === null && pendingDeliverySchedule?.payload.delivery_time === null
                  ? "Yes, clear"
                  : "Yes, set"
              }
              loadingLabel={
                pendingDeliverySchedule?.payload.delivery_date === null && pendingDeliverySchedule?.payload.delivery_time === null
                  ? "Clearing…"
                  : "Setting…"
              }
              loading={batchDeliveryScheduleMut.isPending}
              confirmVariant={
                pendingDeliverySchedule?.payload.delivery_date === null && pendingDeliverySchedule?.payload.delivery_time === null
                  ? "danger"
                  : "warning-soft"
              }
              onConfirm={() => {
                if (pendingDeliverySchedule != null) batchDeliveryScheduleMut.mutate(pendingDeliverySchedule.payload);
              }}
              onCancel={() => setPendingDeliverySchedule(null)}
            />

            {/* Bulk handed-off — one dialog for the whole selection */}
            <BatchHandedOffDialog
              open={batchHandedOffOpen}
              count={selectedIds.size}
              itemOne="family"
              itemMany="families"
              onSubmit={(handedOffAt) => {
                const payload: FamilyBatchSetHandedOff = { family_ids: Array.from(selectedIds), handed_off_at: handedOffAt };
                const overwriteCount = overwritingHandedOff(payload.family_ids, handedOffAt);
                if (overwriteCount > 0) {
                  setPendingHandedOff({ payload, overwriteCount });
                  return;
                }
                batchHandedOffMut.mutate(payload);
              }}
              onCancel={() => setBatchHandedOffOpen(false)}
              loading={batchHandedOffMut.isPending}
            />

            {/* Overwrite confirm — must render AFTER the dialog above: both
              are `fixed inset-0 z-50`, so the later sibling wins stacking. */}
            <ConfirmDialog
              open={pendingHandedOff != null}
              title="Some of these families already have a handed-off time"
              description={
                pendingHandedOff != null
                  ? `${pendingHandedOff.overwriteCount} of ${pendingHandedOff.payload.family_ids.length} selected famil${
                      pendingHandedOff.payload.family_ids.length > 1 ? "ies" : "y"
                    } ${pendingHandedOff.overwriteCount === 1 ? "has" : "have"} ${
                      pendingHandedOff.payload.handed_off_at === null
                        ? "a handed-off time and will be cleared."
                        : "a different handed-off time and will be changed."
                    }`
                  : undefined
              }
              confirmLabel={pendingHandedOff?.payload.handed_off_at === null ? "Yes, clear" : "Yes, set"}
              loadingLabel={pendingHandedOff?.payload.handed_off_at === null ? "Clearing…" : "Setting…"}
              loading={batchHandedOffMut.isPending}
              confirmVariant={pendingHandedOff?.payload.handed_off_at === null ? "danger" : "warning-soft"}
              onConfirm={() => {
                if (pendingHandedOff != null) batchHandedOffMut.mutate(pendingHandedOff.payload);
              }}
              onCancel={() => setPendingHandedOff(null)}
            />

            {/* Lock edit confirmation */}
            <ConfirmDialog
              open={lockEditConfirm}
              title="Edit admin-approved family?"
              description="This family is fully approved and visible to donors. Changes will be immediately visible. Are you sure you want to proceed?"
              onConfirm={handleUpdateConfirmed}
              onCancel={() => {
                setLockEditConfirm(false);
                pendingPayload.current = null;
              }}
              loading={updateMut?.isPending}
              confirmLabel="Yes, update"
              loadingLabel="Updating…"
              confirmVariant="primary"
            />

            {/* Unapprove / fully approve confirmations (shared via useWishLockActions) */}
            {confirmDialogs}

            {/* Send email — one composer for the whole table, prefilled per row */}
            <AdminEmailComposer
              open={sendEmailFamily !== null}
              contextLabel={
                sendEmailFamily ? `Family ${sendEmailFamily.display_id ?? sendEmailFamily.id} — ${sendEmailFamily.family_name}` : null
              }
              context={
                sendEmailFamily?.family_wish ? (
                  <p>
                    <span className="font-medium text-gray-900">Family wish:</span> {sendEmailFamily.family_wish}
                  </p>
                ) : null
              }
              prefilledRecipient={sendEmailFamily?.contact_email ?? null}
              recipientOptions={sendEmailFamily?.contact_email ? [{ email: sendEmailFamily.contact_email, label: "Family contact" }] : null}
              onClose={() => setSendEmailFamily(null)}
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
          </div>

          <HandedOffDialog
            open={handedOffTarget != null}
            familyName={handedOffTarget?.family_name ?? ""}
            initialValue={handedOffTarget?.handed_off_at ?? new Date().toISOString()}
            onSubmit={(handedOffAt) => handedOffTarget && handedOffMut.mutate({ id: handedOffTarget.id, handed_off_at: handedOffAt })}
            onClear={handedOffTarget?.handed_off_at ? () => handedOffMut.mutate({ id: handedOffTarget.id, handed_off_at: "" }) : undefined}
            onCancel={() => setHandedOffTarget(null)}
            loading={handedOffMut.isPending}
          />
          {/* Errors */}
          <MutationErrors
            mutations={[
              createMut,
              updateMut,
              deleteMut,
              restoreMut,
              resetMut,
              fullyApproveMut,
              batchDeliveryMut,
              batchDeliveryMethodMut,
              batchDeliveryScheduleMut,
              batchHandedOffMut,
              handedOffMut,
            ].filter((m): m is NonNullable<typeof m> => m != null)}
          />
        </FitWidthProvider>
      </main>
    </div>
  );
}
