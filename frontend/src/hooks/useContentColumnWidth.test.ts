import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useContentColumnWidth } from "./useContentColumnWidth";

/** A `<td>` whose flex row holds `childWidths` buttons (widths stubbed — jsdom lays nothing out). */
const stubCell = (childWidths: number[]): HTMLTableCellElement => {
  const cell = document.createElement("td");
  const row = document.createElement("div");
  for (const width of childWidths) {
    const child = document.createElement("button");
    child.getBoundingClientRect = () => ({ width }) as DOMRect;
    row.appendChild(child);
  }
  cell.appendChild(row);
  return cell;
};

/** jsdom's UA stylesheet pads cells — measure the same padding the hook sees. */
const cellPadding = (cell: HTMLTableCellElement): number => {
  const side = (value: string) => Number.parseFloat(value) || 0;
  const style = window.getComputedStyle(cell);
  return side(style.paddingLeft) + side(style.paddingRight);
};

describe("useContentColumnWidth", () => {
  it("reports the widest cell's intrinsic width, rounded up", () => {
    const { result, rerender } = renderHook(() => useContentColumnWidth());
    expect(result.current.width).toBeNull();

    const narrow = stubCell([50.2, 120]);
    const wide = stubCell([300]);
    act(() => {
      result.current.cellRef("a")(narrow);
      result.current.cellRef("b")(wide);
    });
    act(() => rerender());

    expect(result.current.width).toBe(300 + cellPadding(wide));
  });

  it("updates when the widest cell goes away", () => {
    const { result, rerender } = renderHook(() => useContentColumnWidth());

    const narrow = stubCell([50.2, 120]);
    const wide = stubCell([300]);
    act(() => {
      result.current.cellRef("a")(narrow);
      result.current.cellRef("b")(wide);
    });
    act(() => rerender());
    expect(result.current.width).toBe(300 + cellPadding(wide));

    act(() => result.current.cellRef("b")(null));
    act(() => rerender());

    // ceil(50.2 + 120)
    expect(result.current.width).toBe(171 + cellPadding(narrow));
  });

  it("keeps the last width when no cells are registered", () => {
    const { result, rerender } = renderHook(() => useContentColumnWidth());

    const cell = stubCell([200]);
    act(() => result.current.cellRef("a")(cell));
    act(() => rerender());
    expect(result.current.width).toBe(200 + cellPadding(cell));

    act(() => result.current.cellRef("a")(null));
    act(() => rerender());
    expect(result.current.width).toBe(200 + cellPadding(cell));
  });
});
