import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilterInput } from "./FilterInput";

afterEach(() => {
  cleanup();
});

describe("FilterInput", () => {
  it("renders a neutral input with its aria label and placeholder", () => {
    render(<FilterInput ariaLabel="Search all fields" placeholder="Search all fields…" value="" onChange={() => {}} />);

    const input = screen.getByRole("textbox", { name: "Search all fields" });
    expect(input).toHaveAttribute("placeholder", "Search all fields…");
    expect(input).toHaveClass("border-gray-300");
    expect(input).not.toHaveClass("bg-violet-50");
  });

  it("tints violet while it holds a value", () => {
    render(<FilterInput ariaLabel="Search all fields" placeholder="Search all fields…" value="bed" onChange={() => {}} />);

    expect(screen.getByRole("textbox", { name: "Search all fields" })).toHaveClass("border-violet-400", "bg-violet-50", "text-violet-900");
  });

  it("passes the typed text to onChange", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<FilterInput ariaLabel="Search all fields" placeholder="Search all fields…" value="" onChange={onChange} />);

    await user.type(screen.getByRole("textbox", { name: "Search all fields" }), "a");

    expect(onChange).toHaveBeenCalledWith("a");
  });

  it("renders a number input with its min and no spin buttons", () => {
    render(<FilterInput ariaLabel="Minimum age" placeholder="Min age" value="" type="number" min={0} onChange={() => {}} />);

    const input = screen.getByRole("spinbutton", { name: "Minimum age" });
    expect(input).toHaveAttribute("min", "0");
    expect(input).toHaveClass("no-spin");
  });

  it("keeps the wider padding by default and tightens it with compact", () => {
    const { rerender } = render(<FilterInput ariaLabel="Min" placeholder="Min" value="" onChange={() => {}} />);

    expect(screen.getByRole("textbox", { name: "Min" })).toHaveClass("px-3");
    expect(screen.getByRole("textbox", { name: "Min" })).not.toHaveClass("px-2");

    rerender(<FilterInput ariaLabel="Min" placeholder="Min" value="" onChange={() => {}} compact />);
    expect(screen.getByRole("textbox", { name: "Min" })).toHaveClass("px-2");
    expect(screen.getByRole("textbox", { name: "Min" })).not.toHaveClass("px-3");
  });

  it("tints violet while a number input holds any value, including a 0 min bound", () => {
    render(<FilterInput ariaLabel="Minimum age" placeholder="Min age" value="0" type="number" min={0} onChange={() => {}} />);

    expect(screen.getByRole("spinbutton", { name: "Minimum age" })).toHaveClass("border-violet-400", "bg-violet-50", "text-violet-900");
  });
});
