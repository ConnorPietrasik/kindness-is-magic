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
 * except where overridden here (the gear's Reset restores this default).
 */
const DEFAULT_WIDTH_MODES: Record<string, TableWidthMode> = {
  // The purchaser's family column is hidden by default, so its table has
  // fewer columns than the other list pages — wide gives it more room.
  purchaserAssignedGifts: "wide",
  // Eight columns are visible by default, and the action column holds
  // Edit + Mark purchased + the ⋮ menu — compact crowds the rows, so the
  // default is wide.
  adminAssignedGifts: "wide",
  // Multi-line summary cells (counts, family lists, dates) plus a
  // two-button action column — wide gives the table room.
  adminThankYou: "wide",
  // Eight columns are visible by default (Referrer Notes among them) —
  // compact clips the row actions out of view, so the default is wide.
  // Shared with the admin referrer-families page (same resource key).
  adminFamilies: "wide",
  // Compact clips the Purchased column and the row actions out of view,
  // so the default is wide.
  adminWishes: "wide",
  // Compact clips the Created column out of view, so the default is wide.
  adminEmailCampaigns: "wide",
  // Compact clips the action column out of view, so the default is wide.
  adminZeffyPayments: "wide",
  // Too wide even for wide, so Created By is hidden by default (see
  // COLUMNS); without it the table fits the wide width.
  adminInvites: "wide",
};

const FALLBACK_WIDTH_MODE: TableWidthMode = "compact";

const WIDTH_CLASS_MAP: Record<TableWidthMode, string> = {
  fit: "max-w-fit",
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

  return { widthMode, widthClass: getWidthClass(widthMode), setWidthMode, widthModes: WIDTH_MODES, defaultMode };
}
