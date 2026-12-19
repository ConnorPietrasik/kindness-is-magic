/** Hook for managing per-resource column widths with localStorage persistence. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeGetItem, safeRemoveItem, safeSetItem } from "../lib/utils";
import { COLUMNS, type ColumnDef, DEFAULT_COLUMN_WIDTHS } from "../types/columns";

const STORAGE_PREFIX = "kim:columnWidths:";
const EVENT_TYPE = "kim:column-width-change";

export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 900;
export const DEFAULT_COLUMN_WIDTH = 150;
/** Alt+arrow resize step (px). */
export const COLUMN_WIDTH_STEP = 20;
/** A resize gesture persists once, not per frame — writes coalesce on this trailing window. */
const PERSIST_DEBOUNCE_MS = 200;

export type ColumnWidthMap = Record<string, number>;

/** Shared empty registry — a fresh `[]` per render would defeat the defaults memo. */
const NO_COLUMN_DEFS: ColumnDef[] = [];

/**
 * The registry default width for a key, with the global fallback — for
 * static columns that aren't in any registry (e.g. the fixed ID cell on the
 * referrers page) that still want to line up with the registry'd tables.
 */
export function defaultColumnWidth(key: string): number {
  return DEFAULT_COLUMN_WIDTHS[key] ?? DEFAULT_COLUMN_WIDTH;
}

export function clampColumnWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_COLUMN_WIDTH;
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(px)));
}

export function defaultWidthsFor(defs: ColumnDef[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const def of defs) map[def.key] = DEFAULT_COLUMN_WIDTHS[def.key] ?? DEFAULT_COLUMN_WIDTH;
  return map;
}

/** Entries equal to the registry default are dropped — not an override. */
export function sanitizeWidths(stored: unknown, defaults: Record<string, number>): ColumnWidthMap {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return {};
  const map: ColumnWidthMap = {};
  for (const [key, value] of Object.entries(stored)) {
    if (!(key in defaults) || typeof value !== "number") continue;
    const clamped = clampColumnWidth(value);
    if (clamped === defaults[key]) continue;
    map[key] = clamped;
  }
  return map;
}

export interface ResizeProps {
  resizeKey: string;
  /** Current effective width (px) — the drag's starting point. */
  resizeWidth: number;
  resizeLabel?: string;
  onResize: (key: string, px: number) => void;
  onResizeReset: (key: string) => void;
  /** Flush the debounced persistence — call when a pointer resize gesture ends. */
  onResizeCommit: () => void;
}

export interface UseColumnWidthsResult {
  /** Effective width for a key (stored override, registry default, or fallback). */
  widthFor: (key: string) => number;
  /** Spreadable into `DraggableTh` (reorderable columns) or `ResizeTh` (fixed columns) to make that header resizable. Pass the column's visible label for the handle's tooltip. */
  resizeProps: (key: string, label?: string) => ResizeProps;
  /** Set (or clamp) one column's width. */
  setWidth: (key: string, px: number) => void;
  /** Back to registry defaults for every column. */
  resetWidths: () => void;
  /** Flush the debounced persistence write (resize gestures commit on pointer release). */
  commitWidths: () => void;
  /** Number of columns currently carrying a width override. */
  customWidthCount: number;
  defs: ColumnDef[];
}

/**
 * Per-page column widths (px). Only overrides are stored; a column with no
 * entry uses its registry default.
 *
 * `staticWidths` supplies default widths for columns that aren't in the
 * reorderable registry (e.g. the Actions column) so they persist overrides
 * through the same store; an entry also overrides a registry column's default
 * for this page only. Keep the object referentially stable (module constant or
 * `useMemo`) — a dynamic value (e.g. a measured content width) is fine as long
 * as it settles, since each change re-derives the defaults.
 */
export function useColumnWidths(resourceKey: string, staticWidths: Record<string, number> = {}): UseColumnWidthsResult {
  const defs: ColumnDef[] = COLUMNS[resourceKey] ?? NO_COLUMN_DEFS;
  const key = STORAGE_PREFIX + resourceKey;
  const defaults = useMemo(() => ({ ...defaultWidthsFor(defs), ...staticWidths }), [defs, staticWidths]);

  const [widths, setWidthsState] = useState<ColumnWidthMap>(() => {
    const stored = safeGetItem(key);
    if (!stored) return {};
    try {
      return sanitizeWidths(JSON.parse(stored), defaults);
    } catch {
      // ignore malformed data
    }
    return {};
  });

  // Listen for changes from other hook instances (e.g. the column picker resetting)
  useEffect(() => {
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<{ key: string; widths: ColumnWidthMap }>;
      if (customEvent.detail.key === key) {
        setWidthsState(customEvent.detail.widths);
      }
    };
    window.addEventListener(EVENT_TYPE, handler);
    return () => window.removeEventListener(EVENT_TYPE, handler);
  }, [key]);

  // Pending (not-yet-written) persistence payload. A pointer drag fires
  // setWidths once per frame; the write coalesces on the trailing debounce
  // and is flushed by an explicit commit when the gesture ends.
  const pendingWrite = useRef<{ stored: string | null } | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commitWidths = useCallback(() => {
    if (persistTimer.current !== null) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    if (pendingWrite.current === null) return;
    const stored = pendingWrite.current.stored;
    pendingWrite.current = null;
    if (stored === null) safeRemoveItem(key);
    else safeSetItem(key, stored);
  }, [key]);

  // Navigation away mid-debounce must not lose the pending write.
  useEffect(() => () => commitWidths(), [commitWidths]);

  /**
   * Internal setter — the only mutator. State and the sync event go out
   * immediately (other instances receive state via the event and never
   * write: no write-order race between instances); the localStorage write
   * is debounced so a drag persists once per gesture, not once per frame.
   * No overrides → nothing stored (remove rather than write "{}"), so
   * merely mounting a table doesn't stamp every resource into localStorage.
   */
  const setWidths = (next: ColumnWidthMap) => {
    const stored = Object.keys(next).length === 0 ? null : JSON.stringify(next);
    pendingWrite.current = { stored };
    if (persistTimer.current !== null) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      persistTimer.current = null;
      commitWidths();
    }, PERSIST_DEBOUNCE_MS);
    window.dispatchEvent(new CustomEvent(EVENT_TYPE, { detail: { key, widths: next } }));
    setWidthsState(next);
  };

  const setWidth = (key: string, px: number) => {
    const next = clampColumnWidth(px);
    if (next === defaults[key]) {
      // Back on the default — drop the override rather than pinning the value.
      if (!(key in widths)) return;
      const { [key]: _dropped, ...rest } = widths;
      setWidths(rest);
      return;
    }
    if (widths[key] === next) return;
    setWidths({ ...widths, [key]: next });
  };

  const resetWidths = () => {
    if (Object.keys(widths).length === 0) return;
    setWidths({});
    // A discrete action, not a drag — persist now rather than on the debounce.
    commitWidths();
  };

  const widthFor = (key: string) => widths[key] ?? defaults[key] ?? DEFAULT_COLUMN_WIDTH;

  const resizeProps = (key: string, label?: string): ResizeProps => ({
    resizeKey: key,
    resizeWidth: widthFor(key),
    resizeLabel: label,
    onResize: setWidth,
    onResizeReset: (k: string) => {
      if (!(k in widths)) return;
      const { [k]: _dropped, ...rest } = widths;
      setWidths(rest);
    },
    onResizeCommit: commitWidths,
  });

  return {
    widthFor,
    resizeProps,
    setWidth,
    resetWidths,
    commitWidths,
    customWidthCount: Object.keys(widths).length,
    defs,
  };
}

/** `key → visible label` for a column registry (used for resize-handle tooltips). */
export function columnLabels(defs: ColumnDef[]): Record<string, string> {
  return Object.fromEntries(defs.map((d) => [d.key, d.label]));
}
