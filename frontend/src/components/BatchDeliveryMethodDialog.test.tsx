import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchDeliveryMethodDialog } from "./BatchDeliveryMethodDialog";

const defaultProps = {
  open: true,
  count: 2,
  itemOne: "family",
  itemMany: "families",
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchDeliveryMethodDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when open is false", () => {
    const { container } = render(<BatchDeliveryMethodDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selection size, pluralized", () => {
    render(<BatchDeliveryMethodDialog {...defaultProps} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Set delivery method for 2 families");

    cleanup();
    render(<BatchDeliveryMethodDialog {...defaultProps} count={1} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Set delivery method for 1 family");
  });

  it("offers No delivery method, Pickup, Delivery, and Other", () => {
    render(<BatchDeliveryMethodDialog {...defaultProps} />);

    const select = screen.getByLabelText("Delivery Method") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Select…", "No delivery method", "Pickup", "Delivery", "Other"]);
  });

  it("submits the picked method", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchDeliveryMethodDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText("Delivery Method"), "delivery");
    await user.click(screen.getByRole("button", { name: "Set" }));

    expect(onSubmit).toHaveBeenCalledWith("delivery");
  });

  it("submits null for No delivery method", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchDeliveryMethodDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText("Delivery Method"), "none");
    await user.click(screen.getByRole("button", { name: "Set" }));

    expect(onSubmit).toHaveBeenCalledWith(null);
  });

  it("keeps Set disabled until a method is picked", () => {
    render(<BatchDeliveryMethodDialog {...defaultProps} />);

    expect(screen.getByRole("button", { name: "Set" })).toBeDisabled();
  });

  it("resets the pick when reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BatchDeliveryMethodDialog {...defaultProps} open={false} />);

    rerender(<BatchDeliveryMethodDialog {...defaultProps} />);
    await user.selectOptions(screen.getByLabelText("Delivery Method"), "pickup");
    rerender(<BatchDeliveryMethodDialog {...defaultProps} open={false} />);
    rerender(<BatchDeliveryMethodDialog {...defaultProps} />);

    expect(screen.getByLabelText("Delivery Method")).toHaveValue("");
  });

  it("calls onCancel", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchDeliveryMethodDialog {...defaultProps} onCancel={onCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalled();
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchDeliveryMethodDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
