import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColumnHeader } from "./ColumnHeader";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ColumnHeader", () => {
  const baseProps = {
    label: "Purchased",
    field: "purchased_at",
    searchKind: "date" as const,
    sortField: "",
    columnSearch: {},
    onSort: vi.fn(),
    onSearchChange: vi.fn(),
  };

  it("collapses empty date inputs to the calendar icon and expands them when a value is set", () => {
    const { rerender } = render(<ColumnHeader {...baseProps} />);

    const from = screen.getByLabelText("Purchased from");
    const to = screen.getByLabelText("Purchased to");

    // Empty → icon-only (the date-empty class hides the placeholder text)
    expect(from).toHaveClass("date-empty");
    expect(from).not.toHaveClass("w-full");
    expect(to).toHaveClass("date-empty");
    expect(to).not.toHaveClass("w-full");

    // A picked day expands that box to show the date
    rerender(<ColumnHeader {...baseProps} columnSearch={{ purchased_at_from: "2026-01-15" }} />);

    expect(from).toHaveValue("2026-01-15");
    expect(from).toHaveClass("w-full");
    expect(from).not.toHaveClass("date-empty");
    // The other box stays collapsed
    expect(to).toHaveClass("date-empty");
  });

  it("always shows the sort arrow: light-grey double arrow when idle, dark single arrow for the active direction", () => {
    const { rerender } = render(<ColumnHeader {...baseProps} />);

    const idleArrow = screen.getByRole("button", { name: "Sort by Purchased" }).querySelector("span");
    expect(idleArrow).toHaveTextContent("⇅");
    expect(idleArrow).toHaveClass("text-gray-300");

    rerender(<ColumnHeader {...baseProps} sortField="purchased_at" />);
    const ascArrow = screen.getByRole("button", { name: "Sort by Purchased, ascending" }).querySelector("span");
    expect(ascArrow).toHaveTextContent("↑");
    expect(ascArrow).toHaveClass("text-gray-800");

    rerender(<ColumnHeader {...baseProps} sortField="-purchased_at" />);
    const descArrow = screen.getByRole("button", { name: "Sort by Purchased, descending" }).querySelector("span");
    expect(descArrow).toHaveTextContent("↓");
    expect(descArrow).toHaveClass("text-gray-800");
  });

  it("renders the label as plain text with no sort affordance when sortable is false", () => {
    const { container } = render(
      <ColumnHeader
        label="Family Name"
        field="family_name"
        searchKind="text"
        sortable={false}
        columnSearch={{ family_name: "" }}
        onSearchChange={vi.fn()}
      />
    );

    // No sort button and no arrow — the caption is inert text
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container).toHaveTextContent("Family Name");
    expect(container).not.toHaveTextContent("⇅");

    // The per-column filter still renders and works
    const input = screen.getByLabelText("Filter by Family Name");
    expect(input).toHaveValue("");
  });

  it("wires the unsortable header's filter input to onSearchChange", async () => {
    const onSearchChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ColumnHeader
        label="Phone"
        field="phone_number"
        searchKind="text"
        sortable={false}
        columnSearch={{ phone_number: "555" }}
        onSearchChange={onSearchChange}
      />
    );

    await user.type(screen.getByLabelText("Filter by Phone"), "1");

    expect(onSearchChange).toHaveBeenCalledWith("phone_number", "5551");
  });
});
