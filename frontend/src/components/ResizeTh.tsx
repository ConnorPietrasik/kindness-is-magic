/**
 * ResizeTh — a fixed table header cell with a drag-to-resize splitter, for
 * columns outside the reorderable column registry (e.g. the Actions column).
 * Styled like Table's `Th`; its right edge is a splitter: drag to resize,
 * double-click to reset, or Alt+Left/Right with the header focused.
 *
 * The drag state and splitter markup are shared with DraggableTh through
 * `useResizeDrag` and `ResizeHandle`, so both header kinds behave identically.
 */

import { type KeyboardEvent, type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { COLUMN_WIDTH_STEP, type ResizeProps } from "../hooks/useColumnWidths";

interface ResizeDragOptions {
  resizeKey?: string;
  resizeWidth: number;
  onResize?: (key: string, px: number) => void;
  /** Flush the debounced width persistence when the drag gesture ends. */
  onResizeCommit?: () => void;
}

export interface ResizeHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
}

/** The most recent resize gesture, across every header instance. Each hook
 * instance registers here while its gesture is live, so a new gesture can
 * retire an orphan left by another header (a missed release keeps its window
 * listeners attached, and those would resize the orphaned column in
 * lockstep with the new drag). Like `activeDragUnit` in DraggableTh, one
 * resize gesture is the design — the module slot just makes that enforceable
 * across instances. */
let liveGesture: { end: () => void; pointerId: number } | null = null;

/** Pointer-drag resize state, shared by every resizable header cell.
 *
 * The gesture lives in a ref and its moves are handled by window-level
 * listeners rather than by handlers on the splitter itself, for two reasons:
 * the move path must not depend on a React re-render having committed (the
 * `resizing` state is purely cosmetic), and it must keep seeing pointer moves
 * even when pointer capture is unavailable or lost — a fast mouse jump can
 * land past the 12px-wide splitter, which would otherwise never receive the
 * move at all. Because the listeners outlive any single render, the callbacks
 * they invoke are read through `latest` — pinning the pointerdown render's
 * closures would clobber width changes that land mid-drag. */
export function useResizeDrag({ resizeKey, resizeWidth, onResize, onResizeCommit }: ResizeDragOptions) {
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ pointerId: number; startX: number; width: number } | null>(null);
  /** Detach function for an in-flight gesture, so unmount can't leak listeners. */
  const abort = useRef<(() => void) | null>(null);
  const latest = useRef({ resizeKey, onResize, onResizeCommit });

  useEffect(() => {
    latest.current = { resizeKey, onResize, onResizeCommit };
  });

  useEffect(() => () => abort.current?.(), []);

  function handleResizeStart(e: ReactPointerEvent<HTMLElement>) {
    if (!resizeKey || !onResize) return;
    // Left button only — a right/middle-button press on the splitter must not
    // hijack the gesture (context menus, middle-click paste, …).
    if (e.button !== 0) return;
    if (drag.current) {
      // A live gesture only exists while its pointer is down, so a fresh
      // button-0 press on the *same* pointer means the previous gesture's
      // release was missed somewhere the page can't hear it (docked devtools,
      // an open context menu) — take the gesture over from the new position
      // rather than refusing to resize. Touch pointers are distinct per
      // finger, so a second finger landing mid-drag never lands here and
      // can't clobber the in-flight gesture (or leak its listeners).
      if (drag.current.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = { pointerId: e.pointerId, startX: e.clientX, width: resizeWidth };
      return;
    }
    // Another header's orphan holding the *same* pointer: its release was
    // missed and no hover move reached the page before this press. Retire it
    // so the new drag doesn't resize the orphaned column too. A gesture on a
    // different pointer is a live multi-touch drag, not an orphan — leave it
    // running (the pointerId checks in move/end keep the two independent).
    if (liveGesture && liveGesture.pointerId === e.pointerId) liveGesture.end();
    // Stop text selection while the resize drag runs.
    e.preventDefault();
    e.stopPropagation();

    drag.current = { pointerId: e.pointerId, startX: e.clientX, width: resizeWidth };
    setResizing(true);

    const move = (event: PointerEvent) => {
      const start = drag.current;
      if (!start || event.pointerId !== start.pointerId) return;
      // A release can land somewhere the page never hears about (docked
      // devtools, an open <select> popup), so the gesture's true end may be
      // the first move that arrives with no button held — finish then rather
      // than letting the column follow a bare hover.
      if (!(event.buttons & 1)) {
        end();
        return;
      }
      const live = latest.current;
      if (!live.onResize || !live.resizeKey) return;
      live.onResize(live.resizeKey, start.width + (event.clientX - start.startX));
    };
    const end = (event?: PointerEvent) => {
      // Only the dragging pointer may end the gesture — another pointer's
      // up/cancel (e.g. a second finger tapping elsewhere) is irrelevant.
      // The unmount cleanup and the blur handler call `end` without an
      // event, which always detaches.
      if (event && event.pointerId !== drag.current?.pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", endOnBlur);
      abort.current = null;
      if (liveGesture?.end === end) liveGesture = null;
      drag.current = null;
      setResizing(false);
      // The gesture's frames coalesced into one pending write — persist it now.
      latest.current.onResizeCommit?.();
    };

    // A release over browser chrome (tab strip, devtools) or a tab switch
    // never delivers pointerup — a focus loss stands in for it, committing
    // the width reached so far rather than stranding the gesture.
    const endOnBlur = () => end();

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", endOnBlur);
    abort.current = end;
    liveGesture = { end, pointerId: e.pointerId };
  }

  return {
    resizing,
    resizeHandlers: {
      onPointerDown: handleResizeStart,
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
