import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FitWidthProvider } from "./FitWidthProvider";
import { COLUMN_REORDER_MIME, DROP_INDICATORS } from "./ResizeTh";
import { Table, Th, Tr } from "./Table";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const colWidths = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("col")).map((col) => Number((col as HTMLElement).style.width.replace("px", "")));

const rows = (
  <>
    <thead>
      <tr>
        <th>Name</th>
        <th>Actions</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Ada</td>
        <td>Edit</td>
      </tr>
    </tbody>
  </>
);

const stubWidth = (width: number) =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    }
  );

describe("Table", () => {
  it("leaves layout automatic when no widths are given", () => {
    const { container } = render(<Table>{rows}</Table>);

    expect(container.querySelector("colgroup")).toBeNull();
    expect(container.querySelector("table")?.className).toContain("w-full");
    expect(container.querySelector("table")?.style.width).toBe("");
  });

  it("fixes layout and sizes each column when widths are given", () => {
    // jsdom reports no container width, so there is no slack to distribute.
    const { container } = render(<Table columns={[180, 200]}>{rows}</Table>);

    expect(container.querySelector("table")?.className).toContain("table-fixed");
    expect(colWidths(container)).toEqual([180, 200]);
    expect(container.querySelector("table")?.style.width).toBe("380px");
    expect(container.querySelector("table")?.style.minWidth).toBe("380px");
  });

  it("gives leftover width to the last column so the table fills its container", () => {
    stubWidth(600);

    const { container } = render(<Table columns={[180, 200]}>{rows}</Table>);

    expect(colWidths(container)).toEqual([180, 420]);
    expect(container.querySelector("table")?.style.width).toBe("600px");
  });

  it("spreads leftover width evenly across the columns in spread mode", () => {
    stubWidth(600);

    const { container } = render(
      <Table columns={[180, 200]} slackMode="spread">
        {rows}
      </Table>
    );

    // 220px of slack → 110 each; the rounding remainder lands on the last column
    expect(colWidths(container)).toEqual([290, 310]);
    expect(container.querySelector("table")?.style.width).toBe("600px");
  });

  it("in fit mode the table is exactly the sum of the column widths", () => {
    // A wide container must not stretch the columns — fit ignores slack.
    stubWidth(600);

    const { container } = render(
      <Table columns={[180, 200]} fit>
        {rows}
      </Table>
    );

    expect(colWidths(container)).toEqual([180, 200]);
    expect(container.querySelector("table")?.style.width).toBe("380px");
  });

  it("hugs and centers the wrapper in fit mode so no blank card sits beside the table", () => {
    const { container } = render(
      <Table columns={[180, 200]} fit>
        {rows}
      </Table>
    );

    const wrapper = container.querySelector("div") as HTMLElement;
    expect(wrapper.className).toContain("w-fit");
    expect(wrapper.className).toContain("mx-auto");
    expect(wrapper.className).toContain("max-w-full");
  });

  it("leaves the wrapper full-width outside fit mode", () => {
    const { container } = render(<Table columns={[180, 200]}>{rows}</Table>);

    const wrapper = container.querySelector("div") as HTMLElement;
    expect(wrapper.className).not.toContain("w-fit");
    expect(wrapper.className).not.toContain("mx-auto");
  });

  it("pins the header row under the header bar, scoped to that row", () => {
    const { container } = render(<Table columns={[180, 200]}>{rows}</Table>);

    const wrapper = container.querySelector("div") as HTMLElement;
    // The horizontal scroller has to survive — that is what the columns need
    // when they exceed the container — while `overflow-y` stays out of the
    // scroll-container set so the header can pin to the page rather than to a
    // box that never scrolls vertically.
    expect(wrapper.className).toContain("overflow-x-auto");
    expect(wrapper.className).toContain("overflow-y-clip");
    expect(wrapper.className).toContain("top-(--header-bar-height)");
    expect(wrapper.className).toContain("[&_thead_th]:sticky");
    // The hairline's gray must stay inline in the shadow literal: a
    // `shadow-<color>` utility would set `--tw-shadow-color` on the cell,
    // which DraggableTh's drop-indicator shadow resolves its color through.
    expect(wrapper.className).not.toContain("shadow-gray");
  });

  it("keeps its full width (and scrolls) when the columns don't fit", () => {
    stubWidth(300);

    const { container } = render(<Table columns={[400, 300]}>{rows}</Table>);

    expect(colWidths(container)).toEqual([400, 300]);
    expect(container.querySelector("table")?.style.width).toBe("700px");
    expect(container.querySelector("table")?.style.minWidth).toBe("700px");
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("highlights a body row in violet on hover, keeping the caller's status tint", () => {
    // Violet reads against white rows and the green-50 received rows alike,
    // where the old gray-50 hover blended into the white.
    const { container } = render(
      <table>
        <tbody>
          <Tr className="bg-green-50">
            <td>Received</td>
          </Tr>
        </tbody>
      </table>
    );

    const row = container.querySelector("tr") as HTMLElement;
    expect(row.className).toContain("hover:bg-violet-100");
    expect(row.className).toContain("bg-green-50");
  });

  it("a plain header cell accepts a column dropped on it as 'move to the end'", () => {
    // The trailing Actions cell has no registry key of its own, so a column
    // drag landing on it is the only way to say "put it last".
    const onDropToEnd = vi.fn();
    const { container } = render(
      <table>
        <thead>
          <tr>
            <Th onDropToEnd={onDropToEnd}>Actions</Th>
            <Th>Not a drop target</Th>
          </tr>
        </thead>
      </table>
    );
    const cell = container.querySelector("th") as HTMLElement;
    const plain = container.querySelectorAll("th")[1] as HTMLElement;
    const drag = { types: [COLUMN_REORDER_MIME], getData: () => "name", setData: () => {} };

    fireEvent.dragOver(cell, { dataTransfer: drag });
    fireEvent.dragOver(plain, { dataTransfer: drag });
    expect(cell.className).toContain(DROP_INDICATORS.before);
    expect(plain.className).not.toContain(DROP_INDICATORS.before);

    fireEvent.drop(cell, { dataTransfer: drag });
    expect(onDropToEnd).toHaveBeenCalledWith(["name"]);
  });

  describe("fit width reporting (FitWidthProvider)", () => {
    // The provider's content div is the outermost div; the table wrapper sits inside it.
    const scopeDiv = (container: HTMLElement) => container.firstElementChild as HTMLElement;

    it("caps the provider content to the table's width in fit mode", () => {
      const { container } = render(
        <FitWidthProvider>
          <Table columns={[180, 200]} fit>
            {rows}
          </Table>
        </FitWidthProvider>
      );

      // jsdom resolves no stylesheet, so the wrapper's borders measure 0 —
      // the reported width is exactly the sum of the columns.
      expect(scopeDiv(container).style.maxWidth).toBe("380px");
    });

    it("updates the cap when the column widths change", () => {
      const { container, rerender } = render(
        <FitWidthProvider>
          <Table columns={[180, 200]} fit>
            {rows}
          </Table>
        </FitWidthProvider>
      );
      expect(scopeDiv(container).style.maxWidth).toBe("380px");

      rerender(
        <FitWidthProvider>
          <Table columns={[300, 200]} fit>
            {rows}
          </Table>
        </FitWidthProvider>
      );
      expect(scopeDiv(container).style.maxWidth).toBe("500px");
    });

    it("leaves the content uncapped outside fit mode", () => {
      const { container, rerender } = render(
        <FitWidthProvider>
          <Table columns={[180, 200]} fit>
            {rows}
          </Table>
        </FitWidthProvider>
      );
      expect(scopeDiv(container).style.maxWidth).toBe("380px");

      rerender(
        <FitWidthProvider>
          <Table columns={[180, 200]}>{rows}</Table>
        </FitWidthProvider>
      );
      expect(scopeDiv(container).style.maxWidth).toBe("");
    });

    it("leaves the content uncapped when the table has no column widths", () => {
      const { container } = render(
        <FitWidthProvider>
          <Table fit>{rows}</Table>
        </FitWidthProvider>
      );

      expect(scopeDiv(container).style.maxWidth).toBe("");
    });

    it("uncaps the content when the fit table unmounts", () => {
      const { container, rerender } = render(
        <FitWidthProvider>
          <Table columns={[180, 200]} fit>
            {rows}
          </Table>
        </FitWidthProvider>
      );
      expect(scopeDiv(container).style.maxWidth).toBe("380px");

      // Unmount just the table, keeping the provider mounted — the table's
      // effect cleanup must clear the cap it reported.
      rerender(<FitWidthProvider>{null}</FitWidthProvider>);
      expect(scopeDiv(container).style.maxWidth).toBe("");
    });
  });
});
