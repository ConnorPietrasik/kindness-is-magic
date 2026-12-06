import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResizeTh } from "./ResizeTh";

/** A fixed (non-reorderable) resizable header, e.g. the Actions column. */
const renderResizeTh = (onResize = vi.fn(), onResizeReset = vi.fn(), onResizeCommit = vi.fn()) => {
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
          >
            Actions
          </ResizeTh>
        </tr>
      </thead>
    </table>
  );
  const handle = view.container.querySelector('[data-resize-column="actions"]') as HTMLElement;
  return { ...view, handle, onResize, onResizeReset, onResizeCommit };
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
});
