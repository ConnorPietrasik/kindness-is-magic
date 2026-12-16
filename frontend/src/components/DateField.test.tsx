import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DateField } from "./DateField";

/** Helper: find the date-only input within a container. */
function getFieldInput(container: HTMLElement) {
  return container.querySelector('input[type="date"]') as HTMLInputElement | null;
}

describe("DateField", () => {
  it("renders with a label", () => {
    render(<DateField label="Purchased" value={null} onChange={() => {}} />);
    expect(screen.getByLabelText("Purchased")).toBeInTheDocument();
  });

  it("renders with an optional label suffix", () => {
    render(<DateField label="Received At" isOptional value={null} onChange={() => {}} />);
    expect(screen.getByText(/Received At/)).toBeInTheDocument();
    expect(screen.getByText(/\(optional\)/)).toBeInTheDocument();
    // The suffix rides inside the <label>, so the qualifier stays part of the
    // input's accessible name rather than decorating an unlabelled field.
    expect(screen.getByLabelText("Received At (optional)")).toBeInTheDocument();
  });

  it("renders without a label when not provided", () => {
    const { container } = render(<DateField value={null} onChange={() => {}} />);
    expect(getFieldInput(container)).toBeInTheDocument();
    expect(container.querySelector("label")).toBeNull();
  });

  it("shows a date-only ISO value as-is (no timezone conversion)", () => {
    const { container } = render(<DateField label="Purchased" value="2025-03-20" onChange={() => {}} />);
    // The bare "YYYY-MM-DD" string round-trips unchanged — unlike DatePicker,
    // DateField must never shift the day via local-time conversion.
    expect(getFieldInput(container)!.value).toBe("2025-03-20");
  });

  it("shows empty input for null value", () => {
    const { container } = render(<DateField label="Purchased" value={null} onChange={() => {}} />);
    expect(getFieldInput(container)!.value).toBe("");
  });

  it("shows empty input for undefined value", () => {
    const { container } = render(<DateField label="Purchased" value={undefined} onChange={() => {}} />);
    expect(getFieldInput(container)!.value).toBe("");
  });

  it("calls onChange with the raw date string on change event", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<DateField label="Purchased" value={null} onChange={onChange} />);

    await user.type(getFieldInput(container)!, "2025-07-04");

    expect(onChange).toHaveBeenCalledWith("2025-07-04");
  });

  it("calls onChange with empty string when cleared", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<DateField label="Purchased" value="2025-03-20" onChange={onChange} />);

    await user.clear(getFieldInput(container)!);

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("shows error message when provided", () => {
    render(<DateField label="Purchased" value={null} onChange={() => {}} error="Date is required" />);
    expect(screen.getByText("Date is required")).toBeInTheDocument();
  });

  it("renders as disabled when disabled prop is true", () => {
    const { container } = render(<DateField label="Purchased" value={null} onChange={() => {}} disabled />);
    expect(getFieldInput(container)!).toBeDisabled();
  });
});
