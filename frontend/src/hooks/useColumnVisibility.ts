/** Hook for managing per-resource column visibility with localStorage persistence. */

import { useEffect, useMemo, useState } from "react";
import { safeGetItem, safeSetItem } from "../lib/utils";
import { COLUMN_FIELD_MAP, COLUMNS, type ColumnDef, expandLegacyColumns } from "../types/columns";

const STORAGE_PREFIX = "kim:columns:";
const EVENT_TYPE = "kim:column-visibility-change";
// Resources keyed by email (no numeric "id" field on the backend model —
// the hook's blanket "id" addition would 422 the list's columns param).
const EMAIL_KEYED_RESOURCES = new Set(["adminEmailUnsubscribes", "adminThankYou"]);

export function useColumnVisibility(resourceKey: string) {
  const defs: ColumnDef[] = COLUMNS[resourceKey] ?? [];
  const storageKey = STORAGE_PREFIX + resourceKey;

  const getDefaultKeys = () => defs.filter((c) => c.visible).map((c) => c.key);

  const [visibleColumns, setVisibleColumnsState] = useState<string[]>(() => {
    const stored = safeGetItem(storageKey);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as string[];
        const validKeys = new Set(defs.map((d) => d.key));
        return expandLegacyColumns(resourceKey, parsed).filter((k) => validKeys.has(k));
      } catch {
        // ignore malformed data
      }
    }
    return getDefaultKeys();
  });

  // Persist to localStorage
  useEffect(() => {
    safeSetItem(storageKey, JSON.stringify(visibleColumns));
  }, [storageKey, visibleColumns]);

  // Listen for changes from other hook instances (e.g. ColumnToggle applying changes)
  useEffect(() => {
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<{ resourceKey: string; columns: string[] }>;
      if (customEvent.detail.resourceKey === resourceKey) {
        setVisibleColumnsState(customEvent.detail.columns);
      }
    };
    window.addEventListener(EVENT_TYPE, handler);
    return () => window.removeEventListener(EVENT_TYPE, handler);
  }, [resourceKey]);

  /** Internal setter that persists + dispatches a sync event for other hook instances. */
  const setVisibleColumns = (columns: string[]) => {
    safeSetItem(storageKey, JSON.stringify(columns));
    window.dispatchEvent(new CustomEvent(EVENT_TYPE, { detail: { resourceKey, columns } }));
    setVisibleColumnsState(columns);
  };

  const toggleColumn = (key: string) => {
    const next = visibleColumns.includes(key) ? visibleColumns.filter((k) => k !== key) : [...visibleColumns, key];
    setVisibleColumns(next);
  };

  const resetToDefaults = () => setVisibleColumns(getDefaultKeys());

  const apiColumns = useMemo(() => {
    const resolved = new Set<string>();
    for (const key of visibleColumns) {
      // The sponsorships Family ID column reads the nested `family` object —
      // `family_id` is not a field on AdminClaim, so sending it would 422.
      const fields = resourceKey === "adminSponsorships" && key === "family_id" ? ["family"] : COLUMN_FIELD_MAP[key];
      if (fields) fields.forEach((f) => resolved.add(f));
      else resolved.add(key);
    }
    // "id" always needed for mutations — except resources keyed by email (no numeric id)
    if (!EMAIL_KEYED_RESOURCES.has(resourceKey)) resolved.add("id");
    // "wishes" always sent for people — needed for wish cells AND detail/edit.
    // Both the flat people page and the family-scoped people page (its own
    // view key, same people column set) rely on this.
    if (resourceKey === "adminPeople" || resourceKey === "adminFamilyPeople") resolved.add("wishes");
    // "family_count" always sent for referrers — needed for "X / Y" display in family_limit column
    if (resourceKey === "adminReferrers") resolved.add("family_count");
    // adminWishes always sends "purchased_at" (the row's Mark/Unmark
    // purchased button depends on it, so hiding the column must not change
    // which button a purchased row offers), "printed_at" (the row kebab's
    // Mark printed / Mark unprinted item depends on it) and "received_at"
    // (the received-row highlight depends on it)
    if (resourceKey === "adminWishes") {
      resolved.add("purchased_at");
      resolved.add("printed_at");
      resolved.add("received_at");
    }
    // The admin assigned-gifts mark-purchased dialog prefills from the row
    // (no detail refetch) — its fields must survive column hiding; the row
    // kebab's Mark printed / Mark unprinted item also needs printed_at
    if (resourceKey === "adminAssignedGifts")
      for (const f of ["person_given_name", "purchased_at", "purchased_where", "purchaser_note", "received_at", "printed_at"])
        resolved.add(f);
    // The admin sponsorships Actions column decides Restore / Mark fulfilled
    // from the payment and fulfillment timestamps, so hiding the Commitment /
    // Status columns must not change which action a row offers. (The rest of
    // what those cells read — the embedded family, commitment, payment status,
    // deleted_at — is a required field on AdminClaim, which the backend always
    // returns whatever `columns` asks for.)
    if (resourceKey === "adminSponsorships") for (const f of ["paid_at", "fulfilled_at"]) resolved.add(f);
    return Array.from(resolved);
  }, [resourceKey, visibleColumns]);

  return { visibleColumns, apiColumns, toggleColumn, resetToDefaults, setVisibleColumns, defs };
}
