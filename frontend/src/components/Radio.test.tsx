import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Radio } from "./Radio";

afterEach(() => {
  cleanup();
});

describe("Radio", () => {
  it("renders a real radio input in its group and reports changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <label>
        <Radio name="commitment" value="cash" checked={false} onChange={onChange} />
        Cash
      </label>
    );

    const input = screen.getByLabelText("Cash");
    expect(input).toHaveAttribute("type", "radio");
    expect(input).toHaveAttribute("name", "commitment");

    await user.click(input);
    expect(onChange).toHaveBeenCalledOnce();
  });

  /** Same guard as Checkbox: a native control comes back with shaved edges. */
  it("is CSS-drawn, never the native control", () => {
    render(<Radio name="commitment" value="cash" checked aria-label="Cash" />);

    expect(screen.getByLabelText("Cash")).toHaveClass("appearance-none");
  });
});
