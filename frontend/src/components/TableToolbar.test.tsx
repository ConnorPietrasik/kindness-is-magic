import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilterField, FilterGroup, FilterHint, TableToolbar, ViewControls } from "./TableToolbar";

afterEach(cleanup);

describe("TableToolbar / FilterField", () => {
  it("names every control it wraps", () => {
    render(
      <TableToolbar>
        <FilterField label="Verification">
          <select aria-label="Verification status filter" />
        </FilterField>
        <FilterField label="People" hint="min — max">
          <FilterGroup>
            <input aria-label="Minimum people" />
            <FilterHint>—</FilterHint>
            <input aria-label="Maximum people" />
          </FilterGroup>
        </FilterField>
      </TableToolbar>
    );

    expect(screen.getByText("Verification")).toBeInTheDocument();
    // The hint reads as part of the caption, not as a separate control
    expect(screen.getByText("People")).toHaveTextContent("People(min — max)");
    expect(screen.getByRole("combobox", { name: "Verification status filter" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Maximum people" })).toBeInTheDocument();
  });

  it("puts the actions cluster after the filters", () => {
    const { container } = render(
      <TableToolbar actions={<button type="button">Table settings</button>}>
        <FilterField label="Search">
          <input aria-label="Search all fields" />
        </FilterField>
      </TableToolbar>
    );

    // Filters flow left, the actions cluster is pushed to the right edge
    const actions = container.querySelector(".ml-auto") as HTMLElement;
    expect(container).toHaveTextContent("Search");
    expect(actions).toHaveTextContent("Table settings");
  });
});

describe("ViewControls", () => {
  it("always offers the Table settings popover", () => {
    render(<ViewControls isDefaultOrder onResetOrder={vi.fn()} resourceKey="adminFamilies" />);

    expect(screen.getByRole("button", { name: "Table settings" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset order" })).not.toBeInTheDocument();
  });

  it("shows Reset order only while the column order is off-default", async () => {
    const user = userEvent.setup();
    const onResetOrder = vi.fn();
    render(
      <ViewControls isDefaultOrder={false} onResetOrder={onResetOrder} resourceKey="adminFamilies">
        <button type="button" aria-pressed>
          Newest first
        </button>
      </ViewControls>
    );

    // Page-specific controls come first, then the shared cluster. (The picker's
    // accessible name is its visible "Table settings" text.)
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Newest first", "Reset order", "Table settings"]);

    await user.click(screen.getByRole("button", { name: "Reset order" }));
    expect(onResetOrder).toHaveBeenCalledOnce();
  });
});

describe("TableToolbar clearView", () => {
  const renderToolbar = (isNonDefault: boolean, onClear: () => void) =>
    render(
      <TableToolbar
        clearView={{ isNonDefault, onClear }}
        actions={
          <ViewControls isDefaultOrder onResetOrder={vi.fn()} resourceKey="adminFamilies">
            <button type="button" aria-pressed>
              Newest first
            </button>
          </ViewControls>
        }
      >
        <FilterField label="Search">
          <input aria-label="Search all fields" />
        </FilterField>
      </TableToolbar>
    );

  it("reserves nothing while the view is at defaults", () => {
    renderToolbar(false, vi.fn());

    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("renders Clear filters above the filter row, out of the wrapping cluster", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    renderToolbar(true, onClear);

    const clear = screen.getByRole("button", { name: "Clear filters" });
    // Not inside the actions cluster — that single flex item is what wraps.
    expect(clear.closest(".ml-auto")).toBeNull();
    // …and it sits before the filter row in the toolbar card.
    const row = clear.parentElement as HTMLElement;
    expect(row.className).toContain("justify-end");

    await user.click(clear);
    expect(onClear).toHaveBeenCalledOnce();
  });
});
