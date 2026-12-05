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
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("shows each escape hatch only while that preference is off-default", async () => {
    const user = userEvent.setup();
    const onClearView = vi.fn();
    const onResetOrder = vi.fn();
    render(
      <ViewControls
        isViewNonDefault
        onClearView={onClearView}
        isDefaultOrder={false}
        onResetOrder={onResetOrder}
        resourceKey="adminFamilies"
      >
        <button type="button" aria-pressed>
          Newest first
        </button>
      </ViewControls>
    );

    // Page-specific controls come first, then the shared cluster. (The picker's
    // accessible name is its visible "Table settings" text.)
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Newest first", "Clear filters", "Reset order", "Table settings"]);

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await user.click(screen.getByRole("button", { name: "Reset order" }));
    expect(onClearView).toHaveBeenCalledOnce();
    expect(onResetOrder).toHaveBeenCalledOnce();
  });

  it("leaves out Clear filters when the page keeps no saved view", () => {
    render(<ViewControls isDefaultOrder={false} onResetOrder={vi.fn()} resourceKey="adminSentEmails" />);

    expect(screen.getByRole("button", { name: "Reset order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });
});
