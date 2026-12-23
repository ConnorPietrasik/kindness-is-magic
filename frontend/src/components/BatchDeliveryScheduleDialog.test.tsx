import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchDeliveryScheduleDialog } from "./BatchDeliveryScheduleDialog";

const defaultProps = {
  open: true,
  count: 2,
  itemOne: "family",
  itemMany: "families",
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchDeliveryScheduleDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when open is false", () => {
    const { container } = render(<BatchDeliveryScheduleDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selection size, pluralized", () => {
    render(<BatchDeliveryScheduleDialog {...defaultProps} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Set delivery schedule for 2 families");

    cleanup();
    render(<BatchDeliveryScheduleDialog {...defaultProps} count={1} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Set delivery schedule for 1 family");
  });

  it("offers No delivery time, Morning, Afternoon, and Evening", () => {
    render(<BatchDeliveryScheduleDialog {...defaultProps} />);

    const select = screen.getByLabelText("Delivery Time") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Select…",
      "No delivery time",
      "Morning",
      "Afternoon",
      "Evening",
    ]);
  });

  it("submits the picked date and time", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchDeliveryScheduleDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Delivery Date"), "2026-12-15");
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "morning");
    await user.click(screen.getByRole("button", { name: "Set" }));

    expect(onSubmit).toHaveBeenCalledWith({ delivery_date: "2026-12-15", delivery_time: "morning" });
  });

  it("submits null for a blank date and No delivery time", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchDeliveryScheduleDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText("Delivery Time"), "none");
    await user.click(screen.getByRole("button", { name: "Set" }));

    expect(onSubmit).toHaveBeenCalledWith({ delivery_date: null, delivery_time: null });
  });

  it("stays disabled until a delivery time is picked", async () => {
    const user = userEvent.setup();
    render(<BatchDeliveryScheduleDialog {...defaultProps} />);

    expect(screen.getByRole("button", { name: "Set" })).toBeDisabled();

    await user.type(screen.getByLabelText("Delivery Date"), "2026-12-15");
    expect(screen.getByRole("button", { name: "Set" })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Delivery Time"), "evening");
    expect(screen.getByRole("button", { name: "Set" })).toBeEnabled();
  });

  it("calls onCancel", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchDeliveryScheduleDialog {...defaultProps} onCancel={onCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalled();
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchDeliveryScheduleDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
