import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DraggableTh } from "./DraggableTh";

/** `dragleave` at a pointer position — a MouseEvent, since jsdom's DragEvent drops `clientX` from its init. */
const dragLeaveTo = (el: HTMLElement, clientX: number) => fireEvent(el, new MouseEvent("dragleave", { bubbles: true, clientX }));

const rect = (left: number, width: number) =>
  ({ left, width, top: 0, bottom: 0, right: left + width, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;

const renderTwoColumns = () => {
  const onReorder = vi.fn();
  const onMoveBy = vi.fn();
  render(
    <table>
      <thead>
        <tr>
          <DraggableTh unit={["alpha"]} onReorder={onReorder} onMoveBy={onMoveBy}>
            Alpha
          </DraggableTh>
          <DraggableTh unit={["beta"]} onReorder={onReorder} onMoveBy={onMoveBy}>
            Beta
          </DraggableTh>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>2</td>
        </tr>
      </tbody>
    </table>
  );
  return { onReorder, onMoveBy };
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DraggableTh", () => {
  it("renders its content in a draggable header cell", () => {
    renderTwoColumns();

    const header = screen.getByRole("columnheader", { name: "Alpha" });
    expect(header).toHaveAttribute("draggable", "true");
    expect(header).toHaveTextContent("Alpha");
  });

  // jsdom drag events carry no clientX — the component treats a missing
  // clientX as 0 (the left edge). "After" is exercised by shifting the
  // target rect left of the cursor's default position.

  it("drops the dragged unit before the target (left half)", () => {
    const { onReorder } = renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    beta.getBoundingClientRect = () => rect(0, 200);

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    fireEvent.drop(beta, { dataTransfer: { setData: () => {} } });

    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder).toHaveBeenCalledWith(["alpha"], "beta", "before");
  });

  it("drops the dragged unit after the target (right half)", () => {
    const { onReorder } = renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    beta.getBoundingClientRect = () => rect(-200, 200);

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    fireEvent.drop(beta, { dataTransfer: { setData: () => {} } });

    expect(onReorder).toHaveBeenCalledWith(["alpha"], "beta", "after");
  });

  it("shows a drop indicator while hovering a different unit", () => {
    renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    beta.getBoundingClientRect = () => rect(0, 200);

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    expect(beta.className).not.toContain("bg-violet-50/60");

    fireEvent.dragOver(beta, { dataTransfer: { setData: () => {} } });
    expect(beta.className).toContain("bg-violet-50/60");

    fireEvent.drop(beta, { dataTransfer: { setData: () => {} } });
    expect(beta.className).not.toContain("bg-violet-50/60");
  });

  it("moves the indicator to the column under the cursor instead of leaving a trail", () => {
    render(
      <table>
        <thead>
          <tr>
            <DraggableTh unit={["alpha"]} onReorder={vi.fn()} onMoveBy={vi.fn()}>
              Alpha
            </DraggableTh>
            <DraggableTh unit={["beta"]} onReorder={vi.fn()} onMoveBy={vi.fn()}>
              Beta
            </DraggableTh>
            <DraggableTh unit={["gamma"]} onReorder={vi.fn()} onMoveBy={vi.fn()}>
              Gamma
            </DraggableTh>
          </tr>
        </thead>
      </table>
    );
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    const gamma = screen.getByRole("columnheader", { name: "Gamma" });

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    fireEvent.dragOver(beta, { dataTransfer: { setData: () => {} } });
    expect(beta.className).toContain("bg-violet-50/60");

    // Moving on: the previous column stops showing the indicator
    fireEvent.dragOver(gamma, { dataTransfer: { setData: () => {} } });
    expect(gamma.className).toContain("bg-violet-50/60");
    expect(beta.className).not.toContain("bg-violet-50/60");
    expect(alpha.className).not.toContain("bg-violet-50/60");

    // A cancelled drag (Esc fires dragend on the source) clears the last one
    fireEvent.dragEnd(alpha);
    expect(gamma.className).not.toContain("bg-violet-50/60");
  });

  it("moves the indicator back to the source column when the drag hovers it again", () => {
    renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    beta.getBoundingClientRect = () => rect(0, 200);

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    fireEvent.dragOver(beta, { dataTransfer: { setData: () => {} } });
    expect(beta.className).toContain("bg-violet-50/60");

    // Hovering the dragged column's own header again: the indicator follows
    // the cursor even though a drop there would be a no-op
    fireEvent.dragOver(alpha, { dataTransfer: { setData: () => {} } });
    expect(alpha.className).toContain("bg-violet-50/60");
    expect(beta.className).not.toContain("bg-violet-50/60");

    // Dropping on the source column still does nothing
    fireEvent.drop(alpha, { dataTransfer: { setData: () => {} } });
  });

  it("hides the indicator when the cursor leaves the header", () => {
    renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    // Beta spans x 0–200
    beta.getBoundingClientRect = () => rect(0, 200);

    fireEvent.dragStart(alpha, { dataTransfer: { setData: () => {} } });
    fireEvent.dragOver(beta, { clientX: 50 });
    expect(beta.className).toContain("bg-violet-50/60");

    // Moving onto a child of the cell fires dragleave too — the pointer is still over the column.
    dragLeaveTo(beta, 100);
    expect(beta.className).toContain("bg-violet-50/60");

    // Leaving the cell clears it
    dragLeaveTo(beta, 640);
    expect(beta.className).not.toContain("bg-violet-50/60");
  });

  it("ignores drops onto a header of the same unit", () => {
    const onReorder = vi.fn();
    // Two headers sharing one unit (e.g. a paired column).
    render(
      <table>
        <thead>
          <tr>
            <DraggableTh unit={["pair"]} onReorder={onReorder} onMoveBy={vi.fn()}>
              Pair One
            </DraggableTh>
            <DraggableTh unit={["pair"]} onReorder={onReorder} onMoveBy={vi.fn()}>
              Pair Two
            </DraggableTh>
          </tr>
        </thead>
      </table>
    );
    const one = screen.getByRole("columnheader", { name: "Pair One" });
    const two = screen.getByRole("columnheader", { name: "Pair Two" });

    fireEvent.dragStart(one, { dataTransfer: { setData: () => {} } });
    fireEvent.drop(two, { dataTransfer: { setData: () => {} } });

    expect(onReorder).not.toHaveBeenCalled();
  });

  it("does not start a drag from an interactive control inside the header", () => {
    const onReorder = vi.fn();
    render(
      <table>
        <thead>
          <tr>
            <DraggableTh unit={["alpha"]} onReorder={onReorder} onMoveBy={vi.fn()}>
              Alpha <input aria-label="filter" />
            </DraggableTh>
            <DraggableTh unit={["beta"]} onReorder={onReorder} onMoveBy={vi.fn()}>
              Beta
            </DraggableTh>
          </tr>
        </thead>
      </table>
    );
    const input = screen.getByLabelText("filter");
    const beta = screen.getByRole("columnheader", { name: "Beta" });

    fireEvent.dragStart(input, { dataTransfer: { setData: () => {} } });
    fireEvent.drop(beta, { dataTransfer: { setData: () => {} } });

    expect(onReorder).not.toHaveBeenCalled();
  });

  it("moves the unit with arrow keys when focused", () => {
    const { onMoveBy } = renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });

    fireEvent.keyDown(alpha, { key: "ArrowLeft" });
    expect(onMoveBy).toHaveBeenCalledWith(["alpha"], -1);

    fireEvent.keyDown(alpha, { key: "ArrowRight" });
    expect(onMoveBy).toHaveBeenCalledWith(["alpha"], 1);

    fireEvent.keyDown(alpha, { key: "a" });
    expect(onMoveBy).toHaveBeenCalledTimes(2);
  });

  it("ignores arrow keys pressed inside a control within the header", () => {
    const onMoveBy = vi.fn();
    // Header with a filter input inside (like the admin table headers).
    render(
      <table>
        <thead>
          <tr>
            <DraggableTh unit={["alpha"]} onReorder={vi.fn()} onMoveBy={onMoveBy}>
              Alpha <input aria-label="filter" />
            </DraggableTh>
            <DraggableTh unit={["beta"]} onReorder={vi.fn()} onMoveBy={onMoveBy}>
              Beta
            </DraggableTh>
          </tr>
        </thead>
      </table>
    );

    // Arrow keys pressed inside the input bubble to the th but must not
    // reorder — the cursor keeps moving in the input.
    const input = screen.getByLabelText("filter");
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(onMoveBy).not.toHaveBeenCalled();

    // Arrow keys on the header cell itself still reorder.
    const beta = screen.getByRole("columnheader", { name: "Beta" });
    fireEvent.keyDown(beta, { key: "ArrowLeft" });
    expect(onMoveBy).toHaveBeenCalledWith(["beta"], -1);
  });

  it("shows the selection ring when the header is clicked and clears it on blur", async () => {
    renderTwoColumns();
    const alpha = screen.getByRole("columnheader", { name: "Alpha" });
    expect(alpha.className).not.toContain("ring-btn-start/50");

    // A plain click (no drag) focuses the header → ring appears.
    await userEvent.setup().click(alpha);
    expect(alpha.className).toContain("ring-btn-start/50");

    fireEvent.blur(alpha);
    expect(alpha.className).not.toContain("ring-btn-start/50");
  });

  it("forwards colSpan to the header cell", () => {
    render(
      <table>
        <thead>
          <tr>
            <DraggableTh unit={["wide"]} onReorder={vi.fn()} onMoveBy={vi.fn()} colSpan={2}>
              Wide
            </DraggableTh>
          </tr>
        </thead>
      </table>
    );
    expect(screen.getByRole("columnheader", { name: "Wide" })).toHaveAttribute("colspan", "2");
  });

  describe("resize handle", () => {
    /** Two resizable columns; the handle lives on the header's right edge. */
    const renderResizable = (onResize = vi.fn(), onResizeReset = vi.fn(), onResizeCommit = vi.fn(), onResizeBeta = vi.fn()) => {
      const view = render(
        <table>
          <thead>
            <tr>
              <DraggableTh
                unit={["alpha"]}
                onReorder={vi.fn()}
                onMoveBy={vi.fn()}
                resizeKey="alpha"
                resizeWidth={200}
                resizeLabel="Alpha"
                onResize={onResize}
                onResizeReset={onResizeReset}
                onResizeCommit={onResizeCommit}
              >
                Alpha
              </DraggableTh>
              <DraggableTh
                unit={["beta"]}
                onReorder={vi.fn()}
                onMoveBy={vi.fn()}
                resizeKey="beta"
                resizeWidth={200}
                resizeLabel="Beta"
                onResize={onResizeBeta}
                onResizeReset={vi.fn()}
                onResizeCommit={vi.fn()}
              >
                Beta
              </DraggableTh>
            </tr>
          </thead>
        </table>
      );
      const handle = view.container.querySelector('[data-resize-column="alpha"]') as HTMLElement;
      const handleBeta = view.container.querySelector('[data-resize-column="beta"]') as HTMLElement;
      return { ...view, handle, handleBeta, onResize, onResizeReset, onResizeCommit, onResizeBeta };
    };

    it("only appears on a sized column", () => {
      const { container } = render(
        <table>
          <thead>
            <tr>
              <DraggableTh unit={["alpha"]} onReorder={vi.fn()} onMoveBy={vi.fn()}>
                Alpha
              </DraggableTh>
            </tr>
          </thead>
        </table>
      );

      expect(container.querySelector("[data-resize-handle]")).toBeNull();
    });

    it("keeps the column's accessible name to its own label", () => {
      renderResizable();

      // The handle is a pointer affordance (aria-hidden) so the header still
      // announces as just "Alpha".
      expect(screen.getByRole("columnheader", { name: "Alpha" })).toBeInTheDocument();
    });

    it("reports the dragged width", () => {
      const { handle, onResize } = renderResizable();

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });

      expect(onResize).toHaveBeenCalledWith("alpha", 260);
    });

    it("ignores non-primary pointer buttons", () => {
      const { handle, onResize } = renderResizable();

      // A right-button press must not start a resize gesture.
      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1, button: 2 });
      fireEvent.pointerMove(handle, { clientX: 620, pointerId: 1, button: 2 });
      fireEvent.pointerUp(handle, { pointerId: 1, button: 2 });

      expect(onResize).not.toHaveBeenCalled();
    });

    it("commits the debounced persistence when the gesture ends", () => {
      const { handle, onResizeCommit } = renderResizable();

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });
      expect(onResizeCommit).not.toHaveBeenCalled();

      fireEvent.pointerUp(handle, { pointerId: 1 });
      expect(onResizeCommit).toHaveBeenCalledOnce();

      // A cancelled gesture commits too — the frames already moved the column.
      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 2 });
      fireEvent.pointerCancel(handle, { pointerId: 2 });
      expect(onResizeCommit).toHaveBeenCalledTimes(2);
    });

    it("stops reporting once the pointer is released", () => {
      const { handle, onResize } = renderResizable();

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1 });

      expect(onResize).not.toHaveBeenCalledWith("alpha", 700);
    });

    it("ends the gesture when the window loses focus", () => {
      const { handle, onResize, onResizeCommit } = renderResizable();

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });
      expect(onResizeCommit).not.toHaveBeenCalled();

      // A release over browser chrome never delivers pointerup — blur stands in.
      window.dispatchEvent(new Event("blur"));

      expect(onResize).toHaveBeenCalledWith("alpha", 260);
      expect(onResizeCommit).toHaveBeenCalledOnce();

      // The gesture is fully detached — later moves are ignored.
      fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1 });
      expect(onResize).toHaveBeenCalledOnce();
    });

    it("ends the gesture on the first hover move after a missed release", () => {
      const { handle, onResize, onResizeCommit } = renderResizable();

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });

      // The release landed somewhere the page never hears about (docked
      // devtools, an open popup); the next move that does reach it carries
      // no button. The gesture must finish there, not follow the bare hover.
      fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1, buttons: 0 });

      expect(onResize).toHaveBeenCalledWith("alpha", 260);
      expect(onResize).toHaveBeenCalledOnce();
      expect(onResizeCommit).toHaveBeenCalledOnce();

      // Fully detached — later held-button moves are ignored.
      fireEvent.pointerMove(handle, { clientX: 760, pointerId: 1, buttons: 1 });
      expect(onResize).toHaveBeenCalledOnce();
    });

    it("takes over an orphaned gesture on the same pointer", () => {
      const { handle, onResize, onResizeCommit } = renderResizable();

      // A previous gesture whose release the page never saw — the gesture is
      // still recorded as live on pointer 1.
      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });

      // A fresh left-button press on the same pointer takes the gesture over
      // instead of being refused.
      fireEvent.pointerDown(handle, { clientX: 620, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 700, pointerId: 1, buttons: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });

      // Measured from the take-over position, not the orphaned start.
      expect(onResize).toHaveBeenCalledWith("alpha", 280);
      expect(onResizeCommit).toHaveBeenCalledOnce();
    });

    it("does not let another header's orphaned gesture hijack a new drag", () => {
      const { handle, handleBeta, onResize, onResizeBeta } = renderResizable();

      // Alpha's gesture is orphaned — the page never saw its release, so its
      // window listeners are still attached.
      fireEvent.pointerDown(handle, { clientX: 100, pointerId: 1 });
      // The user jumps straight to Beta's splitter (no pointerup, no
      // button-less hover move reaching the page) and drags from there.
      fireEvent.pointerDown(handleBeta, { clientX: 300, pointerId: 1 });
      fireEvent.pointerMove(handleBeta, { clientX: 360, pointerId: 1, buttons: 1 });
      fireEvent.pointerUp(handleBeta, { pointerId: 1 });

      // Only Beta resizes — starting a gesture retires the orphan instead of
      // dragging the orphaned column in lockstep.
      expect(onResizeBeta).toHaveBeenCalledWith("beta", 260);
      expect(onResize).not.toHaveBeenCalled();
    });

    it("keeps a live gesture running when a second pointer drags another header", () => {
      const { handle, handleBeta, onResize, onResizeBeta } = renderResizable();

      // Multi-touch: the first gesture is genuinely live (its pointer is
      // down), not orphaned — a second pointer claiming another splitter
      // must not retire it.
      fireEvent.pointerDown(handle, { clientX: 100, pointerId: 1 });
      fireEvent.pointerDown(handleBeta, { clientX: 300, pointerId: 2 });
      fireEvent.pointerMove(handle, { clientX: 160, pointerId: 1, buttons: 1 });
      fireEvent.pointerMove(handleBeta, { clientX: 360, pointerId: 2, buttons: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });
      fireEvent.pointerUp(handleBeta, { pointerId: 2 });

      expect(onResize).toHaveBeenCalledWith("alpha", 260);
      expect(onResizeBeta).toHaveBeenCalledWith("beta", 260);
    });

    it("invokes the latest onResize after a mid-gesture re-render", () => {
      const first = vi.fn();
      const second = vi.fn();
      const header = (onResize: (key: string, px: number) => void) => (
        <table>
          <thead>
            <tr>
              <DraggableTh
                unit={["alpha"]}
                onReorder={vi.fn()}
                onMoveBy={vi.fn()}
                resizeKey="alpha"
                resizeWidth={200}
                resizeLabel="Alpha"
                onResize={onResize}
                onResizeReset={vi.fn()}
                onResizeCommit={vi.fn()}
              >
                Alpha
              </DraggableTh>
            </tr>
          </thead>
        </table>
      );
      const view = render(header(first));
      const handle = view.container.querySelector('[data-resize-column="alpha"]') as HTMLElement;

      fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
      // The gesture's window listeners outlive this render — a callback
      // swapped in mid-drag must take effect, not be pinned to the
      // pointerdown render's closure.
      view.rerender(header(second));
      fireEvent.pointerMove(handle, { clientX: 560, pointerId: 1, buttons: 1 });

      expect(second).toHaveBeenCalledWith("alpha", 260);
      expect(first).not.toHaveBeenCalled();
    });

    it("resets the column on double-click", () => {
      const { handle, onResizeReset } = renderResizable();

      fireEvent.doubleClick(handle);

      expect(onResizeReset).toHaveBeenCalledWith("alpha");
    });

    it("resizes with Alt+arrows on the focused header, and leaves reorder alone", () => {
      const { onResize, onResizeReset } = renderResizable();
      const alpha = screen.getByRole("columnheader", { name: "Alpha" });

      fireEvent.keyDown(alpha, { key: "ArrowRight", altKey: true });
      expect(onResize).toHaveBeenCalledWith("alpha", 220);

      fireEvent.keyDown(alpha, { key: "ArrowLeft", altKey: true });
      expect(onResize).toHaveBeenCalledWith("alpha", 180);

      // Plain arrows still reorder
      fireEvent.keyDown(alpha, { key: "ArrowLeft" });
      expect(onResize).toHaveBeenCalledTimes(2);
      expect(onResizeReset).not.toHaveBeenCalled();
    });

    it("never starts a column drag from the handle", () => {
      const onReorder = vi.fn();
      const view = render(
        <table>
          <thead>
            <tr>
              <DraggableTh
                unit={["alpha"]}
                onReorder={onReorder}
                onMoveBy={vi.fn()}
                resizeKey="alpha"
                resizeWidth={200}
                onResize={vi.fn()}
                onResizeReset={vi.fn()}
              >
                Alpha
              </DraggableTh>
              <DraggableTh unit={["beta"]} onReorder={onReorder} onMoveBy={vi.fn()}>
                Beta
              </DraggableTh>
            </tr>
          </thead>
        </table>
      );
      const handle = view.container.querySelector('[data-resize-column="alpha"]') as HTMLElement;
      const beta = screen.getByRole("columnheader", { name: "Beta" });

      // A drag starting on the handle must not arm a reorder.
      fireEvent.dragStart(handle, { dataTransfer: { setData: () => {} } });
      beta.getBoundingClientRect = () => rect(0, 200);
      fireEvent.drop(beta, { dataTransfer: { setData: () => {} } });

      expect(onReorder).not.toHaveBeenCalled();
    });
  });
});
