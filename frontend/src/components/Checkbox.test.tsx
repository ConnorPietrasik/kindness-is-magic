import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Checkbox } from "./Checkbox";

afterEach(() => {
  cleanup();
});

describe("Checkbox", () => {
  it("renders a real checkbox input that toggles", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <label>
        <Checkbox checked={false} onChange={onChange} />
        Bio
      </label>
    );

    const box = screen.getByLabelText("Bio");
    expect(box).toHaveAttribute("type", "checkbox");
    expect(box).not.toBeChecked();

    await user.click(box);
    expect(onChange).toHaveBeenCalledOnce();
  });

  /**
   * Guards the reason this component exists: a native checkbox is drawn by the
   * OS as a themed bitmap that shaves its left edge at fractional device-pixel
   * phases (see Checkbox.tsx), so reverting to one reintroduces a bug no test
   * can see in jsdom. The control must stay CSS-drawn.
   */
  it("is CSS-drawn, never the native control", () => {
    render(<Checkbox checked={false} onChange={() => {}} aria-label="Contact" />);

    expect(screen.getByLabelText("Contact")).toHaveClass("appearance-none");
  });

  it("hides the check mark from assistive tech", () => {
    render(<Checkbox checked onChange={() => {}} aria-label="Contact" />);

    expect(document.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
