import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COLUMN_REORDER_MIME, DRAG_END_EVENT, DROP_INDICATORS, ResizeTh } from "./ResizeTh";

/** A fixed (non-reorderable) resizable header, e.g. the Actions column. */
const renderResizeTh = (
  onResize = vi.fn(),
  onResizeReset = vi.fn(),
  onResizeCommit = vi.fn(),
  onDropToEnd?: (dragged: string[]) => void
) => {
  const view = render(
    <table>
      <thead>
        <tr>
          <ResizeTh
            resizeKey="actions"
            resizeWidth={300}
            resizeLabel="Actions"
            onResize={onResize}
            onResizeReset={onResizeReset}
            onResizeCommit={onResizeCommit}
            onDropToEnd={onDropToEnd}
          >
            Actions
          </ResizeTh>
        </tr>
      </thead>
    </table>
  );
  const handle = view.container.querySelector('[data-resize-column="actions"]') as HTMLElement;
  return {
    ...view,
    handle,
    header: screen.getByRole("columnheader", { name: "Actions" }),
    onResize,
    onResizeReset,
    onResizeCommit,
    onDropToEnd,
  };
};

/** The payload a column-reorder drag carries; `types` is what a hover can read. */
const columnDrag = (unit: string[]) => ({
  types: [COLUMN_REORDER_MIME],
  getData: () => unit.join(","),
  setData: () => {},
});

/**
 * A drag whose MIME is announced but whose payload reads back empty — what a
 * browser hands over when it names the type and withholds the data.
 */
const emptyColumnDrag = () => ({ types: [COLUMN_REORDER_MIME], getData: () => "", setData: () => {} });

/** The gesture finishing, as `DraggableTh` broadcasts it to every cell. */
const endDrag = () => {
  act(() => {
    window.dispatchEvent(new Event(DRAG_END_EVENT));
  });
};

/**
 * jsdom has no `DragEvent`, so `fireEvent.dragLeave` builds a plain `Event`
 * that silently drops `relatedTarget` — the one property the dragleave guard
 * reads. Assign it straight onto the event; React picks it off the native
 * event either way.
 */
const dragLeaveTo = (target: Element, relatedTarget: EventTarget | null) => {
  const event = new Event("dragleave", { bubbles: true });
  Object.assign(event, { relatedTarget, dataTransfer: columnDrag(["name"]) });
  // Outside `fireEvent`, so the re-render has to be flushed by hand.
  act(() => {
    target.dispatchEvent(event);
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ResizeTh", () => {
  it("renders a header cell with a resize handle", () => {
    renderResizeTh();

    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    // Fixed columns aren't reorderable — no drag attributes at all.
    expect(screen.getByRole("columnheader", { name: "Actions" })).not.toHaveAttribute("draggable");
  });

  it("reports the dragged width and commits on release", () => {
    const { handle, onResize, onResizeCommit } = renderResizeTh();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });
    expect(onResizeCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle, { pointerId: 1 });

    expect(onResize).toHaveBeenCalledWith("actions", 360);
    expect(onResizeCommit).toHaveBeenCalledOnce();
  });

  it("commits a cancelled gesture too", () => {
    const { handle, onResizeCommit } = renderResizeTh();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerCancel(handle, { pointerId: 1 });

    expect(onResizeCommit).toHaveBeenCalledOnce();
  });

  it("ignores non-primary pointer buttons", () => {
    const { handle, onResize } = renderResizeTh();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1, button: 2 });
    fireEvent.pointerMove(handle, { clientX: 620, pointerId: 1, button: 2 });

    expect(onResize).not.toHaveBeenCalled();
  });

  it("ends the gesture when the window loses focus", () => {
    const { handle, onResize, onResizeCommit } = renderResizeTh();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });
    expect(onResizeCommit).not.toHaveBeenCalled();

    // A release over browser chrome never delivers pointerup — blur stands in.
    window.dispatchEvent(new Event("blur"));

    expect(onResize).toHaveBeenCalledWith("actions", 360);
    expect(onResizeCommit).toHaveBeenCalledOnce();

    // The gesture is fully detached — later moves are ignored.
    fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1 });
    expect(onResize).toHaveBeenCalledOnce();
  });

  it("ends the gesture on the first hover move after a missed release", () => {
    const { handle, onResize, onResizeCommit } = renderResizeTh();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });

    // The release landed somewhere the page never hears about (docked
    // devtools, an open popup); the next move that does reach it carries no
    // button. The gesture must finish there, not follow the bare hover.
    fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1, buttons: 0 });

    expect(onResize).toHaveBeenCalledWith("actions", 360);
    expect(onResize).toHaveBeenCalledOnce();
    expect(onResizeCommit).toHaveBeenCalledOnce();

    // Fully detached — later held-button moves are ignored.
    fireEvent.pointerMove(handle, { clientX: 760, pointerId: 1, buttons: 1 });
    expect(onResize).toHaveBeenCalledOnce();
  });

  it("takes over an orphaned gesture on the same pointer", () => {
    const { handle, onResize, onResizeCommit } = renderResizeTh();

    // A previous gesture whose release the page never saw — the gesture is
    // still recorded as live on pointer 1.
    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });

    // A fresh left-button press on the same pointer takes the gesture over
    // instead of being refused.
    fireEvent.pointerDown(handle, { clientX: 620, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1, buttons: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });

    // Measured from the take-over position, not the orphaned start.
    expect(onResize).toHaveBeenCalledWith("actions", 380);
    expect(onResize).not.toHaveBeenCalledWith("actions", 500);
    expect(onResizeCommit).toHaveBeenCalledOnce();
  });

  it("resets the column on double-click", () => {
    const { handle, onResizeReset } = renderResizeTh();

    fireEvent.doubleClick(handle);

    expect(onResizeReset).toHaveBeenCalledWith("actions");
  });

  it("resizes with Alt+arrows on the focused header", () => {
    const { onResize } = renderResizeTh();
    const header = screen.getByRole("columnheader", { name: "Actions" });

    fireEvent.keyDown(header, { key: "ArrowRight", altKey: true });
    expect(onResize).toHaveBeenCalledWith("actions", 320);

    fireEvent.keyDown(header, { key: "ArrowLeft", altKey: true });
    expect(onResize).toHaveBeenCalledWith("actions", 280);
  });

  describe("as a drop target for a reorder drag", () => {
    it("reports the dragged unit when a column is dropped on it", () => {
      const onDropToEnd = vi.fn();
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), onDropToEnd);

      fireEvent.dragOver(header, { dataTransfer: columnDrag(["name"]) });
      expect(header.className).toContain(DROP_INDICATORS.before);

      fireEvent.drop(header, { dataTransfer: columnDrag(["name", "family_limit"]) });
      expect(onDropToEnd).toHaveBeenCalledWith(["name", "family_limit"]);
      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });

    it("keeps the indicator on a dragleave that stays inside the cell", () => {
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), vi.fn());

      fireEvent.dragOver(header, { dataTransfer: columnDrag(["name"]) });
      // dragleave also fires when the pointer moves onto a child (the splitter,
      // the row's action menu), which must not read as leaving.
      dragLeaveTo(header, header.firstElementChild);
      expect(header.className).toContain(DROP_INDICATORS.before);
    });

    it("clears the indicator when the drag leaves the cell for good", () => {
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), vi.fn());

      fireEvent.dragOver(header, { dataTransfer: columnDrag(["name"]) });
      dragLeaveTo(header, document.body);
      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });

    it("drops nothing when the drag announces the MIME but carries no unit", () => {
      const onDropToEnd = vi.fn();
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), onDropToEnd);

      fireEvent.dragOver(header, { dataTransfer: emptyColumnDrag() });
      expect(header.className).toContain(DROP_INDICATORS.before);

      // An unfiltered split of "" is [""], which `reorderKeys` would happily
      // append — a bogus key in the persisted order, and a stray "Reset order"
      // button with no visible cause.
      fireEvent.drop(header, { dataTransfer: emptyColumnDrag() });
      expect(onDropToEnd).not.toHaveBeenCalled();
      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });

    it("clears the indicator when the gesture ends without dropping here", () => {
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), vi.fn());

      fireEvent.dragOver(header, { dataTransfer: columnDrag(["name"]) });
      expect(header.className).toContain(DROP_INDICATORS.before);

      // Esc, or a release over some other header: neither a drop nor a dragleave
      // reaches this cell, so the source's broadcast is the only way out.
      endDrag();
      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });

    it("ignores drags that aren't a column reorder", () => {
      const onDropToEnd = vi.fn();
      const { header } = renderResizeTh(vi.fn(), vi.fn(), vi.fn(), onDropToEnd);
      const foreign = { types: ["text/plain"], getData: () => "", setData: () => {} };

      fireEvent.dragOver(header, { dataTransfer: foreign });
      fireEvent.drop(header, { dataTransfer: foreign });

      expect(onDropToEnd).not.toHaveBeenCalled();
      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });

    it("is not a drop target at all without onDropToEnd", () => {
      const { header } = renderResizeTh();

      fireEvent.dragOver(header, { dataTransfer: columnDrag(["name"]) });
      fireEvent.drop(header, { dataTransfer: columnDrag(["name"]) });

      expect(header.className).not.toContain(DROP_INDICATORS.before);
    });
  });
});
