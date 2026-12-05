/**
 * DraggableTh — sortable table header cell with drag-to-reorder support.
 *
 * The whole cell is draggable; drags that start inside an interactive
 * control (filter input, sort button) are ignored so text selection keeps
 * working. Dropping on the left/right half of another header inserts the
 * unit before/after it (a violet edge indicator shows the insertion point).
 * A selection ring shows while the header is focused (by click or Tab) so
 * it's clear which column the arrow keys will move.
 * Arrow keys shift the column one step when the header is focused.
 *
 * A "unit" is the list of column keys this header belongs to — normally a
 * single key, but columns that must stay adjacent (e.g. the paired wish
 * columns) share a unit and always move together.
 *
 * With `resizeProps` spread in, the header's right edge becomes a splitter:
 * drag to resize, double-click to reset, or Alt+Left/Right with the header
 * focused (plain arrows still reorder). Drags starting on the splitter never
 * start a reorder.
 */

import { type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { COLUMN_WIDTH_STEP } from "../hooks/useColumnWidths";

const DRAG_END_EVENT = "kim:column-drag-end";
const DRAG_OVER_EVENT = "kim:column-drag-over";

/** One drag gesture is active at a time, so module state is safe. */
let activeDragUnit: string[] | null = null;

interface DropTarget {
  id: string;
  pos: "before" | "after";
}

/**
 * Module state, not per-cell state: one shared insertion point, so dragging
 * across columns moves the indicator instead of painting a trail.
 */
let activeDropTarget: DropTarget | null = null;

function publishDropTarget(next: DropTarget | null) {
  const unchanged = (next?.id ?? null) === (activeDropTarget?.id ?? null) && (next?.pos ?? null) === (activeDropTarget?.pos ?? null);
  // dragover fires continuously, so only announce real moves
  if (unchanged) return;
  activeDropTarget = next;
  window.dispatchEvent(new CustomEvent<DropTarget | null>(DRAG_OVER_EVENT, { detail: next }));
}

function sameUnit(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

interface DraggableThProps {
  /** Column keys this header belongs to (usually one key). */
  unit: string[];
  /** Drop handler: dragged unit, a key of the target column, insertion position. */
  onReorder: (dragged: string[], targetKey: string, position: "before" | "after") => void;
  /** Keyboard reorder: shift this unit one step. */
  onMoveBy: (unit: string[], delta: -1 | 1) => void;
  resizeKey?: string;
  resizeWidth?: number;
  resizeLabel?: string;
  onResize?: (key: string, px: number) => void;
  onResizeReset?: (key: string) => void;
  /** Flush the debounced width persistence when the drag gesture ends. */
  onResizeCommit?: () => void;
  children?: ReactNode;
  colSpan?: number;
}

export function DraggableTh({
  unit,
  onReorder,
  onMoveBy,
  resizeKey,
  resizeWidth = 0,
  resizeLabel,
  onResize,
  onResizeReset,
  onResizeCommit,
  children,
  colSpan,
}: DraggableThProps) {
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(activeDropTarget);
  // Selection ring: shown while the header is focused (click or keyboard),
  // not only on :focus-visible (keyboard), so a click gives immediate feedback.
  const [selected, setSelected] = useState(false);
  const [resizing, setResizing] = useState(false);
  const resizeStart = useRef({ x: 0, width: 0 });
  const headerId = useId();

  // Track the shared insertion point; clear it if the drag ends elsewhere
  // (e.g. Esc cancels the drag, or the drop lands outside any header).
  useEffect(() => {
    const onDragOver = (event: Event) => setDropTarget((event as CustomEvent<DropTarget | null>).detail);
    const onDragEnd = () => setDropTarget(null);
    window.addEventListener(DRAG_OVER_EVENT, onDragOver);
    window.addEventListener(DRAG_END_EVENT, onDragEnd);
    return () => {
      window.removeEventListener(DRAG_OVER_EVENT, onDragOver);
      window.removeEventListener(DRAG_END_EVENT, onDragEnd);
    };
  }, []);

  const dropPos = dropTarget?.id === headerId ? dropTarget.pos : null;

  function handleDragStart(e: DragEvent<HTMLTableCellElement>) {
    // Don't hijack drags that start inside interactive controls, or on the
    // resize splitter (which resizes instead of reordering).
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, button, [data-resize-handle]")) {
      e.preventDefault();
      return;
    }
    activeDragUnit = unit;
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function handleDragOver(e: DragEvent<HTMLTableCellElement>) {
    if (!activeDragUnit) return;
    if (!sameUnit(activeDragUnit, unit)) {
      // Only a foreign unit accepts the drop, but the indicator still tracks
      // the cursor over the dragged unit's own header (a drop there is a
      // no-op, so the indicator moving back keeps it honest).
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    }
    const rect = e.currentTarget.getBoundingClientRect();
    // jsdom events carry no clientX — default to the left edge ("before").
    publishDropTarget({ id: headerId, pos: (e.clientX ?? 0) < rect.left + rect.width / 2 ? "before" : "after" });
  }

  function handleDragLeave(e: DragEvent<HTMLTableCellElement>) {
    // dragleave also fires when moving onto a child of the cell, so only clear
    // once the pointer is actually outside it.
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX ?? 0;
    const y = e.clientY ?? 0;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) publishDropTarget(null);
  }

  function handleDrop(e: DragEvent<HTMLTableCellElement>) {
    e.preventDefault();
    if (activeDragUnit && !sameUnit(activeDragUnit, unit)) {
      const rect = e.currentTarget.getBoundingClientRect();
      const position = (e.clientX ?? 0) < rect.left + rect.width / 2 ? "before" : "after";
      onReorder(activeDragUnit, unit[0] ?? "", position);
    }
    activeDragUnit = null;
    publishDropTarget(null);
    window.dispatchEvent(new Event(DRAG_END_EVENT));
  }

  function handleDragEnd() {
    activeDragUnit = null;
    publishDropTarget(null);
    window.dispatchEvent(new Event(DRAG_END_EVENT));
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTableCellElement>) {
    // Arrow keys must keep their normal behavior inside inner controls
    // (filter inputs, sort buttons) — only react when the header cell
    // itself is focused.
    if (e.target !== e.currentTarget) return;
    if (e.altKey && resizeKey && onResize && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      onResize(resizeKey, resizeWidth + (e.key === "ArrowRight" ? COLUMN_WIDTH_STEP : -COLUMN_WIDTH_STEP));
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onMoveBy(unit, -1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onMoveBy(unit, 1);
    }
  }

  function handleResizeStart(e: PointerEvent<HTMLElement>) {
    if (!resizeKey || !onResize) return;
    // Left button only — a right/middle-button press on the splitter must not
    // hijack the gesture (context menus, middle-click paste, …).
    if (e.button !== 0) return;
    // Stop text selection while the resize drag runs.
    e.preventDefault();
    e.stopPropagation();
    resizeStart.current = { x: e.clientX, width: resizeWidth };
    setResizing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handleResizeMove(e: PointerEvent<HTMLElement>) {
    if (!resizing || !resizeKey || !onResize) return;
    onResize(resizeKey, resizeStart.current.width + (e.clientX - resizeStart.current.x));
  }

  function handleResizeEnd() {
    setResizing(false);
    // The gesture's frames coalesced into one pending write — persist it now.
    onResizeCommit?.();
  }

  const indicator =
    dropPos === "before"
      ? "bg-violet-50/60 shadow-[inset_3px_0_0_0_#8b5cf6]"
      : dropPos === "after"
        ? "bg-violet-50/60 shadow-[inset_-3px_0_0_0_#8b5cf6]"
        : "";

  return (
    <th
      {...(colSpan !== undefined && { colSpan })}
      draggable
      tabIndex={0}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onDragEnd={handleDragEnd}
      onKeyDown={handleKeyDown}
      onFocus={() => setSelected(true)}
      onBlur={() => setSelected(false)}
      title={resizeKey && onResize ? "Drag to reorder — Alt+arrows to resize" : "Drag to reorder"}
      className={`relative cursor-grab select-none px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500 active:cursor-grabbing focus:outline-none ${
        selected ? "ring-2 ring-inset ring-btn-start/50" : ""
      } ${indicator}`}
    >
      {children}
      {resizeKey && onResize && (
        // aria-hidden: a pointer affordance, not a control — must stay out of
        // the column's accessible name.
        <span
          data-resize-handle=""
          data-resize-column={resizeKey}
          aria-hidden="true"
          title={resizeLabel ? `Resize ${resizeLabel} — drag, or double-click to reset` : "Drag to resize — double-click to reset"}
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          onPointerCancel={handleResizeEnd}
          onDoubleClick={() => onResizeReset?.(resizeKey)}
          className="group/handle absolute inset-y-0 right-0 z-10 flex w-3 cursor-col-resize touch-none items-center"
        >
          <span
            className={`mx-auto block h-full w-0.5 rounded-full transition-colors ${
              resizing ? "bg-btn-start" : "bg-gray-200 group-hover/handle:bg-btn-start"
            }`}
          />
        </span>
      )}
    </th>
  );
}
