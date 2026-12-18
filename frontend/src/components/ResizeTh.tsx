import {
  type ComponentProps,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { COLUMN_WIDTH_STEP, type ResizeProps } from "../hooks/useColumnWidths";

/** MIME type a column-reorder drag stamps itself with — readable during `dragover`,
 * so headers outside the reorder registry can tell a column drag is in flight. */
export const COLUMN_REORDER_MIME = "application/x-kim-column-reorder";

/** The violet insertion-point edge a drop target paints — `before`/`after` are the two edges a registry column uses. */
export const DROP_INDICATORS = {
  before: "!bg-violet-50/60 !shadow-[inset_3px_0_0_0_#8b5cf6]",
  after: "!bg-violet-50/60 !shadow-[inset_-3px_0_0_0_#8b5cf6]",
} as const;

/** Broadcast when a reorder gesture finishes; stands in for `dragend`, which never
 * reaches a cell that isn't the drag's source. */
export const DRAG_END_EVENT = "kim:column-drag-end";

/** Drop-target behaviour for a fixed trailing column: a reorder drag landing here
 * means "put it last". Spread `thProps` onto the cell and read `dropActive`. */
export function useTrailingDrop(onDropToEnd?: (dragged: string[]) => void) {
  const [dropActive, setDropActive] = useState(false);
  const isDropTarget = onDropToEnd != null;

  // A gesture ending elsewhere delivers neither drop nor dragleave — the
  // source's broadcast retires the indicator.
  useEffect(() => {
    if (!isDropTarget) return;
    const clear = () => setDropActive(false);
    window.addEventListener(DRAG_END_EVENT, clear);
    return () => window.removeEventListener(DRAG_END_EVENT, clear);
  }, [isDropTarget]);

  const isColumnDrag = (e: DragEvent<HTMLTableCellElement>) =>
    isDropTarget && Array.from(e.dataTransfer?.types ?? []).includes(COLUMN_REORDER_MIME);

  function handleDragOver(e: DragEvent<HTMLTableCellElement>) {
    if (!isColumnDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    setDropActive(true);
  }

  function handleDragLeave(e: DragEvent<HTMLTableCellElement>) {
    // dragleave also fires when moving onto a child — only clear once the pointer left for good.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropActive(false);
  }

  function handleDrop(e: DragEvent<HTMLTableCellElement>) {
    if (!isColumnDrag(e)) return;
    e.preventDefault();
    // The payload can read back empty; a bare split would yield [""], poisoning
    // the stored order — hence the filter, not just the length check.
    const dragged = (e.dataTransfer?.getData(COLUMN_REORDER_MIME) ?? "").split(",").filter(Boolean);
    setDropActive(false);
    if (dragged.length > 0) onDropToEnd?.(dragged);
  }

  const thProps: Pick<ComponentProps<"th">, "onDragOver" | "onDragLeave" | "onDrop"> = onDropToEnd
    ? { onDragOver: handleDragOver, onDragLeave: handleDragLeave, onDrop: handleDrop }
    : {};

  return { dropActive, thProps };
}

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

/** The most recent resize gesture, across every header instance — a new gesture
 * retires an orphan left by another header (a missed release would otherwise
 * keep resizing the orphaned column in lockstep). */
let liveGesture: { end: () => void; pointerId: number } | null = null;

/** Moves are handled by window-level listeners so the gesture survives
 * pointer-capture loss; callbacks are read through `latest` because the
 * listeners outlive any render. */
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
    if (e.button !== 0) return;
    if (drag.current) {
      // A fresh button-0 press on the *same* pointer means the previous
      // gesture's release was missed somewhere the page can't hear — take the
      // gesture over. Distinct touch pointers can't clobber it.
      if (drag.current.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = { pointerId: e.pointerId, startX: e.clientX, width: resizeWidth };
      return;
    }
    // Retire another header's orphan on the *same* pointer; a different
    // pointer is a live multi-touch drag, not an orphan.
    if (liveGesture && liveGesture.pointerId === e.pointerId) liveGesture.end();
    // Stop text selection while the resize drag runs.
    e.preventDefault();
    e.stopPropagation();

    drag.current = { pointerId: e.pointerId, startX: e.clientX, width: resizeWidth };
    setResizing(true);

    const move = (event: PointerEvent) => {
      const start = drag.current;
      if (!start || event.pointerId !== start.pointerId) return;
      // The release may land where the page never hears it — the true end is
      // the first move with no button held.
      if (!(event.buttons & 1)) {
        end();
        return;
      }
      const live = latest.current;
      if (!live.onResize || !live.resizeKey) return;
      live.onResize(live.resizeKey, start.width + (event.clientX - start.startX));
    };
    const end = (event?: PointerEvent) => {
      // Only the dragging pointer may end the gesture; `end` without an event
      // (unmount/blur cleanup) always detaches.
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

    // A release over browser chrome never delivers pointerup — focus loss stands in for it.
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
  /** Makes this cell a drop target for reorder drags — see `useTrailingDrop`. */
  onDropToEnd?: (dragged: string[]) => void;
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
  onDropToEnd,
}: ResizeThProps) {
  const { resizing, resizeHandlers } = useResizeDrag({ resizeKey, resizeWidth, onResize, onResizeCommit });
  const [selected, setSelected] = useState(false);
  const { dropActive, thProps } = useTrailingDrop(onDropToEnd);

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
      {...thProps}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onFocus={() => setSelected(true)}
      onBlur={() => setSelected(false)}
      title="Alt+arrows to resize"
      className={`relative select-none px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500 focus:outline-none ${
        selected ? "ring-2 ring-inset ring-btn-start/50" : ""
      } ${dropActive ? DROP_INDICATORS.before : ""}`}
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
