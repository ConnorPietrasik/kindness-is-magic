/** Hook for managing per-resource table width preference with localStorage persistence. */

import { useEffect, useState } from "react";
import { safeGetItem, safeSetItem } from "../lib/utils";

const STORAGE_PREFIX = "kim:tableWidth:";
const EVENT_TYPE = "kim:table-width-change";

export type TableWidthMode = "fit" | "compact" | "wide" | "full";

const WIDTH_MODES: { key: TableWidthMode; label: string }[] = [
  { key: "fit", label: "Fit" },
  { key: "compact", label: "Compact" },
  { key: "wide", label: "Wide" },
  { key: "full", label: "Full" },
];

/**
 * Per-resource default width mode — every resource defaults to "compact"
 * except where overridden here (Reset in Table settings restores this default).
 *
 * "fit" is the default for the column-rich tables: with per-column widths the
 * table is exactly as wide as its columns, so it neither dumps leftover
 * container width into the last (Actions) column nor compresses when all
 * columns are enabled — the wrapper scrolls instead.
 */
const DEFAULT_WIDTH_MODES: Record<string, TableWidthMode> = {
  // The purchaser's family column is hidden by default, so its table has
  // fewer columns than the other list pages — wide gives it more room.
  purchaserAssignedGifts: "wide",
  // Fit: twenty-seven toggleable columns plus the select-all and action
  // columns.
  adminAssignedGifts: "fit",
  // Fit: multi-line summary cells (counts, family lists, dates) plus the
  // two-button action column.
  adminThankYou: "fit",
  // Fit: sixteen toggleable columns plus a multi-button action column.
  adminFamilies: "fit",
  // The admin referrer-families page carries the same family column set, so
  // it shares the default — as its own entry, since it keeps its own view.
  adminReferrerFamilies: "fit",
  // Fit: twenty-nine toggleable columns plus the select-all and action
  // columns.
  adminWishes: "fit",
  // Compact clips the Created column out of view, so the default is wide.
  adminEmailCampaigns: "wide",
  // Compact clips the action column out of view, so the default is wide.
  adminZeffyPayments: "wide",
  // Fit: eight toggleable columns plus the action column.
  adminInvites: "fit",
  // Fit: fixed ID and action columns (the action cell: Manage + Edit +
  // Approve/Reject on pending rows + a ⋮ menu on every active row) around
  // nine toggleable columns.
  adminReferrers: "fit",
  // Fit: the split Family ID + Family Name columns push the default column
  // sum past compact's 960px, clipping Actions.
  adminSponsorships: "fit",
};

const FALLBACK_WIDTH_MODE: TableWidthMode = "compact";

const WIDTH_CLASS_MAP: Record<TableWidthMode, string> = {
  // "fit" needs no container class: the fit behavior lives in the table
  // itself (Table's `fit` prop — width = sum of column widths, no slack), and
  // the page content above the table is capped to that width by
  // `FitWidthProvider`, which the fit table reports its width to. A
  // `max-w-fit` class here would feed the table's width back into the measured
  // container width (fit-content loop), pinning whatever width the table
  // last rendered — so mode switches would land on stale widths.
  fit: "",
  compact: "max-w-[960px]",
  wide: "max-w-7xl",
  full: "",
};

function getWidthClass(mode: TableWidthMode): string {
  return WIDTH_CLASS_MAP[mode] ?? WIDTH_CLASS_MAP.full;
}

export function useTableWidth(resourceKey: string) {
  const storageKey = STORAGE_PREFIX + resourceKey;
  const defaultMode = DEFAULT_WIDTH_MODES[resourceKey] ?? FALLBACK_WIDTH_MODE;

  const [widthMode, setWidthModeState] = useState<TableWidthMode>(() => {
    const stored = safeGetItem(storageKey);
    if (stored && stored in WIDTH_CLASS_MAP) {
      return stored as TableWidthMode;
    }
    return defaultMode;
  });

  // Persist to localStorage
  useEffect(() => {
    safeSetItem(storageKey, widthMode);
  }, [storageKey, widthMode]);

  // Listen for changes from other hook instances (e.g. ColumnToggle applying changes)
  useEffect(() => {
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<{ resourceKey: string; mode: TableWidthMode }>;
      if (customEvent.detail.resourceKey === resourceKey) {
        setWidthModeState(customEvent.detail.mode);
      }
    };
    window.addEventListener(EVENT_TYPE, handler);
    return () => window.removeEventListener(EVENT_TYPE, handler);
  }, [resourceKey]);

  const setWidthMode = (mode: TableWidthMode) => {
    safeSetItem(storageKey, mode);
    window.dispatchEvent(new CustomEvent(EVENT_TYPE, { detail: { resourceKey, mode } }));
    setWidthModeState(mode);
  };

  return {
    widthMode,
    widthClass: getWidthClass(widthMode),
    // Pass to the page's <Table> so "fit" mode sizes the table itself
    // (width = sum of column widths) instead of via a container class. The
    // page content is capped to that width by wrapping it in
    // <FitWidthProvider> — no extra wiring needed here.
    fitColumns: widthMode === "fit",
    setWidthMode,
    widthModes: WIDTH_MODES,
    defaultMode,
  };
}
