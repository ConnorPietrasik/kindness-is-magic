import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FilterSelectOption } from "../types";
import { FilterSelect } from "./FilterSelect";

const OPTIONS: FilterSelectOption[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "cancelled", label: "Cancelled" },
];

afterEach(() => {
  cleanup();
});

describe("FilterSelect", () => {
  it("renders every option under its aria label", () => {
    render(<FilterSelect ariaLabel="Status filter" value="" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByRole("combobox", { name: "Status filter" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(OPTIONS.length);
  });

  it("is neutral while the default (first) option is selected", () => {
    render(<FilterSelect ariaLabel="Status filter" value="" onChange={() => {}} options={OPTIONS} />);

    const select = screen.getByRole("combobox", { name: "Status filter" });
    expect(select).toHaveClass("border-gray-300");
    expect(select).not.toHaveClass("bg-violet-50");
  });

  it("treats a non-empty first option as the default", () => {
    render(
      <FilterSelect
        ariaLabel="Purchased filter"
        value="all"
        onChange={() => {}}
        options={[
          { value: "all", label: "All statuses" },
          { value: "true", label: "Purchased" },
        ]}
      />
    );

    expect(screen.getByRole("combobox", { name: "Purchased filter" })).toHaveClass("border-gray-300");
  });

  it("tints violet while a non-default option is selected", () => {
    render(<FilterSelect ariaLabel="Status filter" value="active" onChange={() => {}} options={OPTIONS} />);

    expect(screen.getByRole("combobox", { name: "Status filter" })).toHaveClass("border-violet-400", "bg-violet-50", "text-violet-900");
  });

  it("stays neutral with tint={false} even when non-default (sort controls)", () => {
    render(<FilterSelect ariaLabel="Sort" value="-id" onChange={() => {}} options={OPTIONS} tint={false} />);

    expect(screen.getByRole("combobox", { name: "Sort" })).toHaveClass("border-gray-300");
    expect(screen.getByRole("combobox", { name: "Sort" })).not.toHaveClass("bg-violet-50");
  });

  it("shows the disabled tooltip only while disabled", () => {
    const props = {
      ariaLabel: "Status filter",
      value: "" as const,
      onChange: () => {},
      options: OPTIONS,
      disabledTitle: "Pick another filter first",
    };
    const { rerender } = render(<FilterSelect {...props} disabled />);
    expect(screen.getByRole("combobox", { name: "Status filter" })).toHaveAttribute("title", "Pick another filter first");

    rerender(<FilterSelect {...props} />);
    expect(screen.getByRole("combobox", { name: "Status filter" })).not.toHaveAttribute("title");
  });

  it("passes the selected value to onChange", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<FilterSelect ariaLabel="Status filter" value="" onChange={onChange} options={OPTIONS} />);

    await user.selectOptions(screen.getByRole("combobox", { name: "Status filter" }), "cancelled");

    expect(onChange).toHaveBeenCalledWith("cancelled");
  });
});
