/**
 * ResizeTh — a fixed table header cell with a drag-to-resize splitter, for
 * columns outside the reorderable column registry (e.g. the Actions column).
 * Styled like Table's `Th`; its right edge is a splitter: drag to resize,
 * double-click to reset, or Alt+Left/Right with the header focused.
 *
 * The drag state and splitter markup are shared with DraggableTh through
 * `useResizeDrag` and `ResizeHandle`, so both header kinds behave identically.
 */

import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { COLUMN_WIDTH_STEP, type ResizeProps } from "../hooks/useColumnWidths";

interface ResizeDragOptions {
  resizeKey?: string;
  resizeWidth: number;
  onResize?: (key: string, px: number) => void;
  /** Flush the debounced width persistence when the drag gesture ends. */
  onResizeCommit?: () => void;
}

export interface ResizeHandlers {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}

/** Pointer-drag resize state, shared by every resizable header cell. */
export function useResizeDrag({ resizeKey, resizeWidth, onResize, onResizeCommit }: ResizeDragOptions) {
  const [resizing, setResizing] = useState(false);
  const resizeStart = useRef({ x: 0, width: 0 });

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

  return {
    resizing,
    resizeHandlers: {
      onPointerDown: handleResizeStart,
      onPointerMove: handleResizeMove,
      onPointerUp: handleResizeEnd,
      onPointerCancel: handleResizeEnd,
    } satisfies ResizeHandlers,
  };
}

interface ResizeHandleProps {
  resizeKey: string;
  resizeLabel?: string;
  resizing: boolean;
  handlers: ResizeHandlers;
  onDoubleClick: () => void;
}

/** The splitter on a resizable header's right edge. */
export function ResizeHandle({ resizeKey, resizeLabel, resizing, handlers, onDoubleClick }: ResizeHandleProps) {
  return (
    // aria-hidden: a pointer affordance, not a control — must stay out of
    // the column's accessible name.
    <span
      data-resize-handle=""
      data-resize-column={resizeKey}
      aria-hidden="true"
      title={resizeLabel ? `Resize ${resizeLabel} — drag, or double-click to reset` : "Drag to resize — double-click to reset"}
      {...handlers}
      onDoubleClick={onDoubleClick}
      className="group/handle absolute inset-y-0 right-0 z-10 flex w-3 cursor-col-resize touch-none items-center"
    >
      <span
        className={`mx-auto block h-full w-0.5 rounded-full transition-colors ${
          resizing ? "bg-btn-start" : "bg-gray-200 group-hover/handle:bg-btn-start"
        }`}
      />
    </span>
  );
}

interface ResizeThProps extends ResizeProps {
  children?: ReactNode;
  colSpan?: number;
}

/**
 * ResizeTh — a non-reorderable header cell (matching Table's `Th` styling)
 * whose right edge resizes the column. Spread `resizeProps(key, label)` from
 * `useColumnWidths` in.
 */
export function ResizeTh({
  resizeKey,
  resizeWidth,
  resizeLabel,
  onResize,
  onResizeReset,
  onResizeCommit,
  children,
  colSpan,
}: ResizeThProps) {
  const { resizing, resizeHandlers } = useResizeDrag({ resizeKey, resizeWidth, onResize, onResizeCommit });
  // Same focus ring as DraggableTh, so the header row reads consistently.
  const [selected, setSelected] = useState(false);

  function handleKeyDown(e: KeyboardEvent<HTMLTableCellElement>) {
    // Only react when the header cell itself is focused, not inside it.
    if (e.target !== e.currentTarget) return;
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      onResize(resizeKey, resizeWidth + (e.key === "ArrowRight" ? COLUMN_WIDTH_STEP : -COLUMN_WIDTH_STEP));
    }
  }

  return (
    <th
      {...(colSpan !== undefined && { colSpan })}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onFocus={() => setSelected(true)}
      onBlur={() => setSelected(false)}
      title="Alt+arrows to resize"
      className={`relative select-none px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500 focus:outline-none ${
        selected ? "ring-2 ring-inset ring-btn-start/50" : ""
      }`}
    >
      {children}
      <ResizeHandle
        resizeKey={resizeKey}
        resizeLabel={resizeLabel}
        resizing={resizing}
        handlers={resizeHandlers}
        onDoubleClick={() => onResizeReset?.(resizeKey)}
      />
    </th>
  );
}
